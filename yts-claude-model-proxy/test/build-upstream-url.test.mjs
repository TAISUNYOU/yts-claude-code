import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUpstreamUrl } from '../yts-claude-proxy.mjs';

test('joins base_url and request path', () => {
  assert.equal(buildUpstreamUrl('http://common.aaa.com', '/v1/messages'), 'http://common.aaa.com/v1/messages');
});

test('preserves the query string', () => {
  assert.equal(buildUpstreamUrl('http://h:8080', '/v1/messages?beta=true'), 'http://h:8080/v1/messages?beta=true');
});

test('strips trailing slashes from base_url', () => {
  assert.equal(buildUpstreamUrl('http://h/', '/v1/messages'), 'http://h/v1/messages');
  assert.equal(buildUpstreamUrl('http://h///', '/v1/messages'), 'http://h/v1/messages');
});

test('supports a base_url that already has a path prefix', () => {
  assert.equal(buildUpstreamUrl('http://h/api', '/v1/messages'), 'http://h/api/v1/messages');
});
