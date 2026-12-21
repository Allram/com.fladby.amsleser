import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmsClient } from '../lib/AmsClient';
import { fakeDevice } from './homey';
import { booting, reading } from './reading';
import { serve } from './server';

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

test('the hour usage card does not start again when the app restarts', async () => {
  // What the triggers got as previous, for a device that had `stored` when the app started.
  const fired = async (stored: number | undefined, usage: number) => {
    const { device, log } = fakeDevice({ values: stored === undefined ? {} : { ams_hour_usage: stored } });
    device.restart = () => {};
    await device.onInit();
    await device.update(reading({
      ea: {
        x: 4.2, t: 5, h: { u: usage, p: 0 }, d: { u: 12, p: 0 },
      },
    }));
    return log.triggers.filter(([id]) => id === 'hour_usage_exceeded').map(([, , state]) => state.previous);
  };
  assert.deepEqual(await fired(2.4, 2.4), []);
  assert.deepEqual(await fired(2.0, 2.6), [2.0]);
  assert.deepEqual(await fired(3.0, 0.2), [0]);
  // A new device does not know what has been reported already.
  assert.deepEqual(await fired(undefined, 2.4), []);
});

test('a capacity step that changed while the app was down is reported', async () => {
  const { device, log } = fakeDevice({ values: { ams_threshold: 10 } });
  device.restart = () => {};
  await device.onInit();
  await device.update(reading());
  assert.deepEqual(log.triggers.filter(([id]) => id === 'threshold_changed').map(([, tokens]) => tokens), [{ threshold: 5 }]);
});

test('a host name that still reaches the reader is left alone', async () => {
  const host = await serve((req, res) => {
    res.end(JSON.stringify({ chipId: 'chip-1' }));
  });
  const name = host.replace('127.0.0.1', 'localhost');
  for (const username of ['', 'u']) {
    const { device, settings, log } = fakeDevice({ settings: { address: name, username } });
    device.client = new AmsClient(name, username);
    device.restart = () => {};
    await device.updateAddress('192.168.1.77');
    assert.equal(settings.address, name);
    assert.deepEqual(log.warnings, []);
  }
});

test('a reader with a login is not moved when its host name stops answering', async () => {
  const { device, settings, log } = fakeDevice({ settings: { address: 'ams-gone.invalid', username: 'u' } });
  device.client = new AmsClient('ams-gone.invalid', 'u');
  await device.updateAddress('192.168.1.77');
  assert.equal(settings.address, 'ams-gone.invalid');
  assert.equal(log.warnings.length, 1);
});
