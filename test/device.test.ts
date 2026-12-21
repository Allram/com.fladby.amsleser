import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDevice } from './homey';
import { booting, reading } from './reading';

test('the meter counter stays while the reader estimates it after a restart', async () => {
  const { device, values } = fakeDevice({ values: { 'meter_power.imported': 1000 } });
  await device.update(reading({ u: 60, ic: 0.01, ec: 0 }));
  assert.equal(values.get('meter_power.imported'), 1000);
});

test('a booting reader changes no values and starts no flows', async () => {
  const { device, values, log } = fakeDevice();
  await device.update(reading());
  const before = new Map(values);
  device.meterWasOk = false;
  log.triggers.length = 0;
  await device.update(booting());
  assert.deepEqual(values, before);
  assert.deepEqual(log.triggers, []);
  assert.deepEqual(log.removed, []);
});

test('power per phase and L2 current survive a reading without the phases', async () => {
  const { device, log } = fakeDevice({ settings: { estimate_l2: true } });
  const it = reading();
  it.l2 = {
    ...it.l2, i: 0, p: 0, e: true,
  };
  device.estimateL2 = true;
  await device.update(it);
  log.added.length = 0;
  // Total power only, as right after a boot.
  await device.update(booting({ w: 750, hm: 1 }));
  assert.deepEqual(log.removed, []);
  assert.deepEqual(log.added, []);
});

test('empty power per phase is removed only when the meter never has sent any', async () => {
  const silent = reading();
  [silent.l1, silent.l2, silent.l3].forEach((phase) => Object.assign(phase, { p: 0, q: 0 }));
  const caps = ['measure_power.l1', 'measure_power.l2', 'measure_power.l3', 'measure_current.l2'];

  const never = fakeDevice({ capabilities: caps });
  await never.device.syncCapabilities(new Set(['measure_current.l2']), false, silent);
  assert.deepEqual(never.log.removed, ['measure_power.l1', 'measure_power.l2', 'measure_power.l3']);

  const had = fakeDevice({ capabilities: caps, values: { 'measure_power.l1': 0 } });
  await had.device.syncCapabilities(new Set(['measure_current.l2']), false, silent);
  assert.deepEqual(had.log.removed, []);
});
