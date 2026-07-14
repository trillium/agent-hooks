#!/usr/bin/env bun
/**
 * yolo-mode-enforcer.ts — Stop hook (independently usable).
 *
 * Enforces autonomous decision-making while YOLO / autonomous mode is active
 * (see hooks/lib/yolo-state.ts for how "active" is detected). Two behaviors:
 *
 *   • yolo-work-loop  — if a scratch/plan file still lists outstanding work,
 *                       block the Stop and push the agent to execute the next
 *                       item instead of parking with the queue non-empty.
 *   • yolo-deferral   — if the response defers a decision back to the user
 *                       ("should I…", "want me to…", option menus, "say the
 *                       word"), block and require decide → execute → document.
 *
 * As a side effect, any `YOLO_DECISION:` / `YOLO_TRADEOFF:` markers in the
 * response are appended to a decisions log (see recordDecisions), so the
 * autonomous choices leave an audit trail. This fires even when a guard blocks.
 *
 * When YOLO mode is NOT active, this hook does nothing — a clean no-op.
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
import type { EnforcerState } from './lib/enforcement';

/** Where autonomous decisions are logged (fail-silent JSONL). */
function decisionsLogPath(): string | null {
  const override = process.env.AGENT_HOOKS_DECISIONS_LOG;
  if (override !== undefined) return override.trim() === '' ? null : override;
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir) return join(projectDir, '.claude', 'yolo-decisions.jsonl');
  const home = process.env.HOME;
  if (home) return join(home, '.claude', 'yolo-decisions.jsonl');
  return null;
}

/** Append parsed YOLO decisions to the decisions log. Never throws. */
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
    /* the audit log must never break the hook */
  }
}

await runStopDispatch([yoloWorkLoopModule, yoloDeferralModule], {
  source: 'yolo-mode-enforcer',
  readScratch,
  beforeDispatch: recordDecisions,
});

process.exit(0);
