#!/usr/bin/env bun
/**
 * redirect-detection.ts — UserPromptSubmit hook (independently usable).
 *
 * Detects when the user is correcting course — swapping the tool/skill, changing
 * approach, or cancelling the previous action. These are high-signal moments: a
 * tool miss or a wrong-approach call the agent should register before acting.
 *
 * Unlike the Stop guards, this hook NEVER blocks. It:
 *   • writes stdout — injected into the agent's next turn as context, so the
 *     agent re-reads the corrected instruction carefully; and
 *   • appends a structured record to a corrections log for later review.
 *
 * TRIGGER: UserPromptSubmit
 * EXIT: always 0. Never blocks the prompt.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readHookInput, resolveUserPrompt } from './lib/hook-io';
import { logHookFiring } from './lib/observability';

type CorrectionType = 'tool_miss' | 'approach_redirect' | 'cancel_redirect';

interface CorrectionSignal {
  ts: string;
  session_id: string;
  prompt_excerpt: string;
  correction_type: CorrectionType;
  confidence: 'high' | 'medium';
}

// Ordered most-specific → least; first match wins.
const PATTERNS: Array<{ re: RegExp; type: CorrectionType; confidence: 'high' | 'medium' }> = [
  { re: /(use|try|run)\s+.{2,40}?,?\s*(not|instead of|rather than)\s+.{2,20}/i, type: 'tool_miss', confidence: 'high' },
  { re: /(don't|do not|stop)\s+(using|calling|running|with)\s+.{2,30},?\s*(use|try|run)\s+/i, type: 'tool_miss', confidence: 'high' },
  { re: /\b(wrong|incorrect)\s+(tool|skill|command|approach|function|method|way)\b/i, type: 'tool_miss', confidence: 'high' },
  { re: /not\s+that\s+(one|tool|skill|command|way)\b/i, type: 'tool_miss', confidence: 'high' },
  { re: /that['']?s\s+(not|the wrong)\s+(right|what|it|the)\b/i, type: 'tool_miss', confidence: 'medium' },

  { re: /^(cancel that|stop that|ignore that|forget that|never\s*mind|disregard that)\b/i, type: 'cancel_redirect', confidence: 'high' },
  { re: /^(stop|cancel|abort)[,.\s]/i, type: 'cancel_redirect', confidence: 'medium' },

  { re: /^(no[,.]\s+|nope[,.]\s+)(use|try|run|call|go with|do)\s/i, type: 'approach_redirect', confidence: 'high' },
  { re: /^(wait[,.]\s+)(use|try|run|call|go with|actually)\s/i, type: 'approach_redirect', confidence: 'high' },
  { re: /^(actually[,.]\s+)(use|try|run|call|don't|no)\s/i, type: 'approach_redirect', confidence: 'medium' },
  { re: /^(hold on[,.]|not that[,.]|wrong[,.])\s+/i, type: 'approach_redirect', confidence: 'medium' },
];

function detect(prompt: string): { type: CorrectionType; confidence: 'high' | 'medium' } | null {
  const trimmed = prompt.trim();
  for (const { re, type, confidence } of PATTERNS) {
    if (re.test(trimmed)) return { type, confidence };
  }
  return null;
}

function correctionsLogPath(): string | null {
  const override = process.env.AGENT_HOOKS_CORRECTIONS_LOG;
  if (override !== undefined) return override.trim() === '' ? null : override;
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir) return join(projectDir, '.claude', 'agent-hooks-corrections.jsonl');
  const home = process.env.HOME;
  if (home) return join(home, '.claude', 'agent-hooks-corrections.jsonl');
  return null;
}

function logCorrection(signal: CorrectionSignal): void {
  try {
    const path = correctionsLogPath();
    if (!path) return;
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, JSON.stringify(signal) + '\n', 'utf-8');
  } catch {
    /* non-fatal */
  }
}

const LABELS: Record<CorrectionType, string> = {
  tool_miss: 'TOOL MISS — the user is correcting which tool or skill to use',
  approach_redirect: 'APPROACH REDIRECT — the user is changing course from the previous response',
  cancel_redirect: 'CANCEL — the user is stopping the previous approach entirely',
};

async function main(): Promise<void> {
  const input = await readHookInput();
  if (!input) process.exit(0);

  const prompt = resolveUserPrompt(input);
  if (!prompt || prompt.length < 5) process.exit(0);

  const match = detect(prompt);
  if (!match) process.exit(0);

  logCorrection({
    ts: new Date().toISOString(),
    session_id: input.session_id ?? 'unknown',
    prompt_excerpt: prompt.slice(0, 200),
    correction_type: match.type,
    confidence: match.confidence,
  });
  logHookFiring(
    'redirect-detection',
    `detected ${match.type} (${match.confidence}): "${prompt.slice(0, 60)}"`,
    { session_id: input.session_id },
  );

  const context = [
    `[REDIRECT SIGNAL | ${match.confidence.toUpperCase()} confidence | ${match.type}]`,
    LABELS[match.type] + '.',
    'Read the corrected instruction carefully before acting.',
  ].join(' ');

  process.stdout.write(context + '\n');
  process.exit(0);
}

main().catch(() => process.exit(0));
