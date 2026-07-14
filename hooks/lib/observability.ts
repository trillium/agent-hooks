/**
 * observability.ts — Optional, fail-silent hook-firing log.
 *
 * When a guard fires it records one JSONL line so you can audit which guards
 * are actually catching things. This is best-effort: a full disk, a missing
 * directory, or any other error is swallowed. A guard must never fail because
 * logging failed.
 *
 * Log location resolution (first wins):
 *   1. $AGENT_HOOKS_LOG            — explicit override, an absolute file path
 *   2. $CLAUDE_PROJECT_DIR/.claude/agent-hooks-firings.jsonl  (project-scoped)
 *   3. $HOME/.claude/agent-hooks-firings.jsonl                (user-scoped)
 *
 * Set $AGENT_HOOKS_LOG to an empty string to disable logging entirely.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

function resolveLogPath(): string | null {
  const override = process.env.AGENT_HOOKS_LOG;
  if (override !== undefined) {
    // Explicit empty string disables logging.
    return override.trim() === '' ? null : override;
  }
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir) {
    return join(projectDir, '.claude', 'agent-hooks-firings.jsonl');
  }
  const home = process.env.HOME;
  if (home) {
    return join(home, '.claude', 'agent-hooks-firings.jsonl');
  }
  return null;
}

/**
 * Append one firing record. `source` is the guard name; `text` is a short
 * human-readable summary. Never throws.
 */
export function logHookFiring(source: string, text: string, meta?: { session_id?: string }): void {
  try {
    const path = resolveLogPath();
    if (!path) return;

    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      source,
      text: text.slice(0, 400),
      ...(meta?.session_id ? { session_id: meta.session_id } : {}),
    });
    // A newline inside the serialized record would corrupt the JSONL — skip it.
    if (entry.includes('\n')) return;

    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, entry + '\n', 'utf-8');
  } catch {
    /* visibility must never break a hook */
  }
}
