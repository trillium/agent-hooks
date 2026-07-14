/**
 * yolo-state.ts — Detect whether "YOLO" / autonomous mode is active.
 *
 * YOLO mode means: the agent has standing authorization to make routine,
 * reversible decisions itself instead of handing them back to the user. The
 * yolo-mode-enforcer and yolo-work-loop guards only fire while it is active.
 *
 * Detection, first source that answers wins (fail-closed — anything unset,
 * unreadable, or unparseable means NOT active):
 *
 *   1. $AGENT_HOOKS_YOLO   — "1" / "true" / "on" = active; anything else = off.
 *   2. State file JSON `{ "active": true }`, path resolved from:
 *        $AGENT_HOOKS_YOLO_FILE                       (explicit override), else
 *        $CLAUDE_PROJECT_DIR/.claude/yolo.json         (project-scoped), else
 *        $HOME/.claude/yolo.json                       (user-scoped).
 *
 * Fail-closed is deliberate: a misconfigured install should behave as regular
 * mode (guards that defer to the user stay on), never as silent autonomy.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

interface YoloFile {
  active?: boolean;
}

const TRUTHY = new Set(['1', 'true', 'on', 'yes']);

function resolveStateFile(): string | null {
  const override = process.env.AGENT_HOOKS_YOLO_FILE;
  if (override && override.trim() !== '') return override;

  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir) return join(projectDir, '.claude', 'yolo.json');

  const home = process.env.HOME;
  if (home) return join(home, '.claude', 'yolo.json');

  return null;
}

/**
 * True iff YOLO mode is explicitly active. Any error or absence → false.
 */
export function isYoloActive(): boolean {
  const envFlag = process.env.AGENT_HOOKS_YOLO;
  if (envFlag !== undefined) {
    return TRUTHY.has(envFlag.trim().toLowerCase());
  }

  const path = resolveStateFile();
  if (!path || !existsSync(path)) return false;

  try {
    const state = JSON.parse(readFileSync(path, 'utf-8')) as YoloFile;
    return state.active === true;
  } catch {
    return false;
  }
}
