// HTTP client for the amsreader firmware's web API (github.com/UtilitechAS/amsreader-firmware).
// /data.json uses the short keys the firmware's own web UI reads; only the ones we use are typed.

import { AmsError } from './AmsError';

export interface AmsPhase {
  u: number; // voltage (V)
  i: number; // current (A)
  p: number; // active import (W)
  q: number; // active export (W)
  e?: boolean; // only on l2: true when the meter does not measure L2 current (IT networks)
}

export interface AmsPeriod {
  u: number; // used (kWh)
  p: number; // produced (kWh)
}

export interface AmsEnergy {
  x: number; // average of this month's highest hours (kW), the base for the capacity step
  p?: number[]; // those hours (kW, two decimals; 0 when not there yet)
  t: number; // current capacity step (kW)
  h: AmsPeriod; // this hour
  d: AmsPeriod; // today
}

export interface AmsData {
  w: number; // import minus export (W)
  ic: number; // import counter (kWh)
  ec: number; // export counter (kWh)
  l1: AmsPhase;
  l2: AmsPhase;
  l3: AmsPhase;
  t: number; // temperature (°C), -127 without a sensor
  hm: number; // HAN status, see meterOk() in values.ts
  u: number; // the reader's uptime (s)
  ea?: AmsEnergy;
}

export interface AmsSysinfo {
  chipId: string;
  mac: string;
  hostname: string;
}

const TIMEOUT_MS = 10000;

// The host of an address as typed: the browser's address bar gives "http://192.168.1.50/".
export function cleanHost(address: string): string {
  return address.trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '');
}

export class AmsClient {
  private readonly host: string;
  private readonly headers: Record<string, string> = {};
  private readonly timeoutMs: number;

  constructor(host: string, username = '', password = '', timeoutMs = TIMEOUT_MS) {
    this.host = cleanHost(host);
    this.timeoutMs = timeoutMs;
    if (username) this.headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  }

  async getData(): Promise<AmsData> {
    // i is the import power, which firmware also sent before it had l1 and w.
    const data = await this.getJson<Partial<AmsData> & { i?: unknown } | null>('/data.json');
    if (!data?.l1 && data?.i === undefined) throw new AmsError('not_reader', this.host);
    if (!data.l1 || data.w === undefined) throw new AmsError('old_firmware', this.host);
    return data as AmsData;
  }

  getSysinfo(): Promise<AmsSysinfo> {
    return this.getJson<AmsSysinfo>('/sysinfo.json');
  }

  // The deadline is raced against the whole request: on Node 22, fetch loses an abort signal
  // once the headers are in, so an answer that stops halfway would hang for minutes.
  private async getJson<T>(path: string): Promise<T> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      // eslint-disable-next-line homey-app/global-timers -- cleared when the request is done
      timer = setTimeout(() => {
        reject(new AmsError('timeout', this.host));
        controller.abort();
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([this.request<T>(path, controller.signal), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T>(path: string, signal: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`http://${this.host}${path}`, {
        // The firmware never redirects these endpoints; following one could take the login elsewhere.
        headers: this.headers, redirect: 'error', signal,
      });
    } catch (err) {
      throw new AmsError('unreachable', this.host, err as Error);
    }
    if (res.status === 401) throw new AmsError('auth', this.host);
    if (!res.ok) throw new AmsError('not_reader', this.host);
    try {
      return await res.json() as T;
    } catch (err) {
      throw new AmsError('not_reader', this.host, err as Error);
    }
  }
}
