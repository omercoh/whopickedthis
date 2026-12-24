import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const html = await read('public/index.html');
const table = html.slice(html.indexOf('const EN = {') + 11, html.indexOf('\n  };', html.indexOf('const EN = {')) + 4);
const EN = new Function(`return ${table}`)();

test('every translated text on the page has an English version', () => {
  const used = [...html.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]).filter((k) => /[\u0590-\u05ff]/.test(k) && k !== 'טקסט');
  assert.ok(used.length > 50);
  assert.deepEqual(used.filter((k) => !EN[k]), []);
  const slots = (s) => (s.match(/\{\d\}/g) ?? []).sort().join();
  for (const [he, en] of Object.entries(EN)) assert.equal(slots(he), slots(en), he);
});

test('translated server messages still match what the server sends', async () => {
  const server = (await read('netlify/functions/lib/game.mjs') + await read('netlify/functions/api.mjs')).replace('${MAX_NAME}', '30');
  const section = table.slice(table.indexOf('server:start'), table.indexOf('server:end'));
  const keys = [...section.matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1]);
  assert.ok(keys.length > 10);
  assert.deepEqual(keys.filter((k) => !server.includes(k)), []);
});
