import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AmsError } from '../lib/AmsError';

test('a wrong login on a device says where to enter it', () => {
  const __ = (key: string) => key;
  assert.equal(new AmsError('auth', 'reader').localize({ __ }), 'errors.auth_device');
  assert.equal(new AmsError('timeout', 'reader').localize({ __ }), 'errors.timeout');
  for (const lang of ['no', 'en']) {
    assert.ok(JSON.parse(readFileSync(join(__dirname, '../../locales', `${lang}.json`), 'utf8')).errors.auth_device, lang);
  }
});
