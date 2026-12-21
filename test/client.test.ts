import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmsClient } from '../lib/AmsClient';
import { serve } from './server';

test('an answer that stops halfway is a timeout', { timeout: 15000 }, async () => {
  const host = await serve((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 968 });
    res.write('{"im":1,');
  });
  const started = Date.now();
  await assert.rejects(new AmsClient(host, '', '', 200).getData(), { code: 'timeout' });
  assert.ok(Date.now() - started < 1000);
});
