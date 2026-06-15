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
