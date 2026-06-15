import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorBody } from '../yts-claude-proxy.mjs';

test('errorBody wraps type and message in an Anthropic error envelope', () => {
  assert.deepEqual(errorBody('invalid_request_error', 'nope'), {
    type: 'error',
    error: { type: 'invalid_request_error', message: 'nope' },
  });
});
