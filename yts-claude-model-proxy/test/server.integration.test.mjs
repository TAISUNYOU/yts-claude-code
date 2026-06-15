import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createProxyServer } from '../yts-claude-proxy.mjs';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function close(server) {
  return new Promise((resolve) => server.close(resolve));
}
const stubStore = (config) => ({ get: () => config });

test('routes a known model to the right upstream and rewrites the model name', async () => {
  let received;
  const upstream = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received = { url: req.url, apiKey: req.headers['x-api-key'], body: JSON.parse(body) };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  const upPort = await listen(upstream);

  const config = { port: 0, models: { QWEN: { base_url: `http://127.0.0.1:${upPort}`, api_key: 'sk-1', model_name: 'qwen-real' } } };
  const proxy = createProxyServer(stubStore(config), { log: () => {} });
  const proxyPort = await listen(proxy);

  const resp = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'QWEN', messages: [] }),
  });
  const json = await resp.json();

  assert.equal(resp.status, 200);
  assert.deepEqual(json, { ok: true });
  assert.equal(received.url, '/v1/messages');
  assert.equal(received.apiKey, 'sk-1');
  assert.equal(received.body.model, 'qwen-real'); // rewritten from alias

  await close(proxy);
  await close(upstream);
});

test('returns 400 for an unknown model', async () => {
  const config = { port: 0, models: { QWEN: { base_url: 'http://127.0.0.1:1', api_key: 'k', model_name: 'm' } } };
  const proxy = createProxyServer(stubStore(config), { log: () => {} });
  const proxyPort = await listen(proxy);

  const resp = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'NOPE', messages: [] }),
  });
  const json = await resp.json();
  assert.equal(resp.status, 400);
  assert.equal(json.error.type, 'invalid_request_error');
  assert.match(json.error.message, /Unknown model 'NOPE'/);
  assert.match(json.error.message, /QWEN/);
  await close(proxy);
});

test('returns 400 when the body is not valid JSON', async () => {
  const config = { port: 0, models: { M: { base_url: 'http://127.0.0.1:1', api_key: 'k', model_name: 'm' } } };
  const proxy = createProxyServer(stubStore(config), { log: () => {} });
  const proxyPort = await listen(proxy);

  const resp = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'not json',
  });
  assert.equal(resp.status, 400);
  await close(proxy);
});

test('GET / returns status and the alias list', async () => {
  const config = { port: 0, models: { QWEN: { base_url: 'http://h', api_key: 'k', model_name: 'm' }, GLM: { base_url: 'http://h', api_key: 'k', model_name: 'm2' } } };
  const proxy = createProxyServer(stubStore(config), { log: () => {} });
  const proxyPort = await listen(proxy);

  const resp = await fetch(`http://127.0.0.1:${proxyPort}/`);
  const json = await resp.json();
  assert.equal(resp.status, 200);
  assert.equal(json.status, 'ok');
  assert.deepEqual(json.models.sort(), ['GLM', 'QWEN']);
  await close(proxy);
});

test('streams an SSE response through unchanged', async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('event: a\ndata: 1\n\n');
    res.write('event: b\ndata: 2\n\n');
    res.end();
  });
  const upPort = await listen(upstream);
  const config = { port: 0, models: { M: { base_url: `http://127.0.0.1:${upPort}`, api_key: 'k', model_name: 'm' } } };
  const proxy = createProxyServer(stubStore(config), { log: () => {} });
  const proxyPort = await listen(proxy);

  const resp = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'M', messages: [] }),
  });
  assert.equal(resp.headers.get('content-type'), 'text/event-stream');
  const text = await resp.text();
  assert.match(text, /data: 1/);
  assert.match(text, /data: 2/);
  await close(proxy);
  await close(upstream);
});

test('returns 502 when the upstream is unreachable', async () => {
  const dead = http.createServer(() => {});
  const deadPort = await listen(dead);
  await close(dead); // now nothing listens on deadPort -> connection refused

  const config = { port: 0, models: { M: { base_url: `http://127.0.0.1:${deadPort}`, api_key: 'k', model_name: 'm' } } };
  const proxy = createProxyServer(stubStore(config), { log: () => {} });
  const proxyPort = await listen(proxy);

  const resp = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'M', messages: [] }),
  });
  const json = await resp.json();
  assert.equal(resp.status, 502);
  assert.equal(json.error.type, 'api_error');
  await close(proxy);
});
