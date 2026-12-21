import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmsData } from '../lib/AmsClient';
import { booting, reading as data } from './reading';
import {
  capabilityValues, estimateL2Current, meterOk, phaseCurrent,
} from '../lib/values';

const asMap = (d: AmsData) => new Map(capabilityValues(d));

test('power and phase power go negative while exporting', () => {
  const v = asMap(data({
    w: -900,
    l1: {
      u: 230, i: 4, p: 0, q: 900,
    },
  }));
  assert.equal(v.get('measure_power'), -900);
  assert.equal(v.get('measure_power.l1'), -900);
  assert.equal(v.get('measure_current.l1'), -4);
});

test('phase power only when the meter sends it, L2 current not on IT networks', () => {
  const zero = {
    u: 230, i: 2, p: 0, q: 0,
  };
  const v = asMap(data({ l1: { ...zero }, l2: { ...zero, e: true }, l3: { ...zero } }));
  assert.equal(v.has('measure_power.l1'), false);
  assert.equal(v.has('measure_current.l2'), false);
  assert.equal(v.get('measure_current.l3'), 2);
});

test('phase current takes its sign from the phase power, not from the meter', () => {
  assert.equal(phaseCurrent({
    u: 230, i: -1.5, p: 345, q: 0,
  }, -500), 1.5);
  assert.equal(phaseCurrent({
    u: 230, i: 1.5, p: 0, q: 345,
  }, 500), -1.5);
  // Without power per phase (Aidon) the total power decides.
  assert.equal(phaseCurrent({
    u: 230, i: -1.5, p: 0, q: 0,
  }, 600), 1.5);
  assert.equal(phaseCurrent({
    u: 230, i: 1.5, p: 0, q: 0,
  }, -600), -1.5);
});

test('daily import and export come from the energy accounting', () => {
  const v = asMap(data());
  assert.equal(v.get('ams_day_import'), 12.3);
  assert.equal(v.get('ams_day_export'), 4.5);
  assert.equal(v.get('ams_hour_usage'), 0.8);
  assert.equal(v.get('ams_threshold'), 5);
});

test('counters are left out until the meter has sent them', () => {
  const v = asMap(data({ ic: 0, ec: 0 }));
  assert.equal(v.has('meter_power.imported'), false);
  assert.equal(v.has('meter_power.exported'), false);
});

test('the reader\'s own estimate after a restart is not written as the meter counter', () => {
  const written = (u: number, ic: number, imported?: number) => new Map(
    capabilityValues(data({ u, ic, ec: 0 }), { imported }),
  ).has('meter_power.imported');
  assert.equal(written(60, 0.01, 1000), false);
  assert.equal(written(600, 0.8), false);
  assert.equal(written(2000, 1001, 1000), true);
  // After 70 minutes every meter has sent its counter, also a new one that starts lower.
  assert.equal(written(4300, 3, 1000), true);
  // A reading without the uptime is taken at its word.
  assert.equal(written(undefined as unknown as number, 3), true);
  assert.equal(capabilityValues(data({ u: 60, ic: 0.01 }), { imported: 1000 }).some(([cap]) => cap === 'meter_power.exported'), false);
});

test('temperature only with a sensor connected', () => {
  assert.equal(asMap(data()).has('measure_temperature'), false);
  assert.equal(asMap(data({ t: 21.5 })).get('measure_temperature'), 21.5);
});

test('meter status', () => {
  assert.equal(meterOk(data({ hm: 1 })), true);
  assert.equal(meterOk(data({ hm: 2 })), true);
  assert.equal(meterOk(data({ hm: 3 })), false);
  assert.equal(meterOk(data({ hm: 0 })), undefined);
});

test('L2 current is estimated on IT networks when asked for', () => {
  const it = data({
    l1: {
      u: 236, i: 3.2, p: 0, q: 0,
    },
    l2: {
      u: 237, i: 0, p: 0, q: 0, e: true,
    },
    l3: {
      u: 234, i: -1.5, p: 0, q: 0,
    },
  });
  assert.equal(estimateL2Current(it), 2.77);
  assert.equal(asMap(it).has('measure_current.l2'), false);
  assert.equal(new Map(capabilityValues(it, { estimateL2: true })).get('measure_current.l2'), 2.77);
  // Balanced load: all three currents equal.
  assert.equal(estimateL2Current(data({
    l1: {
      u: 230, i: 5, p: 0, q: 0,
    },
    l3: {
      u: 230, i: 5, p: 0, q: 0,
    },
  })), 5);
});

test('nothing is measured in the first reading after the reader has booted', () => {
  assert.deepEqual(capabilityValues(booting(), { estimateL2: true }), []);
  assert.equal(meterOk(booting()), undefined);
  assert.equal(meterOk(booting({ hm: 3 })), false);
});

test('current from a meter that sends no voltage is still a measurement', () => {
  const phase = {
    u: 0, i: 3, p: 690, q: 0,
  };
  const v = asMap(data({ l1: { ...phase }, l2: { ...phase }, l3: { ...phase } }));
  assert.equal(v.get('measure_current.l1'), 3);
});

test('power without voltages (pulse meters) is power, not zero volts', () => {
  const v = asMap(booting({ w: 750, hm: 1 }));
  assert.equal(v.get('measure_power'), 750);
  assert.equal(v.has('measure_voltage.l1'), false);
  assert.equal(v.has('measure_current.l1'), false);
});

test('energy accounting is left out until the capacity step is worked out', () => {
  const v = asMap(data({
    ea: {
      x: 7.3, t: 5, h: { u: 0, p: 0 }, d: { u: 0, p: 0 },
    },
  }));
  assert.equal(v.has('ams_threshold'), false);
  assert.equal(v.has('ams_day_import'), false);
  assert.equal(v.get('measure_power'), 1380);
});

test('the month average has two decimals, from the peaks', () => {
  const monthMax = (p?: number[]) => asMap(data({
    ea: {
      x: 3.1, p, t: 5, h: { u: 0.8, p: 0 }, d: { u: 12.3, p: 4.5 },
    },
  })).get('ams_month_max');
  assert.equal(monthMax([3.12, 3.05, 3.08]), 3.08);
  assert.equal(monthMax([3.12, 0, 0]), 3.12);
  assert.equal(monthMax(), 3.1);
  assert.equal(monthMax([0, 0, 0]), 3.1);
});

test('nothing used today is left out right after a boot, also on the lowest capacity step', () => {
  // The month's average is within the step, so only the empty day total gives the boot away.
  const lowest = (u: number) => asMap(data({
    u,
    ea: {
      x: 2.1, t: 5, h: { u: 0, p: 0 }, d: { u: 0, p: 0 },
    },
  }));
  const early = lowest(12);
  assert.equal(early.has('ams_day_import'), false);
  assert.equal(early.has('ams_hour_usage'), false);
  assert.equal(early.has('ams_threshold'), false);
  // Past the wait, nothing used is what the reader has measured, such as after midnight.
  assert.equal(lowest(100000).get('ams_day_import'), 0);
  // Export without import is a day the reader has worked out, as with solar panels.
  const sunny = asMap(data({
    u: 600,
    ea: {
      x: 2.1, t: 5, h: { u: 0, p: 0.4 }, d: { u: 0, p: 3.2 },
    },
  }));
  assert.equal(sunny.get('ams_day_import'), 0);
  assert.equal(sunny.get('ams_day_export'), 3.2);
});
