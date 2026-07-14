/**
 * guards/continuation.ts — Continuation guard.
 *
 * Fires when the TAIL of the response contains a first-person future-tense
 * commitment ("I'll now implement X", "Next, I'll run Y") with little or no
 * content after it. That is the classic "promise-then-stop": the agent
 * announces the next action and then ends the turn without doing it. The guard
 * blocks the Stop and pushes the agent to execute the promised work now.
 *
 * Detection thresholds:
 *   TAIL_WINDOW           — how many trailing chars to inspect (350). Wide
 *                           enough for multi-sentence closings, narrow enough to
 *                           ignore a mid-response "I'll explain…" that is
 *                           immediately followed by the explanation.
 *   AFTER_MATCH_THRESHOLD — if ≥ this many chars follow the matched phrase, the
 *                           commitment has content behind it and is NOT a
 *                           trailing promise (80 chars).
 *
 * Exclusions:
 *   • Scoping verbs (leave/skip/defer/ignore/set aside/table/park): "I'll leave
 *     that for now" is a scoping decision — the preexisting-scope guard owns it.
 *   • Summary-block sentinel: a response ending with a structured SUMMARY /
 *     STORY block legitimately names what is next and is complete. `$AGENT_HOOKS_
 *     SUMMARY_SENTINEL` (a regex source) can extend the default sentinel for
 *     your own closing format.
 */

import { stripQuotedSpans, joinLabels, type BehaviorModule, type Match } from '../enforcement';

const TAIL_WINDOW = 350;
const AFTER_MATCH_THRESHOLD = 80;

const CONTINUATION_PATTERNS: Array<{ label: string; rx: RegExp }> = [
  { label: 'ill-now', rx: /\bI'?ll\s+now\b/i },
  { label: 'now-next-ill', rx: /\b(now|next)[,]?\s+I'?ll\b/i },
  {
    label: 'ill-action',
    rx: /\bI'?ll\s+(implement|build|create|write|add|update|fix|run|check|investigate|look\s+into|proceed|start|begin|continue|handle|address|test|verify|deploy|push|commit|execute|analyze|examine|trace|search|find|edit|refactor|configure|wire|register|parse|extract|fetch|call|invoke|enable|remove|delete|init(?:ialize)?|bootstrap|scaffold|generate|document|migrate)\b/i,
  },
  {
    label: 'i-will-action',
    rx: /\bI will\s+(implement|build|create|write|add|update|fix|run|check|investigate|proceed|start|begin|continue|handle|address|test|verify|deploy|push|commit|execute|analyze|examine|search|find|edit|refactor|configure|wire|parse|fetch|call|invoke|enable|remove|delete|initialize|bootstrap|scaffold|generate|document|migrate)\b/i,
  },
  {
    label: 'im-going-to',
    rx: /\bI'?m\s+going\s+to\s+(implement|build|create|write|add|update|fix|run|check|investigate|proceed|start|begin|continue|handle|address|test|verify|deploy|push|commit|execute|analyze|examine|search|find|edit|refactor|configure|wire|parse|fetch|call|invoke|enable|remove|delete|initialize|bootstrap|scaffold|generate|document|migrate)\b/i,
  },
  { label: 'next-step', rx: /\b(?:in\s+the\s+next\s+step|next\s+step\s*:)/i },
];

const SCOPING_EXCLUSION = /\b(leave|skip|defer|ignore|set\s+aside|table|park)\b/i;

/**
 * A response ending with a structured summary block is complete. The default
 * sentinel matches a couple of common closing markers; extend it for your own
 * format via $AGENT_HOOKS_SUMMARY_SENTINEL (a regex source string).
 */
function summarySentinel(): RegExp {
  const base = /(?:🖊️\s*STORY:|━━━\s*📃\s*SUMMARY|##\s*Summary\s*$)/;
  const extra = process.env.AGENT_HOOKS_SUMMARY_SENTINEL;
  if (extra && extra.trim() !== '') {
    try {
      return new RegExp(`${base.source}|${extra}`, 'm');
    } catch {
      return base;
    }
  }
  return base;
}

function buildContinuationNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const snippet = matches[0]?.snippet ?? '';
  return [
    '🔴 CONTINUATION GUARD — you promised work and stopped',
    `Pattern: [${labels}]`,
    snippet ? `Snippet: "…${snippet}…"` : '',
    '',
    'You wrote a commitment to do something and then stopped without doing it.',
    'That is a continuation violation.',
    '',
    'Execute the promised work now:',
    '  1. Re-read the commitment in the snippet above.',
    '  2. Do the work in this response — tool calls, edits, implementation.',
    '  3. Do not re-state the plan. Do the thing.',
    '',
    'If the work genuinely cannot be done right now (external dependency, needs',
    'user input), say why in one sentence and file a follow-up task.',
    'Never just stop after a commitment without either doing it or deferring it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const continuationGuardModule: BehaviorModule = {
  name: 'continuation-guard',
  gate: 'always',
  check(text: string): Match[] {
    if (!text?.trim()) return [];

    // A response ending in a structured summary block is complete by design.
    if (summarySentinel().test(text)) return [];

    const tail = text.length > TAIL_WINDOW ? text.slice(-TAIL_WINDOW) : text;
    const strippedTail = stripQuotedSpans(tail);

    for (const { label, rx } of CONTINUATION_PATTERNS) {
      const m = strippedTail.match(rx);
      if (!m || m.index === undefined) continue;

      // Substantive content after the match ⇒ mid-content, not a trailing promise.
      const afterMatch = strippedTail.length - (m.index + m[0].length);
      if (afterMatch >= AFTER_MATCH_THRESHOLD) continue;

      // Scoping verb in the immediate context ⇒ the scope guard owns it.
      const context = strippedTail.slice(m.index, m.index + m[0].length + 30);
      if (SCOPING_EXCLUSION.test(context)) continue;

      const snippetStart = Math.max(0, m.index - 20);
      const snippetEnd = Math.min(tail.length, m.index + m[0].length + 40);
      const snippet = tail.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ').trim();

      return [{ label, snippet }];
    }
    return [];
  },
  nudge(matches: Match[]): string {
    return buildContinuationNudge(matches);
  },
};
