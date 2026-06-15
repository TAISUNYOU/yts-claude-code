#!/usr/bin/env node
/**
 * TSC Custom Status Line (3줄 포맷)
 * 줄1: FOLDER : {cwd}
 * 줄2: MODEL : {model} | EFFORT : {effort} | AVG THK : {avgThk}
 * 줄3: CTX[{maxTok}] : {bar} {pct}%
 *
 * 라벨은 기본색, 변수값만 초록색(\x1b[32m).
 * CTX(바 + 퍼센트)는 사용량 80% 이상이면 빨간색(\x1b[31m).
 */

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// ── ANSI Colors ──────────────────────────────────────────────────────────────
const GRN = '\x1b[32m';   // 초록색 (CTX 정상)
const RED = '\x1b[31m';   // 빨간색 (CTX >= 80%)
const RST = '\x1b[0m';    // reset

// ── Stdin ────────────────────────────────────────────────────────────────────
async function readStdin() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  try {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) chunks.push(chunk);
    const raw = chunks.join('');
    if (!raw.trim()) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ── Token 표시 포맷 ───────────────────────────────────────────────────────────
// 1,000 이상 → K, 1,000,000 이상 → M. 그 미만은 그대로.
function fmtTokens(n, decimals = 2) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(decimals)}M`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(decimals)}K`;
  return String(n);
}

// ── Average thinking time ─────────────────────────────────────────────────────
// assistant(thinking=true) → 바로 다음 assistant(thinking=false) 의 시간 차 = thinking 시간.
// 5초 미만은 제외하고 평균 산출.
function avgThinkingTime(transcriptPath) {
  if (!transcriptPath) return null;
  try {
    const lines = readFileSync(transcriptPath, 'utf8').split('\n');
    const events = [];
    for (const line of lines) {
      if (!line) continue;
      try {
        const o = JSON.parse(line);
        if (o.type === 'assistant' && !o.isSidechain && o.timestamp) {
          const hasThinking = (o.message?.content ?? []).some(b => b.type === 'thinking');
          events.push({ ts: new Date(o.timestamp).getTime(), hasThinking });
        }
      } catch { /* skip */ }
    }
    const durations = [];
    for (let i = 0; i < events.length - 1; i++) {
      if (events[i].hasThinking && !events[i + 1].hasThinking) {
        durations.push(events[i + 1].ts - events[i].ts);
      }
    }
    const significant = durations.filter(d => d >= 5000);
    if (!significant.length) return null;
    return significant.reduce((a, b) => a + b, 0) / significant.length;
  } catch {
    return null;
  }
}

// ── Duration 포맷 ─────────────────────────────────────────────────────────────
function fmtDuration(ms) {
  if (ms === null) return 'N/A';
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${(s - m * 60).toFixed(1)}s`;
}

// ── Context usage bar (20 cells) ─────────────────────────────────────────────
function makeBar(pct) {
  const filled = Math.max(0, Math.min(25, Math.round(pct / 4)));
  return '█'.repeat(filled) + '░'.repeat(25 - filled);
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const stdin = await readStdin();

  const model  = stdin?.model?.display_name ?? 'Unknown';
  const pct    = Math.round(stdin?.context_window?.used_percentage ?? 0);

  let effort = stdin?.effort?.level ?? 'unknown';
  try {
    const s = JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'));
    if (s.effortLevel) effort = s.effortLevel;
  } catch { /* ignore */ }

  const maxTok = stdin?.context_window?.context_window_size ?? 0;
  const ctxColor = pct >= 80 ? RED : GRN;
  const bar = makeBar(pct);

  const avgThkMs = avgThinkingTime(stdin?.transcript_path);

  const line1 = `${GRN}${model}${RST} | ${GRN}${effort}${RST} | Average Thinking : ${GRN}${fmtDuration(avgThkMs)}${RST} | Context[${GRN}${fmtTokens(maxTok, 0)}${RST}] : ${ctxColor}${bar}${RST} ${ctxColor}${pct}%${RST}`;

  process.stdout.write(line1 + '\n');
}

main();
