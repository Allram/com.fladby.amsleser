import { AmsData, AmsEnergy, AmsPhase } from './AmsClient';

function hasPower(phase: AmsPhase): boolean {
  return phase.p !== 0 || phase.q !== 0;
}

// Meters disagree on the sign of the phase current (Aidon sends one that does not follow the
// direction of power), so the sign is taken from the phase's power: negative while it exports.
// Meters without power per phase get the sign of the total power.
export function phaseCurrent(phase: AmsPhase, totalPower: number): number {
  const current = Math.abs(phase.i);
  const power = hasPower(phase) ? phase.p - phase.q : totalPower;
  return power < 0 ? -current : current;
}

// Without any voltage or current there is nothing per phase from the meter: the reader has just
// booted, or the meter only counts pulses. Some meters send current but no voltage.
export function hasPhases(d: AmsData): boolean {
  return [d.l1, d.l2, d.l3].some((phase) => phase.u > 0 || phase.i !== 0);
}

// Whether the total power is a measurement and not the empty value the reader boots with.
function hasTotal(d: AmsData): boolean {
  return hasPhases(d) || d.w !== 0;
}

// Seconds of uptime within which an empty value may only mean that the reader has just booted.
const BOOT_WAIT_S = 4200;

// After a boot the reader reports the lowest capacity step and nothing used until its clock is set
// and it has worked them out. A step it has worked out is never below the month's average. On the
// lowest step only nothing used or produced today shows it, so right after a boot that is not taken
// as measured.
export function eaReady(d: AmsData): d is AmsData & { ea: AmsEnergy } {
  return d.ea !== undefined && hasTotal(d) && d.ea.x <= d.ea.t && !(d.ea.d.u === 0 && d.ea.d.p === 0 && d.u < BOOT_WAIT_S);
}

// HAN status from /data.json: 1 data within 15 s, 2 within 30 s or waiting for the first frame
// after boot, 3 no data or error. Firmware before 2.6 used 0 for the wait after boot.
export function meterOk(d: AmsData): boolean | undefined {
  if (d.hm === 0 || (d.hm === 2 && !hasTotal(d))) return undefined;
  return d.hm <= 2;
}

// The firmware sends x with one decimal, but the hours it is the average of with two. Summed as
// whole 10 Wh and rounded down, as the firmware does itself for /tariff.json.
function monthMax({ x, p = [] }: AmsEnergy): number {
  const peaks = p.filter((peak) => peak > 0);
  if (peaks.length === 0) return x;
  return Math.floor(peaks.reduce((sum, peak) => sum + Math.round(peak * 100), 0) / peaks.length) / 100;
}

// Capabilities that depend on the meter and the reader: on a device only while a reading has
// a value for them. The rest of the driver's capabilities are always there.
export const OPTIONAL_CAPABILITIES = [
  'measure_current.l2', 'measure_power.l1', 'measure_power.l2', 'measure_power.l3', 'measure_temperature',
];

// Meters on IT networks measure L1 and L3 only. With three wires the currents add up to zero,
// so with the load evenly spread (L1 and L3 120° apart) |I2| = sqrt(I1² + I3² − I1·I3).
export function estimateL2Current(d: AmsData): number {
  const i1 = Math.abs(d.l1.i);
  const i3 = Math.abs(d.l3.i);
  const current = Math.round(Math.sqrt(Math.max(0, i1 * i1 + i3 * i3 - i1 * i3)) * 100) / 100;
  return d.w < 0 ? -current : current;
}

// A meter may send its counters only once an hour (Aidon does). Until the first one arrives after
// a boot, the reader reports 0 plus its own estimate of the energy since then, and writing that
// would make Homey Energy see a reset. 70 minutes of uptime covers the wait, also for a new meter
// that starts lower. Without an earlier value, up to 108 kW since boot counts as the estimate.
export function counterReady(d: AmsData, previous?: number | null): boolean {
  const estimate = d.u < BOOT_WAIT_S && (previous == null ? d.ic < d.u * 0.03 : d.ic < previous - 1);
  return d.ic > 0 && !estimate;
}

// The capability values one /data.json reading gives, as [capability, value] pairs.
export function capabilityValues(
  d: AmsData,
  // imported: the import counter the device has now.
  options: { estimateL2?: boolean; imported?: number | null } = {},
): [string, number][] {
  const values: [string, number][] = [];
  // Power is import minus export, so it goes negative while solar panels export.
  if (hasTotal(d)) values.push(['measure_power', d.w]);
  if (hasPhases(d)) {
    values.push(
      ['measure_voltage.l1', d.l1.u],
      ['measure_voltage.l2', d.l2.u],
      ['measure_voltage.l3', d.l3.u],
      ['measure_current.l1', phaseCurrent(d.l1, d.w)],
      ['measure_current.l3', phaseCurrent(d.l3, d.w)],
    );
    if (!d.l2.e) values.push(['measure_current.l2', phaseCurrent(d.l2, d.w)]);
    else if (options.estimateL2) values.push(['measure_current.l2', estimateL2Current(d)]);
  }
  // Not all meters send power per phase (Aidon does not); the firmware then reports 0.
  const phases = [d.l1, d.l2, d.l3];
  if (phases.some(hasPower)) {
    phases.forEach((phase, n) => values.push([`measure_power.l${n + 1}`, phase.p - phase.q]));
  }
  if (counterReady(d, options.imported)) {
    values.push(['meter_power.imported', d.ic]);
    values.push(['meter_power.exported', d.ec]);
  }
  if (eaReady(d)) {
    values.push(['ams_hour_usage', d.ea.h.u]);
    values.push(['ams_day_import', d.ea.d.u]);
    values.push(['ams_day_export', d.ea.d.p]);
    values.push(['ams_month_max', monthMax(d.ea)]);
    values.push(['ams_threshold', d.ea.t]);
  }
  // The firmware reports -127 when no temperature sensor is connected.
  if (d.t > -50 && d.t < 125) values.push(['measure_temperature', d.t]);
  return values;
}
