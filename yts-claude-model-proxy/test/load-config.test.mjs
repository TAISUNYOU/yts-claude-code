import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../yts-claude-proxy.mjs';

function tmpFile(contents) {
  const dir = mkdtempSync(join(tmpdir(), 'yts-'));
  const p = join(dir, 'config.json');
  writeFileSync(p, contents);
  return p;
}

test('loads and validates a good config file', () => {
  const p = tmpFile(JSON.stringify({
    port: 6522,
    models: { A: { base_url: 'http://h', api_key: 'k', model_name: 'm' } },
  }));
  const cfg = loadConfig(p);
  assert.equal(cfg.port, 6522);
  assert.equal(cfg.models.A.model_name, 'm');
});

test('throws a clear error on invalid JSON', () => {
  const p = tmpFile('{ not json');
  assert.throws(() => loadConfig(p), /not valid JSON/);
});

test('propagates ENOENT for a missing file', () => {
  assert.throws(() => loadConfig('/no/such/yts-config-xyz.json'), (e) => e.code === 'ENOENT');
});
