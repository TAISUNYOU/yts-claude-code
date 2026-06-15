import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfigStore } from '../yts-claude-proxy.mjs';

function newPath() {
  return join(mkdtempSync(join(tmpdir(), 'yts-')), 'config.json');
}
// utimesSync uses seconds; distinct values guarantee a distinct mtimeMs.
function writeCfg(p, modelName, mtimeSec) {
  writeFileSync(p, JSON.stringify({ models: { A: { base_url: 'http://h', api_key: 'k', model_name: modelName } } }));
  utimesSync(p, mtimeSec, mtimeSec);
}

test('reloads when the file mtime changes', () => {
  const p = newPath();
  writeCfg(p, 'first', 1000);
  const store = createConfigStore(p, { log: () => {} });
  assert.equal(store.get().models.A.model_name, 'first');
  writeCfg(p, 'second', 2000);
  assert.equal(store.get().models.A.model_name, 'second');
});

test('keeps the last good config when a reload fails, and logs one warning', () => {
  const p = newPath();
  writeCfg(p, 'first', 1000);
  const warnings = [];
  const store = createConfigStore(p, { log: (m) => warnings.push(m) });
  assert.equal(store.get().models.A.model_name, 'first');

  writeFileSync(p, '{ broken json');
  utimesSync(p, 3000, 3000);
  assert.equal(store.get().models.A.model_name, 'first'); // unchanged
  assert.equal(warnings.length, 1);
});

test('throws when the very first load fails and nothing is cached', () => {
  const p = newPath();
  writeFileSync(p, '{ broken json');
  const store = createConfigStore(p, { log: () => {} });
  assert.throws(() => store.get());
});
