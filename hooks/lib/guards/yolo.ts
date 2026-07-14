/**
 * guards/yolo.ts — YOLO-mode behavioral guards.
 *
 * Two modules, both gated on YOLO / autonomous mode being active:
 *
 *   yoloWorkLoopModule    — when a scratch/plan file still lists outstanding
 *                           background work (in-flight agents, open PRs, pending
 *                           items), block the Stop and push the agent to pick
 *                           the next item and execute it. Stops the agent from
 *                           parking with queued work undone.
 *
 *   yoloDeferralModule    — when the response defers a decision back to the
 *                           user ("should I…", "want me to…", option menus,
 *                           "say the word"), block and require: decide, execute,
 *                           document. Autonomy means making the call.
 *
 * Also exported: `extractOutstandingWork` (scratch parser) and
 * `captureYoloDecisions` (records YOLO_DECISION/YOLO_TRADEOFF markers), so the
 * yolo entrypoint can wire scratch reading and decision auto-capture.
 */

import {
  matchPatterns,
  joinLabels,
  type BehaviorModule,
  type Match,
  type LabeledPattern,
} from '../enforcement';

// ── Scratch-driven work loop ────────────────────────────────────────────────

/**
 * Extract outstanding-work bullets from a scratch/plan document. Scans three
 * conventional sections and keeps `-`-prefixed lines that are not "None".
 * Each item is tagged with its section for the nudge.
 */
export function extractOutstandingWork(scratch: string): string[] {
  const items: string[] = [];
  const sections = ['Active Background Agents', 'Open PRs', 'Pending'];
  for (const section of sections) {
    const rx = new RegExp(`##\\s+${section}([\\s\\S]*?)(?=\\n##|$)`, 'i');
    const m = scratch.match(rx);
    if (!m) continue;
    const lines = m[1]
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('-') && !l.includes('None'));
    items.push(...lines.map((l) => `[${section}] ${l}`));
  }
  return items;
}

function buildWorkLoopPrompt(items: string[]): string {
  return [
    '🟡 YOLO MODE — KEEP GOING',
    '',
    "Outstanding work detected. Don't stop — pick the next item and execute it.",
    '',
    'In-flight / pending:',
    ...items.map((i) => `  ${i}`),
    '',
    "Action: pick ONE item, make the call, ship it. State what you're doing in one sentence, then do it.",
    'No exceptions. No stopping. Execute.',
  ].join('\n');
}

export const yoloWorkLoopModule: BehaviorModule = {
  name: 'yolo-work-loop',
  gate: (state) => state.yoloActive,
  check(_text, state) {
    if (state.scratch === null) return [];
    const items = extractOutstandingWork(state.scratch);
    if (items.length === 0) return [];
    return items.map<Match>((item) => {
      const sectionMatch = item.match(/^\[([^\]]+)\]\s*(.*)$/);
      return {
        label: sectionMatch?.[1] ?? 'item',
        snippet: sectionMatch?.[2] ?? item,
      };
    });
  },
  nudge(matches) {
    const items = matches.map((m) => `[${m.label}] ${m.snippet}`);
    return buildWorkLoopPrompt(items);
  },
};

// ── Deferral detection ──────────────────────────────────────────────────────

const DEFERRAL_PATTERNS: LabeledPattern[] = [
  { label: 'your-call', rx: /\byour call\b/i },
  { label: 'your-choice', rx: /\byour choice\b/i },
  { label: 'up-to-you', rx: /\bup to you\b/i },
  { label: 'let-me-know', rx: /\blet me know\b/i },
  {
    label: 'should-i',
    rx: /\bshould I (proceed|continue|go ahead|do that|try|fix|apply|push|merge|delete|remove|create|add)\b/i,
  },
  { label: 'want-me-to', rx: /\bwant me to\b/i },
  { label: 'do-you-want', rx: /\bdo you want\b/i },
  { label: 'would-you-like', rx: /\bwould you like\b/i },
  {
    label: 'which-prefer',
    rx: /\bwhich (one|approach|option|path|version)\s+(do you|would you|should)/i,
  },
  {
    label: 'option-menu',
    rx: /\bhere are (the |your |a few |some |\d+\s+)?(options|approaches|paths|ways)\b/i,
  },
  {
    label: 'a-or-b-menu',
    rx: /\b(option|approach|path)\s+(a|b|c|1|2|3)\b[\s\S]{0,400}\b(option|approach|path)\s+(a|b|c|1|2|3)\b/i,
  },
  { label: 'i-can-either', rx: /\bI can either\b/i },
  { label: 'pick-one', rx: /\b(pick|choose) one\b/i },
  { label: 'tell-me-which', rx: /\btell me which\b/i },
  { label: 'say-go', rx: /\bsay go\b/i },
  { label: 'ready-to-proceed', rx: /\bready to (proceed|start|go|kick off|begin|execute)\b/i },
  {
    label: 'another-round',
    rx: /\b(fire|launch|start|run|kick off|do|want).{0,30}(another|next).{0,20}(round|batch|wave|pass)\b/i,
  },
  {
    label: 'youll-need-to',
    rx: /\byou'?ll need to\s+(create|open|submit|run|push|merge|add|configure|set up|install|approve|review|do|make|fix|update|change)\b/i,
  },
  { label: 'say-the-word', rx: /\b(just\s+)?say the word\b/i },
  { label: 'give-the-word', rx: /\b(just\s+)?give the word\b/i },
  { label: 'at-your-signal', rx: /\b(at|on)\s+your\s+(signal|word|go|green light|say-?so)\b/i },
  { label: 'when-youre-ready', rx: /\bwhen(ever)?\s+you'?re\s+ready\b/i },
];

function buildDeferralNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const example = matches[0]?.snippet ?? '';
  return [
    '🟡 YOLO MODE ENFORCER',
    `Deferral patterns detected: [${labels}].`,
    example ? `Snippet: "…${example}…"` : '',
    '',
    "YOLO contract: make the call, ship it, document it in one sentence. Don't hand decisions back.",
    '',
    '  1. Pick the option you would have recommended.',
    '  2. Execute it now.',
    '  3. Document the decision and its trade-off in one sentence each:',
    '       YOLO_DECISION: <what you chose>',
    '       YOLO_TRADEOFF: <the trade-off vs. the alternatives>',
    '',
    "No exceptions. Decide, act. If you're wrong, you're wrong — that's recoverable. Stalling is not.",
  ]
    .filter(Boolean)
    .join('\n');
}

export const yoloDeferralModule: BehaviorModule = {
  name: 'yolo-deferral',
  gate: (state) => state.yoloActive,
  check(text) {
    return matchPatterns(text, DEFERRAL_PATTERNS);
  },
  nudge(matches) {
    return buildDeferralNudge(matches);
  },
};

// ── YOLO decision auto-capture ──────────────────────────────────────────────

const YOLO_DECISION_RE = /^[\s>*\-]*YOLO_DECISION:\s*(.+?)\s*$/gim;
const YOLO_TRADEOFF_RE = /^[\s>*\-]*YOLO_TRADEOFF:\s*(.+?)\s*$/gim;

/** A single captured decision plus its optional trade-off. */
export interface CapturedDecision {
  decision: string;
  tradeoff: string | null;
}

/**
 * Scan a response for `YOLO_DECISION:` / `YOLO_TRADEOFF:` markers and return the
 * parsed pairs (decisions matched positionally with trade-offs). Returns an
 * empty array when YOLO is inactive or no markers are present.
 *
 * This is the pure extractor. Persisting the decisions (to a file, a DB, an
 * issue tracker) is left to the entrypoint via `captureYoloDecisions`'s sink,
 * so the library imposes no storage backend.
 */
export function parseYoloDecisions(text: string, yoloActive: boolean): CapturedDecision[] {
  if (!yoloActive) return [];
  const decisions = [...text.matchAll(YOLO_DECISION_RE)].map((m) => m[1].trim());
  if (decisions.length === 0) return [];
  const tradeoffs = [...text.matchAll(YOLO_TRADEOFF_RE)].map((m) => m[1].trim());
  return decisions.map((decision, i) => ({
    decision,
    tradeoff: tradeoffs[i] ?? null,
  }));
}
