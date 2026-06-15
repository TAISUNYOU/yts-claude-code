import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, DEFAULT_PORT } from '../yts-claude-proxy.mjs';

const goodModels = { A: { base_url: 'http://h', api_key: 'k', model_name: 'm' } };

test('defaults port to DEFAULT_PORT when omitted', () => {
  assert.equal(validateConfig({ models: goodModels }).port, DEFAULT_PORT);
});

test('keeps a provided integer port', () => {
  assert.equal(validateConfig({ port: 7000, models: goodModels }).port, 7000);
});

test('returns the normalized models map', () => {
  assert.equal(validateConfig({ models: goodModels }).models.A.model_name, 'm');
});

test('throws when models is missing or not an object', () => {
  assert.throws(() => validateConfig({}), /config\.models must be an object/);
  assert.throws(() => validateConfig({ models: [] }), /config\.models must be an object/);
});

test('throws when models is empty', () => {
  assert.throws(() => validateConfig({ models: {} }), /at least one model/);
});

test('throws when a model is missing a required string field', () => {
  assert.throws(() => validateConfig({ models: { A: { api_key: 'k', model_name: 'm' } } }), /base_url/);
  assert.throws(() => validateConfig({ models: { A: { base_url: '', api_key: 'k', model_name: 'm' } } }), /base_url/);
});

test('throws when port is not an integer', () => {
  assert.throws(() => validateConfig({ port: 'x', models: goodModels }), /port must be an integer/);
});
