/**
 * guards/orchestration.ts — Orchestration-mode guard.
 *
 * For setups where the top-level agent is an ORCHESTRATOR: it should delegate,
 * synthesize, and route — not implement inline. This guard fires when the
 * orchestrator produces implementation output directly (a large code block in a
 * typed language, an announced edit to a source file, "here's the
 * implementation", "let me implement…") and blocks, redirecting it to hand the
 * work to a worker agent and return to synthesize the result.
 *
 * This is OPT-IN and NOT part of `all-guards`. A solo agent editing code
 * directly is correct in most setups; only wire this hook when you actually run
 * an orchestrator/delegator pattern.
 *
 * By default the guard is DISABLED. Enable it and tune its vocabulary entirely
 * through environment variables, so nothing here assumes a particular agent
 * framework:
 *
 *   AGENT_HOOKS_ORCHESTRATION=1
 *       Turn the guard on. Absent/off ⇒ the module never fires (gate closed).
 *
 *   AGENT_HOOKS_ORCHESTRATION_DELEGATE=<text>
 *       How the nudge tells the orchestrator to delegate. Free text describing
 *       the delegation mechanism in YOUR system (e.g. a spawn command, a
 *       sub-agent call). Shown verbatim. Has a generic default.
 *
 *   AGENT_HOOKS_ORCHESTRATION_ALLOWED=<text>
 *       What the orchestrator IS allowed to write directly (e.g. plans, docs,
 *       tracking entries). Shown verbatim. Has a generic default.
 *
 * The guard is also gated off whenever YOLO / autonomous mode is active — YOLO
 * means "stop adding ceremony, ship it", and delegation enforcement is ceremony
 * by design.
 */

import {
  matchPatterns,
  joinLabels,
  type BehaviorModule,
  type Match,
  type LabeledPattern,
} from '../enforcement';

const ORCHESTRATION_PATTERNS: LabeledPattern[] = [
  // A large code block in an implementation language (200+ chars of body).
  {
    label: 'impl-code-block',
    rx: /```(typescript|tsx|javascript|jsx|go|python|py|rust|ruby|java|cpp|c\b|swift|kotlin|bash|sh)\n[\s\S]{200,}/i,
  },
  // Announcing a direct edit to an implementation/source file.
  {
    label: 'direct-edit-impl-file',
    rx: /\b(I'?ll|let me|going to|will now)\s+(edit|modify|update|write|create|patch)\s+\S+\.(ts|tsx|js|jsx|go|py|rs|rb|java|cpp|c|sh|yaml|yml|json|toml)\b/i,
  },
  // "Here's the implementation / code / fix / updated file".
  {
    label: 'here-is-impl',
    rx: /\bhere'?s? (the |my |our )?(implementation|full implementation|code|fix|solution|updated (file|function|class|component))\b/i,
  },
  // "Let me implement…" / "I'll implement…" / "I'll code this up".
  {
    label: 'inline-implement',
    rx: /\b(let me|I'?ll|I will|going to|I'?m going to)\s+(implement|write the code|code (this|that|it) up|build (this|that) inline)\b/i,
  },
];

const DEFAULT_DELEGATE =
  'Hand the implementation to a worker agent (spawn / delegate per your setup), then return here to synthesize its result.';
const DEFAULT_ALLOWED =
  'plans, design docs, task/tracking entries, and other coordination artifacts (e.g. Markdown files)';

function buildOrchestrationNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const example = matches[0]?.snippet ?? '';
  const delegate = envText('AGENT_HOOKS_ORCHESTRATION_DELEGATE', DEFAULT_DELEGATE);
  const allowed = envText('AGENT_HOOKS_ORCHESTRATION_ALLOWED', DEFAULT_ALLOWED);
  return [
    "🔴 ORCHESTRATION MODE — delegate, don't implement",
    `Implementation pattern detected: [${labels}]`,
    example ? `Snippet: "…${example}…"` : '',
    '',
    "As orchestrator, your only valid output modes are: delegate · synthesize · route.",
    '',
    `You may write directly: ${allowed}.`,
    '',
    `Everything else — code changes, builds, inline implementations — must be delegated:`,
    `  ${delegate}`,
    '',
    'Rewrite: delegate the work with a scoped brief, then synthesize the result here.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Read a non-empty env override, else the default. */
function envText(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.trim() !== '' ? v : fallback;
}

const TRUTHY = new Set(['1', 'true', 'on', 'yes']);

/** True when the orchestration guard is explicitly enabled via env. */
export function isOrchestrationEnabled(): boolean {
  const flag = process.env.AGENT_HOOKS_ORCHESTRATION;
  return flag !== undefined && TRUTHY.has(flag.trim().toLowerCase());
}

export const orchestrationGuardModule: BehaviorModule = {
  name: 'orchestration-mode-guard',
  // Opt-in AND off under YOLO: enforcement is ceremony YOLO deliberately skips.
  gate: (state) => isOrchestrationEnabled() && !state.yoloActive,
  check(text) {
    return matchPatterns(text, ORCHESTRATION_PATTERNS);
  },
  nudge(matches) {
    return buildOrchestrationNudge(matches);
  },
};
