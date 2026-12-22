import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  const ask401 = () => serve((req, res) => {
    res.writeHead(401).end();
  });
  // Locked readers are known by their address, by their SSDP id after moving to a new one, or by
  // the name a device is set up with.
  const [locked, moved, named, local] = [await ask401(), await ask401(), await ask401(), await ask401()];
  const { discover } = await fakeDriver({
    discovered: {
      amsreader: [{ address: open, id: 'uuid:1' }, { address: locked, id: 'uuid:2' }, { address: moved, id: 'uuid:3' }],
      'amsreader-mdns': [{ address: named, id: 'ams-3c4d' }, { address: local, id: 'ams-5e6f' }],
    },
    devices: [
      fakeDevice(),
      fakeDevice({ settings: { address: locked } }),
      fakeDevice({ ssdpId: 'uuid:3' }),
      fakeDevice({ settings: { address: 'ams-3c4d' } }),
      fakeDevice({ settings: { address: 'ams-5e6f.local' } }),
    ],
  });
  assert.deepEqual(await discover(), { readers: [], added: 5 });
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

test('a new reader shows the hour, the month and the step before the values per phase', () => {
  // The compiled test runs from .homeybuild/test.
  const read = (path: string) => JSON.parse(readFileSync(join(__dirname, '../..', path), 'utf8'));
  for (const manifest of [read('drivers/amsreader/driver.compose.json'), read('app.json').drivers[0]]) {
    const order: string[] = manifest.capabilities;
    const next = order.indexOf('ams_day_export') + 1;
    assert.deepEqual(order.slice(next, next + 3), ['ams_hour_usage', 'ams_month_max', 'ams_threshold']);
  }
});
