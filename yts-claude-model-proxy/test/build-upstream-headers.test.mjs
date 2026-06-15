import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUpstreamHeaders, DEFAULT_ANTHROPIC_VERSION } from '../yts-claude-proxy.mjs';

test('injects x-api-key and drops host/content-length/authorization', () => {
  const out = buildUpstreamHeaders(
    {
      host: 'localhost:6522',
      'content-length': '123',
      authorization: 'Bearer old',
      connection: 'keep-alive',
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
    },
    'sk-target',
  );
  assert.equal(out['x-api-key'], 'sk-target');
  assert.equal(out.authorization, undefined);
  assert.equal(out.host, undefined);
  assert.equal(out['content-length'], undefined);
  assert.equal(out.connection, undefined);
  assert.equal(out['content-type'], 'application/json');
  assert.equal(out['anthropic-version'], '2023-06-01');
});

test('defaults anthropic-version when the incoming request lacks it', () => {
  const out = buildUpstreamHeaders({ 'content-type': 'application/json' }, 'k');
  assert.equal(out['anthropic-version'], DEFAULT_ANTHROPIC_VERSION);
});

test('does not mutate the incoming headers object', () => {
  const incoming = { host: 'x', authorization: 'a' };
  buildUpstreamHeaders(incoming, 'k');
  assert.equal(incoming.host, 'x');
  assert.equal(incoming.authorization, 'a');
});
