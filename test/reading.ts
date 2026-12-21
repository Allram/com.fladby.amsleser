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
