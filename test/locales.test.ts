import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The compiled test runs from .homeybuild/test.
const locale = (lang: string) => JSON.parse(readFileSync(join(__dirname, '../../locales', `${lang}.json`), 'utf8'));

function strings(node: object, prefix = ''): [string, string][] {
  return Object.entries(node).flatMap(([key, value]) => (typeof value === 'string'
    ? [[prefix + key, value] as [string, string]]
    : strings(value, `${prefix}${key}.`)));
}

// Homey.__ on the pairing page only replaces __name__, not {{name}}.
test('the texts use __name__ placeholders, the same ones in both languages', () => {
  const [no, en] = ['no', 'en'].map((lang) => new Map(strings(locale(lang))));
  assert.deepEqual([...no.keys()].sort(), [...en.keys()].sort());
  const names = (text: string) => (text.match(/__\w+?__/g) ?? []).sort();
  for (const [key, text] of no) {
    assert.doesNotMatch(text + en.get(key), /\{\{/, key);
    assert.deepEqual(names(text), names(en.get(key)!), key);
  }
});
