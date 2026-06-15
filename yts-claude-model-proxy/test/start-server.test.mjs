import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer } from '../yts-claude-proxy.mjs';

test('startServer loads config and serves GET /', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yts-'));
  const p = join(dir, 'config.json');
  writeFileSync(p, JSON.stringify({ port: 0, models: { A: { base_url: 'http://h', api_key: 'k', model_name: 'm' } } }));

  const server = startServer({ configPath: p });
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();

  const resp = await fetch(`http://127.0.0.1:${port}/`);
  const json = await resp.json();
  assert.deepEqual(json.models, ['A']);

  await new Promise((resolve) => server.close(resolve));
});

test('exits 1 with a helpful message when config is missing (run as a process)', () => {
  const result = spawnSync(process.execPath, ['yts-claude-proxy.mjs'], {
    env: { ...process.env, YTS_PROXY_CONFIG: '/no/such/yts-config-xyz.json' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /config not found/);
});
