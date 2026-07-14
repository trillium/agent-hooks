#!/usr/bin/env bun
/**
 * all-guards.ts — Stop hook (the recommended all-in-one).
 *
 * Runs every behavioral guard in this library through a single dispatch, in a
 * deliberately ordered list (first match wins, later guards do not run):
 *
 *   1. yolo-work-loop        (YOLO only) — keep going while work is queued
 *   2. yolo-deferral         (YOLO only) — decide, don't defer
 *   3. continuation-guard    — don't promise work then stop
 *   4. coaching-guard        — don't hand verification back to the user
 *   5. preexisting-scope     — don't silently punt on scope
 *   6. assertion-guard       — verify checkable facts before stating them
 *   7. time-wait-assertion   — verify async process state; arm a fallback
 *   8. effort-time-guard     — no wall-clock effort estimates
 *
 * Rationale for the order: YOLO "keep going" beats everything when work is
 * queued; a mid-commitment stop is higher leverage than a handed-off
 * verification; handing off verification is more disruptive than an unverified
 * claim or a scope punt; the effort-time nudge is the least disruptive and
 * runs last so higher-leverage redirects win on a shared snippet.
 *
 * Also records YOLO_DECISION/YOLO_TRADEOFF markers (see yolo-mode-enforcer)
 * before dispatch, so autonomous choices are logged even when a guard blocks.
 *
 * Prefer this hook for the full experience; use the individual entrypoints
 * (yolo-mode-enforcer, continuation-guard, quality-guards, effort-time-guard)
 * when you want a subset.
 *
 * TRIGGER: Stop
 * EXIT: always 0; the block is expressed in the JSON verdict on stdout.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runStopDispatch } from './lib/dispatcher';
import { readScratch } from './lib/scratch';
import {
  yoloWorkLoopModule,
  yoloDeferralModule,
  parseYoloDecisions,
} from './lib/guards/yolo';
import { continuationGuardModule } from './lib/guards/continuation';
import {
  coachingGuardModule,
  preexistingScopeModule,
  assertionGuardModule,
  timeWaitAssertionModule,
} from './lib/guards/quality';
import { effortTimeGuardModule } from './lib/guards/effort-time';
import type { EnforcerState } from './lib/enforcement';

function decisionsLogPath(): string | null {
  const override = process.env.AGENT_HOOKS_DECISIONS_LOG;
  if (override !== undefined) return override.trim() === '' ? null : override;
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir) return join(projectDir, '.claude', 'yolo-decisions.jsonl');
  const home = process.env.HOME;
  if (home) return join(home, '.claude', 'yolo-decisions.jsonl');
  return null;
}

function recordDecisions(text: string, state: EnforcerState): void {
  const decisions = parseYoloDecisions(text, state.yoloActive);
  if (decisions.length === 0) return;
  const path = decisionsLogPath();
  if (!path) return;
  try {
    mkdirSync(dirname(path), { recursive: true });
    for (const d of decisions) {
      const entry = JSON.stringify({
        ts: new Date().toISOString(),
        decision: d.decision,
        tradeoff: d.tradeoff,
      });
      if (entry.includes('\n')) continue;
      appendFileSync(path, entry + '\n', 'utf-8');
    }
  } catch {
    /* audit log must never break the hook */
  }
}

await runStopDispatch(
  [
    yoloWorkLoopModule,
    yoloDeferralModule,
    continuationGuardModule,
    coachingGuardModule,
    preexistingScopeModule,
    assertionGuardModule,
    timeWaitAssertionModule,
    effortTimeGuardModule,
  ],
  {
    source: 'all-guards',
    readScratch,
    beforeDispatch: recordDecisions,
  },
);

process.exit(0);
