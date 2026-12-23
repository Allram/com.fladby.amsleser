// HTTP client for the amsreader firmware's web API (github.com/UtilitechAS/amsreader-firmware).
// /data.json uses the short keys the firmware's own web UI reads; only the ones we use are typed.

import { get, IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { AmsError, AmsErrorCode } from './AmsError';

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
const REDIRECTS = [301, 302, 303, 307, 308];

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

  // node:http rather than fetch, which takes about 15 MB more memory. Each request has its own
  // connection, since the reader serves one client at a time, and the deadline covers the whole
  // answer. A redirect is never followed: the login only goes to the address the user chose.
  private getJson<T>(path: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const signal = AbortSignal.timeout(this.timeoutMs);
      const fail = (code: AmsErrorCode, err?: unknown) => {
        reject(new AmsError(signal.aborted ? 'timeout' : code, this.host, err as Error | undefined));
      };
      let response: IncomingMessage | undefined;
      const answer = (res: IncomingMessage) => {
        response = res;
        const status = res.statusCode ?? 0;
        if (status >= 200 && status < 300) {
          text(res)
            .then((body) => resolve(JSON.parse(body) as T))
            .catch((err) => fail('not_reader', err));
          return;
        }
        res.resume(); // The status says it all; the body is thrown away.
        if (status === 401) fail('auth');
        else fail(REDIRECTS.includes(status) ? 'unreachable' : 'not_reader');
      };
      try {
        // fetch refused a login written into the address; node:http would send it.
        if (this.host.includes('@')) throw new Error('a login in the address');
        const request = get(`http://${this.host}${path}`, { headers: this.headers, agent: false, signal }, answer);
        request.on('error', (err) => {
          // What a reader sends after the whole answer does not matter.
          if (!response?.complete) fail(response ? 'not_reader' : 'unreachable', err);
        });
        // A 101 answer closes the request with neither a response nor an error.
        request.on('close', () => {
          if (!response) fail('unreachable');
        });
      } catch (err) {
        fail('unreachable', err); // An address that cannot be asked at all.
      }
    });
  }
}
