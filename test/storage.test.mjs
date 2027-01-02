import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { storeName } from '../netlify/functions/lib/store-name.mjs';

test('only the live site uses the real data, and never that of version 1.0', () => {
  assert.equal(storeName('production'), 'v2');
  for (const context of ['deploy-preview', 'branch-deploy', 'dev', '', undefined]) assert.equal(storeName(context), 'v2-test');
});

test('the function opens its data only through storeName', async () => {
  const api = await readFile(new URL('../netlify/functions/api.mjs', import.meta.url), 'utf8');
  assert.deepEqual(api.match(/getStore\(.*/g), ["getStore({ name: storeName(context.deploy?.context), consistency: 'strong' });"]);
});
