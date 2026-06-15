import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTarget, HttpError } from '../yts-claude-proxy.mjs';

const config = {
  port: 6522,
  models: {
    QWEN: { base_url: 'http://h1', api_key: 'k1', model_name: 'qwen-real' },
    GLM: { base_url: 'http://h2', api_key: 'k2', model_name: 'glm-real' },
  },
};

test('returns the target for a known alias', () => {
  assert.equal(resolveTarget(config, 'QWEN').model_name, 'qwen-real');
});

test('matching is case-sensitive (exact only)', () => {
  assert.throws(() => resolveTarget(config, 'qwen'), HttpError);
});

test('unknown model throws a 400 HttpError listing available aliases', () => {
  try {
    resolveTarget(config, 'nope');
    assert.fail('expected throw');
  } catch (e) {
    assert.ok(e instanceof HttpError);
    assert.equal(e.status, 400);
    assert.equal(e.errorType, 'invalid_request_error');
    assert.match(e.message, /Unknown model 'nope'/);
    assert.match(e.message, /QWEN, GLM/);
  }
});

test('missing model throws a 400 HttpError', () => {
  try {
    resolveTarget(config, undefined);
    assert.fail('expected throw');
  } catch (e) {
    assert.equal(e.status, 400);
    assert.match(e.message, /missing a "model" field/);
  }
});
