import { test } from 'node:test';
import assert from 'node:assert/strict';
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
