# yts-claude-model-proxy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a single-file, zero-dependency Node.js proxy that lets one Claude Code session route requests to different Anthropic-compatible local models by matching the request's `model` field against aliases in a per-user config file.

**Architecture:** A single ES module (`yts-claude-proxy.mjs`) exposes small pure functions (config validation/loading, an mtime-cached config store, alias→target routing, URL/header builders, error-envelope builder) plus an `http` request handler that ties them together and a `startServer()` entry point. Pure functions are unit-tested in isolation; the handler is tested end-to-end against a throwaway upstream server. The file exports everything for testing and only auto-starts the server when run directly (`node yts-claude-proxy.mjs`).

**Tech Stack:** Node.js 18+ only — built-in `node:http`, global `fetch`/`undici`, `node:stream` (`Readable.fromWeb`), and the built-in test runner (`node:test` + `node:assert/strict`). No npm dependencies.

**Spec:** `docs/superpowers/specs/2026-06-15-yts-claude-model-proxy-design.md`

---

## File Structure

| File | Responsibility |
|------|----------------|
| `yts-claude-proxy.mjs` | The entire deliverable: pure helpers + request handler + `startServer()` + main-guard auto-start. All functions exported for testing. |
| `package.json` | `"type": "module"` + `test` script (`node --test test/`). No dependencies. |
| `.gitignore` | Ignore `node_modules/`, `*.log`. |
| `test/error-body.test.mjs` | Unit test: `errorBody()`. |
| `test/validate-config.test.mjs` | Unit test: `validateConfig()`. |
| `test/load-config.test.mjs` | Unit test: `loadConfig()` (temp files). |
| `test/config-store.test.mjs` | Unit test: `createConfigStore()` (mtime reload + last-good). |
| `test/resolve-target.test.mjs` | Unit test: `resolveTarget()` + `HttpError`. |
| `test/build-upstream-url.test.mjs` | Unit test: `buildUpstreamUrl()`. |
| `test/build-upstream-headers.test.mjs` | Unit test: `buildUpstreamHeaders()`. |
| `test/build-downstream-headers.test.mjs` | Unit test: `buildDownstreamHeaders()`. |
| `test/server.integration.test.mjs` | Integration: handler against a throwaway upstream (routing, 400, GET /, SSE, 502, bad JSON). |
| `test/start-server.test.mjs` | `startServer()` happy path + missing-config exit (spawned). |
| `README.md` | Usage, env setup, background-model note, manual E2E checklist. |
| `claude-model-proxy-config.example.json` | Copy-paste starter config. |

**Conventions for every task:**
- Run all commands from the project root (`yts-claude-model-proxy/`).
- Run a single test file with `node --test test/<file>.test.mjs`; run everything with `npm test`.
- Each pure function is **added** to `yts-claude-proxy.mjs` (append near related code); never delete previously-built functions.

---

## Task 1: Project scaffold + git init

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `yts-claude-proxy.mjs` (skeleton: imports, constants, `isMain`, stub `startServer`, main guard)

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "yts-claude-model-proxy",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "description": "Lightweight model-routing proxy for Claude Code (Anthropic-compatible local models).",
  "bin": { "yts-claude-proxy": "yts-claude-proxy.mjs" },
  "scripts": {
    "test": "node --test test/",
    "start": "node yts-claude-proxy.mjs"
  }
}
```

- [ ] **Step 2: Create `.gitignore`**

```gitignore
node_modules/
*.log
```

- [ ] **Step 3: Create the skeleton `yts-claude-proxy.mjs`**

This must be importable without side effects (the server only starts when the file is run directly), so tests in later tasks can import functions safely.

```js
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

// --- implemented in later tasks ---
export function startServer(/* { configPath } = {} */) {
  throw new Error('startServer not implemented yet');
}

function isMain() {
  return Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
}

if (isMain()) startServer();
```

- [ ] **Step 4: Verify the file parses and imports cleanly**

Run: `node --check yts-claude-proxy.mjs`
Expected: no output, exit 0.

Run: `node -e "import('./yts-claude-proxy.mjs').then(m => console.log(m.DEFAULT_PORT))"`
Expected: prints `6522` (proves importing does NOT start the server).

- [ ] **Step 5: Initialize git and commit scaffold + the existing spec**

```bash
git init
git add package.json .gitignore yts-claude-proxy.mjs docs/superpowers/specs/2026-06-15-yts-claude-model-proxy-design.md
git commit -m "chore: scaffold yts-claude-model-proxy (skeleton + spec)"
```

> If git is already initialized, skip `git init`. If you prefer not to use git, skip all commit steps in this plan.

---

## Task 2: `errorBody()` — Anthropic error envelope

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `errorBody`)
- Test: `test/error-body.test.mjs`

- [ ] **Step 1: Write the failing test**

Create `test/error-body.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorBody } from '../yts-claude-proxy.mjs';

test('errorBody wraps type and message in an Anthropic error envelope', () => {
  assert.deepEqual(errorBody('invalid_request_error', 'nope'), {
    type: 'error',
    error: { type: 'invalid_request_error', message: 'nope' },
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/error-body.test.mjs`
Expected: FAIL — `SyntaxError: ... does not provide an export named 'errorBody'`.

- [ ] **Step 3: Implement `errorBody`**

Add to `yts-claude-proxy.mjs` (below the constants):

```js
export function errorBody(type, message) {
  return { type: 'error', error: { type, message } };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/error-body.test.mjs`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/error-body.test.mjs
git commit -m "feat: add errorBody Anthropic error envelope helper"
```

---

## Task 3: `validateConfig()` — config schema validation

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `validateConfig`)
- Test: `test/validate-config.test.mjs`

- [ ] **Step 1: Write the failing test**

Create `test/validate-config.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/validate-config.test.mjs`
Expected: FAIL — no export named `validateConfig`.

- [ ] **Step 3: Implement `validateConfig`**

Add to `yts-claude-proxy.mjs`:

```js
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/validate-config.test.mjs`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/validate-config.test.mjs
git commit -m "feat: add validateConfig schema validation"
```

---

## Task 4: `loadConfig()` — read + parse + validate a file

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `loadConfig`)
- Test: `test/load-config.test.mjs`

- [ ] **Step 1: Write the failing test**

Create `test/load-config.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/load-config.test.mjs`
Expected: FAIL — no export named `loadConfig`.

- [ ] **Step 3: Implement `loadConfig`**

Add to `yts-claude-proxy.mjs` (below `validateConfig`):

```js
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/load-config.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/load-config.test.mjs
git commit -m "feat: add loadConfig file reader"
```

---

## Task 5: `createConfigStore()` — mtime cache + last-good fallback

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `createConfigStore`)
- Test: `test/config-store.test.mjs`

Implements spec §8: reload only when mtime changes; on reload failure keep the last good config and log a warning.

- [ ] **Step 1: Write the failing test**

Create `test/config-store.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfigStore } from '../yts-claude-proxy.mjs';

function newPath() {
  return join(mkdtempSync(join(tmpdir(), 'yts-')), 'config.json');
}
// utimesSync uses seconds; distinct values guarantee a distinct mtimeMs.
function writeCfg(p, modelName, mtimeSec) {
  writeFileSync(p, JSON.stringify({ models: { A: { base_url: 'http://h', api_key: 'k', model_name: modelName } } }));
  utimesSync(p, mtimeSec, mtimeSec);
}

test('reloads when the file mtime changes', () => {
  const p = newPath();
  writeCfg(p, 'first', 1000);
  const store = createConfigStore(p, { log: () => {} });
  assert.equal(store.get().models.A.model_name, 'first');
  writeCfg(p, 'second', 2000);
  assert.equal(store.get().models.A.model_name, 'second');
});

test('keeps the last good config when a reload fails, and logs one warning', () => {
  const p = newPath();
  writeCfg(p, 'first', 1000);
  const warnings = [];
  const store = createConfigStore(p, { log: (m) => warnings.push(m) });
  assert.equal(store.get().models.A.model_name, 'first');

  writeFileSync(p, '{ broken json');
  utimesSync(p, 3000, 3000);
  assert.equal(store.get().models.A.model_name, 'first'); // unchanged
  assert.equal(warnings.length, 1);
});

test('throws when the very first load fails and nothing is cached', () => {
  const p = newPath();
  writeFileSync(p, '{ broken json');
  const store = createConfigStore(p, { log: () => {} });
  assert.throws(() => store.get());
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/config-store.test.mjs`
Expected: FAIL — no export named `createConfigStore`.

- [ ] **Step 3: Implement `createConfigStore`**

Add to `yts-claude-proxy.mjs`:

```js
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/config-store.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/config-store.test.mjs
git commit -m "feat: add createConfigStore with mtime cache and last-good fallback"
```

---

## Task 6: `HttpError` + `resolveTarget()` — alias routing

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `HttpError`, `resolveTarget`)
- Test: `test/resolve-target.test.mjs`

Implements spec §6: exact case-sensitive match; unknown/missing model → 400 with the available alias list.

- [ ] **Step 1: Write the failing test**

Create `test/resolve-target.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/resolve-target.test.mjs`
Expected: FAIL — no export named `resolveTarget`.

- [ ] **Step 3: Implement `HttpError` and `resolveTarget`**

Add to `yts-claude-proxy.mjs` (put `HttpError` near `errorBody`):

```js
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/resolve-target.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/resolve-target.test.mjs
git commit -m "feat: add HttpError and resolveTarget alias routing"
```

---

## Task 7: `buildUpstreamUrl()` — target URL construction

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `buildUpstreamUrl`)
- Test: `test/build-upstream-url.test.mjs`

Implements spec §6: strip trailing slashes from `base_url`, append the request path+query verbatim.

- [ ] **Step 1: Write the failing test**

Create `test/build-upstream-url.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/build-upstream-url.test.mjs`
Expected: FAIL — no export named `buildUpstreamUrl`.

- [ ] **Step 3: Implement `buildUpstreamUrl`**

Add to `yts-claude-proxy.mjs`:

```js
export function buildUpstreamUrl(baseUrl, reqUrl) {
  return baseUrl.replace(/\/+$/, '') + reqUrl;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/build-upstream-url.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/build-upstream-url.test.mjs
git commit -m "feat: add buildUpstreamUrl"
```

---

## Task 8: `buildUpstreamHeaders()` — request header rewrite

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `buildUpstreamHeaders`)
- Test: `test/build-upstream-headers.test.mjs`

Implements spec §7.2: copy incoming headers; drop `host`/`content-length`/`authorization`/`connection`; inject `x-api-key`; default `anthropic-version`.

- [ ] **Step 1: Write the failing test**

Create `test/build-upstream-headers.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/build-upstream-headers.test.mjs`
Expected: FAIL — no export named `buildUpstreamHeaders`.

- [ ] **Step 3: Implement `buildUpstreamHeaders`**

Add to `yts-claude-proxy.mjs` (Node lowercases incoming header names, so keys are already lowercase):

```js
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/build-upstream-headers.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/build-upstream-headers.test.mjs
git commit -m "feat: add buildUpstreamHeaders request header rewrite"
```

---

## Task 9: `buildDownstreamHeaders()` — response header filter

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `buildDownstreamHeaders`)
- Test: `test/build-downstream-headers.test.mjs`

Implements spec §7.3: copy upstream response headers but drop `content-encoding`/`content-length`/`transfer-encoding`/`connection` (the body is already decoded by `fetch`).

- [ ] **Step 1: Write the failing test**

Create `test/build-downstream-headers.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/build-downstream-headers.test.mjs`
Expected: FAIL — no export named `buildDownstreamHeaders`.

- [ ] **Step 3: Implement `buildDownstreamHeaders`**

Add to `yts-claude-proxy.mjs` (accepts a `fetch` `Headers` object, which is iterable as lowercased `[key, value]` pairs):

```js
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/build-downstream-headers.test.mjs`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/build-downstream-headers.test.mjs
git commit -m "feat: add buildDownstreamHeaders response header filter"
```

---

## Task 10: Request handler + `createProxyServer()` — end-to-end routing

**Files:**
- Modify: `yts-claude-proxy.mjs` (add `readBody`, `createRequestHandler`, `createProxyServer`)
- Test: `test/server.integration.test.mjs`

This ties together everything from Tasks 2–9: read body → parse → resolve target → rewrite model → forward via `fetch` → stream response back. Covers spec §5, §7.1, §7.3, §9.

- [ ] **Step 1: Write the failing test**

Create `test/server.integration.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/server.integration.test.mjs`
Expected: FAIL — no export named `createProxyServer`.

- [ ] **Step 3: Implement `readBody`, `createRequestHandler`, `createProxyServer`**

Add to `yts-claude-proxy.mjs`:

```js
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
        log(`${new Date().toISOString()}  ${requestedModel} → ${target.model_name}  502 ${e.message}`);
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
      log(`${new Date().toISOString()}  ${requestedModel} → ${target.model_name}@${host}  ${upstream.status}  ${Date.now() - started}ms`);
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/server.integration.test.mjs`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add yts-claude-proxy.mjs test/server.integration.test.mjs
git commit -m "feat: add request handler and createProxyServer with streaming passthrough"
```

---

## Task 11: `startServer()` + main guard wiring

**Files:**
- Modify: `yts-claude-proxy.mjs` (replace the stub `startServer`)
- Test: `test/start-server.test.mjs`

Implements spec §9 (startup config errors → exit 1; EADDRINUSE) and §10 (startup banner). Adds a `YTS_PROXY_CONFIG` env override for the config path (used for testing and power users).

- [ ] **Step 1: Write the failing test**

Create `test/start-server.test.mjs`:

```js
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
```

> The second test runs `node yts-claude-proxy.mjs` from the project root, so the relative path resolves. Always run the suite from the project root.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/start-server.test.mjs`
Expected: FAIL — `startServer not implemented yet` (the Task 1 stub throws); the spawned process exits non-1 or with a different message.

- [ ] **Step 3: Replace the stub `startServer`**

In `yts-claude-proxy.mjs`, replace the stub from Task 1:

```js
export function startServer() {
  throw new Error('startServer not implemented yet');
}
```

with the real implementation:

```js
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/start-server.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Run the full suite**

Run: `npm test`
Expected: all test files PASS (validate-config, load-config, config-store, error-body, resolve-target, build-upstream-url, build-upstream-headers, build-downstream-headers, server.integration, start-server).

- [ ] **Step 6: Commit**

```bash
git add yts-claude-proxy.mjs test/start-server.test.mjs
git commit -m "feat: implement startServer with startup validation, EADDRINUSE handling, and banner"
```

---

## Task 12: Docs — README, example config, manual E2E checklist

**Files:**
- Create: `README.md`
- Create: `claude-model-proxy-config.example.json`

- [ ] **Step 1: Create `claude-model-proxy-config.example.json`**

```json
{
  "port": 6522,
  "models": {
    "QWEN-3.6-35B": { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "qwen-3.6-35b" },
    "GLM-5.1": { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "glm-5.1" },
    "KIMI-2.6": { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "kimi-k2.6" },
    "QWEN-3.6-35B(Design)": { "base_url": "http://10.1.2.3:8080", "api_key": "sk-corp-key-002", "model_name": "qwen-3.6-35b" }
  }
}
```

- [ ] **Step 2: Create `README.md`**

````markdown
# yts-claude-model-proxy

Lightweight, zero-dependency proxy that lets a single Claude Code session switch between
Anthropic-API-compatible local models with `/model`. Requires **Node.js 18+**.

## How it works

Claude Code sends every request to one `ANTHROPIC_BASE_URL`, putting the model you picked with
`/model` into the request body's `model` field. This proxy matches that value against the aliases
in your config, rewrites it to the target's real `model_name`, injects the target API key, and
forwards the request to the target `base_url` — streaming the response straight back.

## Setup

1. Create `~/.claude/claude-model-proxy-config.json` (see `claude-model-proxy-config.example.json`):

   ```json
   {
     "port": 6522,
     "models": {
       "QWEN-3.6-35B": { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "qwen-3.6-35b" },
       "GLM-5.1":      { "base_url": "http://common.aaa.com", "api_key": "sk-corp-key-001", "model_name": "glm-5.1" }
     }
   }
   ```

2. Start the proxy (binds to `127.0.0.1` only):

   ```bash
   node yts-claude-proxy.mjs
   ```

3. In the same host, point Claude Code at it and run it:

   ```bash
   # Windows (cmd)
   set ANTHROPIC_BASE_URL=http://localhost:6522
   set ANTHROPIC_API_KEY=dummy
   claude

   # PowerShell
   $env:ANTHROPIC_BASE_URL="http://localhost:6522"; $env:ANTHROPIC_API_KEY="dummy"; claude

   # bash
   export ANTHROPIC_BASE_URL=http://localhost:6522 ANTHROPIC_API_KEY=dummy && claude
   ```

   `ANTHROPIC_API_KEY` can be any dummy value — the proxy injects the real per-model key.

4. Switch models inside the session: `/model GLM-5.1`.

## Background model (important)

Unregistered models are rejected with HTTP 400 (no fallback). Claude Code also issues background
requests with a separate small/fast model (titles, summaries). To keep those working, either:

- register that model name as an alias too, **or**
- set `ANTHROPIC_SMALL_FAST_MODEL=<a registered alias>` alongside `ANTHROPIC_BASE_URL`.

Otherwise background requests fail with 400 and some features (e.g. conversation titles) won't work.

## Config notes

- Edits are picked up automatically (re-read when the file changes); no restart needed.
- The config path can be overridden with the `YTS_PROXY_CONFIG` env var.
- `GET http://localhost:<port>/` returns the proxy status and the list of loaded aliases.

## Develop / test

```bash
npm test   # runs node --test test/
```
````

- [ ] **Step 3: Manual end-to-end verification checklist**

Perform these once against the real environment and record results:

1. Start the proxy with a real config; confirm the banner lists your aliases and the bind URL.
2. `curl http://localhost:6522/` → `{"status":"ok","models":[...]}`.
3. Launch Claude Code with `ANTHROPIC_BASE_URL`/`ANTHROPIC_API_KEY` set; send a prompt — confirm a streamed reply and a one-line proxy log (`alias → model_name@host  200`).
4. `/model <another-alias>`; send a prompt — confirm the proxy log shows the new alias/target.
5. `/model` a name that is **not** in config — confirm Claude Code surfaces a 400 "Unknown model …" error and the proxy logs it.
6. With nothing registered for the background model, confirm whether titles/summaries fail; then set `ANTHROPIC_SMALL_FAST_MODEL` to a registered alias and confirm they work.
7. Edit the config (add an alias) while the proxy runs; without restarting, `/model <new-alias>` and confirm it routes.
8. **(spec §13 assumption check)** Confirm Claude Code passes alias strings containing parentheses (e.g. `QWEN-3.6-35B(Design)`) verbatim in the request `model` field. If it rewrites/rejects them, note it and open a follow-up.
9. **(EADDRINUSE)** Start a second proxy with the same `port`; confirm it prints "port N already in use" and exits 1.

- [ ] **Step 4: Commit**

```bash
git add README.md claude-model-proxy-config.example.json
git commit -m "docs: add README, example config, and manual E2E checklist"
```

---

## Self-Review (completed during planning)

**Spec coverage:**
- §4 config schema/validation → Tasks 3–5 (validate, load, mtime store + last-good). ✓
- §5 request flow → Task 10 handler. ✓
- §6 routing (exact match, 400, URL build) → Tasks 6, 7, 10; background note → Task 12 README. ✓
- §7.1 endpoints (`/v1/messages`, `/v1/messages/count_tokens`, other `/v1/*`, `GET /`) → Task 10 handler routes all `/v1/*` through the same logic; `GET /` is proxy-local. `count_tokens` is the same code path (carries a `model`) and is exercised in the Task 12 E2E checklist. ✓
- §7.2 request headers → Task 8. ✓
- §7.3 response headers + streaming + no upstream timeout → Tasks 9, 10 (no timeout is set on `fetch`). ✓
- §8 auto-reload + last-good → Task 5. ✓
- §9 errors (config missing/invalid exit, EADDRINUSE, unknown model 400, bad JSON 400, upstream 502) → Tasks 4, 6, 10, 11. ✓
- §10 logging + banner (no body logging) → Tasks 10, 11 (handler logs metadata only). ✓
- §11 usage → Task 12 README. ✓
- §12 security (127.0.0.1 bind, no body in logs) → `HOST` constant + handler. ✓
- §13 assumption (verbatim `/model` alias passthrough) → Task 12 E2E checklist item 8. ✓
- §14 test plan → Tasks 2–11 automated + Task 12 manual checklist. ✓

**Placeholder scan:** No TODO/TBD/"handle errors appropriately" — every code and test step contains complete content.

**Type/name consistency:** `validateConfig`/`loadConfig`/`createConfigStore`/`resolveTarget`/`HttpError`/`buildUpstreamUrl`/`buildUpstreamHeaders`/`buildDownstreamHeaders`/`errorBody`/`createRequestHandler`/`createProxyServer`/`startServer` are used with identical signatures across tasks. `configStore.get()` shape (`{ port, models }`) is consistent between Task 5 (producer) and Tasks 10/11 (consumers). The `{ log }` option name is consistent across `createConfigStore`, `createRequestHandler`, and `createProxyServer`.
