/**
 * scratch.ts — Locate and read a scratch/plan file for the YOLO work loop.
 *
 * The yolo-work-loop guard inspects a running "scratch" document that tracks
 * outstanding background work. This resolves the first existing candidate:
 *
 *   1. $AGENT_HOOKS_SCRATCH                        (explicit override)
 *   2. $CLAUDE_PROJECT_DIR/Plans/scratch.md
 *   3. $CLAUDE_PROJECT_DIR/.claude/scratch.md
 *   4. $HOME/.claude/scratch.md
 *
 * Returns null when none exist — the guard then simply does not fire.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

function candidatePaths(): string[] {
  const paths: string[] = [];
  const override = process.env.AGENT_HOOKS_SCRATCH;
  if (override && override.trim() !== '') paths.push(override);

  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir) {
    paths.push(join(projectDir, 'Plans', 'scratch.md'));
    paths.push(join(projectDir, '.claude', 'scratch.md'));
  }

  const home = process.env.HOME;
  if (home) paths.push(join(home, '.claude', 'scratch.md'));

  return paths;
}

/** Read the first existing scratch file, or null if none is found. */
export function readScratch(): string | null {
  for (const p of candidatePaths()) {
    try {
      if (existsSync(p)) return readFileSync(p, 'utf-8');
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}
