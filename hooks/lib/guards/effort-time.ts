/**
 * guards/effort-time.ts — Effort-time guard.
 *
 * Catches time-based effort estimates ("takes 2 hours", "1-2 days of work",
 * "~30 min to implement", "scope: 30-60min"). An LLM has no concept of
 * wall-clock time — these numbers are hallucinations dressed up as plans. They
 * leak false precision into estimates, plans, and replies, which a reader then
 * uses to discount everything downstream of the bad number.
 *
 * Does NOT fire on:
 *   • Numbers in quoted/code spans — already neutralized by stripQuotedSpans.
 *   • Time numbers the user gave; quote them in backticks when echoing back.
 *   • Technical limits ("5-minute TTL", "3000ms timeout") are not matched.
 *
 * Required reframe: complexity descriptor, concrete countables, reversibility,
 * or a task-tier shorthand.
 */

import {
  matchPatterns,
  joinLabels,
  type BehaviorModule,
  type Match,
  type LabeledPattern,
} from '../enforcement';

const EFFORT_TIME_PATTERNS: LabeledPattern[] = [
  {
    label: 'takes-N-time',
    rx: /\b(takes?|take|took|taking)\s+(about\s+|roughly\s+|approximately\s+|maybe\s+|around\s+|~\s*)?\d+\s*(-\s*\d+\s*)?(min(ute)?s?|hours?|hrs?|days?|weeks?|months?)\b/i,
  },
  {
    label: 'should-take-N-time',
    rx: /\bshould\s+take\s+(about\s+|roughly\s+|approximately\s+|maybe\s+|around\s+|~\s*)?\d+\s*(-\s*\d+\s*)?(min(ute)?s?|hours?|hrs?|days?|weeks?|months?)\b/i,
  },
  {
    label: 'will-take-N-time',
    rx: /\b(will|would|gonna|going\s+to)\s+take\s+(about\s+|roughly\s+|approximately\s+|maybe\s+|around\s+|~\s*)?\d+\s*(-\s*\d+\s*)?(min(ute)?s?|hours?|hrs?|days?|weeks?|months?)\b/i,
  },
  {
    label: 'N-time-of-work',
    rx: /\b\d+\s*(-\s*\d+\s*)?(min(ute)?s?|hours?|hrs?|days?|weeks?|months?)\s+of\s+(work|effort|coding|building|implementation|dev|refactor)/i,
  },
  {
    label: 'scope-N-time',
    rx: /\bscope\s*[:~]\s*~?\s*\d+\s*(-\s*\d+\s*)?(min(ute)?s?|hours?|hrs?|days?|weeks?|months?)\b/i,
  },
  {
    label: 'eta-estimate-N-time',
    rx: /\b(ETA|estimate(d|s)?|estimating)\s*[:~]?\s*~?\s*\d+\s*(-\s*\d+\s*)?(min(ute)?s?|hours?|hrs?|days?|weeks?|months?)\b/i,
  },
  {
    label: 'a-few-time-of',
    rx: /\b(a\s+)?(few|several|couple\s+of)\s+(minutes?|hours?|days?|weeks?|months?)\s+(of|to)\s+(work|effort|coding|building|implementation|ship|implement|finish|wrap|complete|fix)/i,
  },
  {
    label: 'a-N-of-work',
    rx: /\b(a|an|one)\s+(minute|hour|day|week|month)\s+(of|to)\s+(work|effort|coding|building|implementation|ship|implement|finish|wrap|complete|fix|refactor)\b/i,
  },
  {
    label: 'will-take-a-time',
    rx: /\b(will|would|gonna|going\s+to|should)\s+take\s+(about\s+|roughly\s+|approximately\s+|maybe\s+|around\s+|~\s*)?(a|an|one)\s+(minute|hour|day|week|month)\b/i,
  },
  {
    label: 'takes-a-time',
    rx: /\b(takes?|take|took|taking)\s+(about\s+|roughly\s+|approximately\s+|maybe\s+|around\s+|~\s*)?(a|an|one)\s+(minute|hour|day|week|month)\b/i,
  },
];

function buildEffortTimeNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const example = matches[0]?.snippet ?? '';
  return [
    '🔴 EFFORT-TIME GUARD — no time-unit estimates',
    `Time-based effort estimate detected: [${labels}]`,
    example ? `Snippet: "…${example}…"` : '',
    '',
    'An LLM has no concept of wall-clock time. "X hours" / "X days" / "~30 min"',
    'are hallucinations dressed up as plans — they feel grounded but are not.',
    '',
    'REFRAME the estimate in one grounded vocabulary:',
    '  1. Complexity:    trivial · small · medium · large · very-large',
    '  2. Countables:    N files · N decisions · N integration points · N tests · ~N LOC',
    '  3. Blast radius:  reversible · irreversible · low-blast · high-blast',
    '',
    'Exception: pass through time numbers the USER gave you. Quote them in',
    'backticks when echoing back so this guard ignores them.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const effortTimeGuardModule: BehaviorModule = {
  name: 'effort-time-guard',
  gate: 'always',
  check(text) {
    return matchPatterns(text, EFFORT_TIME_PATTERNS);
  },
  nudge(matches) {
    return buildEffortTimeNudge(matches);
  },
};
