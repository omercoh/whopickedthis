import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { EN } from '../public/js/translations.js';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const files = await readdir(new URL('../public/js/', import.meta.url));
const table = await read('public/js/translations.js');
const code = (await Promise.all(files.filter((f) => f !== 'translations.js').map((f) => read(`public/js/${f}`)))).join('\n');

test('the page loads every script file up front', async () => {
  const html = await read('public/index.html');
  const listed = [...html.matchAll(/<(?:link rel="modulepreload" href|script type="module" src)="\/js\/([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(listed.sort(), files.sort());
});

test('every translated text on the page has an English version', () => {
  const used = [...code.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]).filter((k) => /[\u0590-\u05ff]/.test(k) && k !== 'טקסט');
  assert.ok(used.length > 50);
  assert.deepEqual(used.filter((k) => !EN[k]), []);
  const slots = (s) => (s.match(/\{\d\}/g) ?? []).sort().join();
  for (const [he, en] of Object.entries(EN)) assert.equal(slots(he), slots(en), he);
});

test('translated server messages still match what the server sends', async () => {
  const server = (await read('netlify/functions/lib/game.mjs') + await read('netlify/functions/api.mjs'))
    .replace('${MAX_NAME}', '30').replace('${MAX_GAME_NAME}', '60').replace('${MIN_PLAYERS}', '3').replace('${code}', '')
    .replace('${taken + 1}', '{0}').replace('${shared[0]}', '{0}').replace('${shared[1]}', '{1}');
  const section = table.slice(table.indexOf('server:start'), table.indexOf('server:end'));
  const keys = [...section.matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1]);
  assert.ok(keys.length > 10);
  assert.deepEqual(keys.filter((k) => !server.includes(k)), []);

  // and the other way round: every message the server has is translated
  const notMessages = /^ \(שגיאה /;
  const sent = [...server.replace(/^\s*\/\/.*$/gm, '').matchAll(/'([^'\n]*)'|`([^`\n]*)`/g)].map((m) => m[1] ?? m[2])
    .filter((s) => /[\u0590-\u05ff]/.test(s) && !notMessages.test(s));
  assert.ok(sent.length > 40);
  assert.deepEqual(sent.filter((s) => !EN[s]), []);
});

test('no Hebrew on the page is left out of the translations', () => {
  const allowed = [/^export const STATUS_TEXT/, /'עברית'/, /const playlistName/, /const raw = /, /String\(message\)\.match/, /^\[\/\^/];
  const left = code.split('\n').map((l) => l.trim())
    .filter((l) => !l.startsWith('//') && !allowed.some((a) => a.test(l)))
    .filter((l) => /[\u0590-\u05ff]/.test(l.replace(/\bt\('[^']*'/g, '').replace(/\s\/\/.*$/, '')));
  assert.deepEqual(left, []);
});
