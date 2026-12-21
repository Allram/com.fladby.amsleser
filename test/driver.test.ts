import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDevice, fakeDriver } from './homey';
import { reading } from './reading';
import { serve } from './server';

const sysinfo = { chipId: 'chip-1', mac: 'aa:bb', hostname: 'ams-1a2b' };

// A reader that answers both endpoints.
const reader = (data: object = reading(), info: object = sysinfo) => serve((req, res) => {
  res.end(JSON.stringify(req.url === '/sysinfo.json' ? info : data));
});

test('connect takes an address pasted from the browser and stores it clean', async () => {
  const host = await reader();
  const { connect } = await fakeDriver();
  const device = await connect({ address: ` http://${host}/ ` });
  assert.equal(device.settings.address, host);
});

test('connect refuses what is not a reader, and old firmware', async () => {
  const { connect } = await fakeDriver();
  const code = async (data: object, info: object = sysinfo) => (
    await connect({ address: await reader(data, info) })
  ).error?.code;
  assert.equal(await code({}, {}), 'not_reader');
  assert.equal(await code(reading(), {}), 'not_reader');
  assert.equal(await code({ i: 500, u1: 230 }), 'old_firmware');
});

test('a password protected reader is listed, and asks for its login', async () => {
  const host = await serve((req, res) => {
    if (!req.headers.authorization) res.writeHead(401).end();
    else res.end(JSON.stringify(req.url === '/sysinfo.json' ? sysinfo : reading()));
  });
  const { discover, connect } = await fakeDriver({
    discovered: { 'amsreader-mdns': [{ address: host, id: 'ams-1a2b' }] },
  });
  assert.deepEqual((await discover()).readers, [{ address: host, ssdpId: undefined, name: 'ams-1a2b' }]);
  assert.equal((await connect({ address: host, discovered: true, name: 'ams-1a2b' })).error.code, 'auth_required');
  const device = await connect({
    address: host, discovered: true, username: 'u', password: 'p',
  });
  assert.equal(device.data.id, 'chip-1');
});

test('readers that are already added are counted, not listed', async () => {
  const open = await reader();
  const locked = await serve((req, res) => {
    res.writeHead(401).end();
  });
  const { discover } = await fakeDriver({
    discovered: { amsreader: [{ address: open, id: 'uuid:1' }, { address: locked, id: 'uuid:2' }] },
    devices: [fakeDevice(), fakeDevice({ settings: { address: locked } })],
  });
  assert.deepEqual(await discover(), { readers: [], added: 2 });
});

test('an address that never answers holds up the search for 4 seconds, not 10', { timeout: 20000 }, async () => {
  const silent = await serve(() => {});
  const { discover } = await fakeDriver({
    discovered: { amsreader: [{ address: await reader(), id: 'uuid:1' }, { address: silent, id: 'uuid:2' }] },
  });
  const started = Date.now();
  assert.equal((await discover()).readers.length, 1);
  assert.ok(Date.now() - started < 6000);
});
