import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDevice } from './homey';
import { reading } from './reading';

test('the meter counter stays while the reader estimates it after a restart', async () => {
  const { device, values } = fakeDevice({ values: { 'meter_power.imported': 1000 } });
  await device.update(reading({ u: 60, ic: 0.01, ec: 0 }));
  assert.equal(values.get('meter_power.imported'), 1000);
});
