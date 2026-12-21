// What went wrong talking to the reader, as a key under "errors" in the locales.
export type AmsErrorCode = 'timeout' | 'unreachable' | 'auth' | 'not_reader' | 'old_firmware';

export class AmsError extends Error {
  readonly code: AmsErrorCode;
  readonly host: string;

  constructor(code: AmsErrorCode, host: string, cause?: Error) {
    super(`${code} (${host})${cause ? `: ${cause.message}` : ''}`);
    this.code = code;
    this.host = host;
  }

  // The message shown on the device, in Homey's language. Pairing has its own text for a wrong login.
  localize(homey: { __: (key: string, tags?: object) => string }): string {
    const key = this.code === 'auth' ? 'auth_device' : this.code;
    return homey.__(`errors.${key}`, { host: this.host });
  }
}
