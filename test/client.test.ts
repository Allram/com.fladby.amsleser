import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IncomingHttpHeaders } from 'node:http';
import { AddressInfo, createServer } from 'node:net';
import { AmsClient, cleanHost } from '../lib/AmsClient';
import { reading } from './reading';
import { serve } from './server';

test('an answer that stops halfway is a timeout', { timeout: 15000 }, async () => {
  const host = await serve((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 968 });
    res.write('{"im":1,');
  });
  const started = Date.now();
  await assert.rejects(new AmsClient(host, '', '', 200).getData(), { code: 'timeout' });
  assert.ok(Date.now() - started < 1000);
});

test('each request has its own connection, without fetch', async () => {
  const seen: IncomingHttpHeaders[] = [];
  const host = await serve((req, res) => {
    seen.push(req.headers);
    res.end(JSON.stringify(reading()));
  });
  // fetch costs about 15 MB more memory (measured on a PC, not on a Homey).
  const { fetch } = globalThis;
  globalThis.fetch = () => Promise.reject(new Error('fetch is not to be used'));
  try {
    await new AmsClient(host).getData();
  } finally {
    globalThis.fetch = fetch;
  }
  assert.equal(seen[0].connection, 'close');
});

test('a login with æ, ø and å is sent as UTF-8', async () => {
  let sent = '';
  const host = await serve((req, res) => {
    sent = req.headers.authorization ?? '';
    res.end(JSON.stringify(reading()));
  });
  await new AmsClient(host, 'bjørn', 'blåbær:1').getData();
  assert.equal(Buffer.from(sent.replace('Basic ', ''), 'base64').toString('utf8'), 'bjørn:blåbær:1');
});

test('a 401 is "auth", also when the rest of it never comes', async () => {
  const host = await serve((req, res) => {
    res.writeHead(401, { 'Content-Length': 100 });
    res.write('Unauthorized');
  });
  await assert.rejects(new AmsClient(host, '', '', 2000).getData(), { code: 'auth' });
});

test('a redirect is not followed, and counts as "unreachable"', async () => {
  let followed = 0;
  const target = await serve((req, res) => {
    followed++;
    res.end(JSON.stringify(reading()));
  });
  for (const status of [301, 302, 303, 307, 308]) {
    const host = await serve((req, res) => {
      res.writeHead(status, { Location: `http://${target}${req.url}` }).end();
    });
    await assert.rejects(new AmsClient(host, 'u', 'p').getData(), { code: 'unreachable' });
  }
  assert.equal(followed, 0);
});

test('an answer that is cut off is "not_reader"', async () => {
  const closed = await serve((req, res) => {
    res.writeHead(200, { 'Content-Length': 968 });
    res.write('{"im":1,', () => res.destroy());
  });
  await assert.rejects(new AmsClient(closed).getData(), { code: 'not_reader' });
  const reset = await serve((req, res) => {
    res.writeHead(200, { 'Content-Length': 968 });
    res.write('{"im":1,', () => setTimeout(() => req.socket.resetAndDestroy(), 20));
  });
  await assert.rejects(new AmsClient(reset).getData(), { code: 'not_reader' });
});

test('what a reader sends after the whole answer is ignored', async () => {
  const body = JSON.stringify(reading());
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', () => socket.end(`HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}junk`));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    await new AmsClient(`127.0.0.1:${(server.address() as AddressInfo).port}`).getData();
  } finally {
    server.close();
  }
});

test('no answer is a timeout, and an address that cannot be asked is "unreachable"', { timeout: 15000 }, async () => {
  const silent = await serve(() => {});
  await assert.rejects(new AmsClient(silent, '', '', 200).getData(), { code: 'timeout' });
  for (const address of ['', 'a b', '127.0.0.1:1', 'ams-gone.invalid']) {
    await assert.rejects(new AmsClient(address).getData(), { code: 'unreachable' }, address);
  }
});

test('a login written into the address is not used', async () => {
  let asked = 0;
  const host = await serve((req, res) => {
    asked++;
    res.end(JSON.stringify(reading()));
  });
  await assert.rejects(new AmsClient(`u:p@${host}`).getData(), { code: 'unreachable' });
  assert.equal(asked, 0);
});

test('a switch of protocols ends the request at once', { timeout: 5000 }, async () => {
  const host = await serve((req) => {
    req.socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
  });
  await assert.rejects(new AmsClient(host).getData(), { code: 'unreachable' });
});

test('an address pasted from the browser is cleaned', () => {
  assert.equal(cleanHost('http://192.168.1.50/'), '192.168.1.50');
  assert.equal(cleanHost(' 192.168.1.50 '), '192.168.1.50');
  assert.equal(cleanHost('HTTP://ams-abc/#/status'), 'ams-abc');
  assert.equal(cleanHost('192.168.1.50:8080'), '192.168.1.50:8080');
});

test('getData tells old firmware and other devices apart from a reader', async () => {
  const answers = async (data: object) => {
    const host = await serve((req, res) => {
      res.end(JSON.stringify(data));
    });
    return new AmsClient(host).getData();
  };
  await assert.rejects(answers({}), { code: 'not_reader' });
  // Firmware 2.2 has flat phase values, and w came in 2.3.
  await assert.rejects(answers({ i: 500, u1: 230 }), { code: 'old_firmware' });
  await assert.rejects(answers({ ...reading(), i: 500, w: undefined }), { code: 'old_firmware' });
  await assert.doesNotReject(answers(reading()));
});
