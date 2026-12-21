import { AmsData } from '../lib/AmsClient';

// A normal /data.json reading.
export function reading(overrides: Partial<AmsData> = {}): AmsData {
  const phase = {
    u: 230, i: 2, p: 460, q: 0,
  };
  return {
    w: 1380,
    ic: 1000.5,
    ec: 20.25,
    l1: { ...phase },
    l2: { ...phase },
    l3: { ...phase },
    t: -127,
    hm: 1,
    u: 100000,
    ea: {
      x: 4.2, t: 5, h: { u: 0.8, p: 0 }, d: { u: 12.3, p: 4.5 },
    },
    ...overrides,
  };
}

const dead = {
  u: 0, i: 0, p: 0, q: 0,
};

// The first reading after the reader has booted, before anything has come from the meter.
export const booting = (overrides: Partial<AmsData> = {}) => reading({
  w: 0,
  ic: 0,
  ec: 0,
  l1: { ...dead },
  l2: { ...dead },
  l3: { ...dead },
  hm: 2,
  u: 20,
  ea: {
    x: 7.3, t: 5, h: { u: 0, p: 0 }, d: { u: 0, p: 0 },
  },
  ...overrides,
});
