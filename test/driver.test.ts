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
