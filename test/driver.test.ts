import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDriver } from './homey';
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
