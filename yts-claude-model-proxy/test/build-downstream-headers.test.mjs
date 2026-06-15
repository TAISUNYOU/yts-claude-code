import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDownstreamHeaders } from '../yts-claude-proxy.mjs';

test('keeps content-type but drops content-encoding/content-length', () => {
  const h = new Headers();
  h.set('content-type', 'text/event-stream');
  h.set('content-encoding', 'gzip');
  h.set('content-length', '999');
  const out = buildDownstreamHeaders(h);
  assert.equal(out['content-type'], 'text/event-stream');
  assert.equal(out['content-encoding'], undefined);
  assert.equal(out['content-length'], undefined);
});
