#!/usr/bin/env node
import http from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

export const DEFAULT_PORT = 6522;
export const HOST = '127.0.0.1';
export const DEFAULT_ANTHROPIC_VERSION = '2023-06-01';

export class HttpError extends Error {
  constructor(status, errorType, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.errorType = errorType;
  }
}

export function resolveTarget(config, model) {
  if (typeof model !== 'string' || model.length === 0) {
    throw new HttpError(400, 'invalid_request_error', 'request body is missing a "model" field');
  }
  const target = config.models[model];
  if (!target) {
    const available = Object.keys(config.models).join(', ');
    throw new HttpError(400, 'invalid_request_error', `Unknown model '${model}'. Available: ${available}`);
  }
  return target;
}

export function errorBody(type, message) {
  return { type: 'error', error: { type, message } };
}

export function validateConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('config must be a JSON object');
  }
  const { models } = raw;
  if (!models || typeof models !== 'object' || Array.isArray(models)) {
    throw new Error('config.models must be an object');
  }
  const aliases = Object.keys(models);
  if (aliases.length === 0) {
    throw new Error('config.models must contain at least one model');
  }
  for (const alias of aliases) {
    const target = models[alias];
    for (const field of ['base_url', 'api_key', 'model_name']) {
      if (!target || typeof target[field] !== 'string' || target[field].length === 0) {
        throw new Error(`model "${alias}" is missing required string field "${field}"`);
      }
    }
  }
  let port = DEFAULT_PORT;
  if (raw.port !== undefined) {
    if (typeof raw.port !== 'number' || !Number.isInteger(raw.port)) {
      throw new Error('config.port must be an integer');
    }
    port = raw.port;
  }
  return { port, models };
}

export function loadConfig(path) {
  const text = readFileSync(path, 'utf8');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`config is not valid JSON: ${e.message}`);
  }
  return validateConfig(raw);
}

export function createConfigStore(path, { log = console.error } = {}) {
  let cached = null;
  let cachedMtimeMs = -1;
  return {
    get() {
      let mtimeMs;
      try {
        mtimeMs = statSync(path).mtimeMs;
      } catch (e) {
        if (cached) {
          log(`[yts-proxy] config stat failed, keeping last good config: ${e.message}`);
          return cached;
        }
        throw e;
      }
      if (mtimeMs === cachedMtimeMs && cached) return cached;
      try {
        cached = loadConfig(path);
        cachedMtimeMs = mtimeMs;
        return cached;
      } catch (e) {
        if (cached) {
          log(`[yts-proxy] config reload failed, keeping last good config: ${e.message}`);
          return cached;
        }
        throw e;
      }
    },
  };
}

export function buildUpstreamHeaders(incoming, apiKey) {
  const headers = { ...incoming };
  delete headers.host;
  delete headers['content-length'];
  delete headers.authorization;
  delete headers.connection;
  headers['x-api-key'] = apiKey;
  if (!headers['anthropic-version']) {
    headers['anthropic-version'] = DEFAULT_ANTHROPIC_VERSION;
  }
  return headers;
}

export function buildUpstreamUrl(baseUrl, reqUrl) {
  return baseUrl.replace(/\/+$/, '') + reqUrl;
}

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
]);

export function buildDownstreamHeaders(upstreamHeaders) {
  const out = {};
  for (const [key, value] of upstreamHeaders) {
    if (!HOP_BY_HOP_RESPONSE_HEADERS.has(key.toLowerCase())) {
      out[key] = value;
    }
  }
  return out;
}

// --- request handler ---

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createRequestHandler(configStore, { log = console.log } = {}) {
  return async (req, res) => {
    const started = Date.now();
    const sendJson = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };

    try {
      const urlPath = req.url.split('?')[0];

      // proxy-local health/info endpoint
      if (req.method === 'GET' && urlPath === '/') {
        return sendJson(200, { status: 'ok', models: Object.keys(configStore.get().models) });
      }
      if (!urlPath.startsWith('/v1/')) {
        return sendJson(404, errorBody('not_found', `no route for ${req.method} ${urlPath}`));
      }

      const rawBody = await readBody(req);
      let body;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return sendJson(400, errorBody('invalid_request_error', 'request body is not valid JSON'));
      }

      const config = configStore.get();
      const requestedModel = body && body.model;
      let target;
      try {
        target = resolveTarget(config, requestedModel);
      } catch (e) {
        if (e instanceof HttpError) {
          log(`${new Date().toISOString()}  ${requestedModel ?? '(none)'}  ${e.status} ${e.message}`);
          return sendJson(e.status, errorBody(e.errorType, e.message));
        }
        throw e;
      }

      body.model = target.model_name;
      const upstreamUrl = buildUpstreamUrl(target.base_url, req.url);
      const headers = buildUpstreamHeaders(req.headers, target.api_key);

      let upstream;
      try {
        upstream = await fetch(upstreamUrl, {
          method: req.method,
          headers,
          body: JSON.stringify(body),
        });
      } catch (e) {
        log(`${new Date().toISOString()}  ${requestedModel} -> ${target.model_name}  502 ${e.message}`);
        return sendJson(502, errorBody('api_error', `upstream request failed: ${e.message}`));
      }

      res.writeHead(upstream.status, buildDownstreamHeaders(upstream.headers));
      if (upstream.body) {
        const src = Readable.fromWeb(upstream.body);
        src.on('error', () => res.destroy());
        src.pipe(res);
        await new Promise((resolve) => {
          res.on('finish', resolve);
          res.on('close', resolve);
        });
      } else {
        res.end();
      }

      const host = new URL(upstreamUrl).host;
      log(`${new Date().toISOString()}  ${requestedModel} -> ${target.model_name}@${host}  ${upstream.status}  ${Date.now() - started}ms`);
    } catch (e) {
      if (!res.headersSent) {
        sendJson(500, errorBody('api_error', e.message));
      } else {
        res.destroy();
      }
    }
  };
}

export function createProxyServer(configStore, options = {}) {
  return http.createServer(createRequestHandler(configStore, options));
}

// --- startup ---

export function startServer({ configPath } = {}) {
  const path =
    configPath ||
    process.env.YTS_PROXY_CONFIG ||
    join(homedir(), '.claude', 'claude-model-proxy-config.json');

  const store = createConfigStore(path);
  let config;
  try {
    config = store.get();
  } catch (e) {
    if (e.code === 'ENOENT') {
      console.error(`[yts-proxy] config not found: ${path}`);
      console.error('Create it with at least one model. Example:');
      console.error(
        JSON.stringify(
          { port: DEFAULT_PORT, models: { 'MY-MODEL': { base_url: 'http://host:port', api_key: 'sk-...', model_name: 'real-model-name' } } },
          null,
          2,
        ),
      );
    } else {
      console.error(`[yts-proxy] invalid config: ${e.message}`);
    }
    process.exit(1);
  }

  const server = createProxyServer(store);
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`[yts-proxy] port ${config.port} already in use — change "port" in ${path}`);
    } else {
      console.error(`[yts-proxy] server error: ${e.message}`);
    }
    process.exit(1);
  });
  server.listen(config.port, HOST, () => {
    const { port } = server.address();
    console.log(`[yts-proxy] listening on http://${HOST}:${port}`);
    console.log(`[yts-proxy] config:  ${path}`);
    console.log(`[yts-proxy] models:  ${Object.keys(config.models).join(', ')}`);
    console.log(`[yts-proxy] point Claude Code at it: ANTHROPIC_BASE_URL=http://localhost:${port}`);
  });
  return server;
}

function isMain() {
  return Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
}

if (isMain()) startServer();
