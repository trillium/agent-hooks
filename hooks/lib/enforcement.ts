/**
 * enforcement.ts — Shared primitives for behavioral-guard hooks.
 *
 * Every guard in this library is a `BehaviorModule`: a named unit with a gate
 * (when it may fire), a `check` (what pattern it detects), and a `nudge` (the
 * corrective text injected back to the agent when it fires). A dispatcher
 * (see dispatcher.ts) walks a list of modules and blocks on the first match.
 *
 * The matching helpers here neutralize quoted spans before testing patterns,
 * so an agent quoting a trigger phrase as an EXAMPLE (in "…" or `…`) does not
 * trip the guard — only the agent actually USING the phrase does.
 */

/** One detected trigger: a stable label plus the surrounding text snippet. */
export interface Match {
  /** Stable identifier for the specific pattern that fired. */
  label: string;
  /** A short excerpt of the offending text, for the nudge. */
  snippet: string;
}

/** State computed once per dispatch and shared across every module. */
export interface EnforcerState {
  /** Whether YOLO / autonomous mode is active (see dispatcher config). */
  yoloActive: boolean;
  /** True when this Stop was itself triggered by a hook block (re-entry). */
  stopHookActive: boolean;
  /** Optional free-form scratch/plan text, when a scratch source is wired. */
  scratch: string | null;
}

/**
 * A behavioral guard. `gate` is either the literal `'always'` or a predicate
 * over the shared state. `check` returns the matches it found (empty = no
 * violation). `nudge` renders the corrective message from those matches.
 */
export interface BehaviorModule {
  name: string;
  gate: 'always' | ((state: EnforcerState) => boolean);
  check(text: string, state: EnforcerState): Match[];
  nudge(matches: Match[]): string;
}

/** A labeled regular expression, the unit `matchPatterns` consumes. */
export interface LabeledPattern {
  label: string;
  rx: RegExp;
}

/**
 * Replace the contents of "…" and `…` spans with equal-length runs of spaces.
 * This neutralizes patterns nested inside quoted examples while preserving
 * every character position, so match indices computed against the stripped
 * text still line up with the original for snippet extraction.
 *
 * Spans are length-capped (1–300 chars) so a stray unmatched quote cannot
 * swallow the rest of a long response.
 */
export function stripQuotedSpans(text: string): string {
  return text
    .replace(/"[^"]{1,300}"/g, (m) => ' '.repeat(m.length))
    .replace(/`[^`]{1,300}`/g, (m) => ' '.repeat(m.length));
}

/**
 * Run every labeled pattern against `text` (after quote-stripping) and return a
 * Match for each pattern that fires. The snippet is pulled from the ORIGINAL
 * text using the match index — valid because `stripQuotedSpans` preserves
 * positions — with ~30 chars of context on each side, whitespace-collapsed.
 */
export function matchPatterns(text: string, patterns: LabeledPattern[]): Match[] {
  const stripped = stripQuotedSpans(text);
  return patterns.flatMap(({ label, rx }) => {
    const m = stripped.match(rx);
    if (!m) return [];
    const idx = m.index ?? 0;
    const snippet = text
      .slice(Math.max(0, idx - 30), Math.min(text.length, idx + m[0].length + 30))
      .replace(/\s+/g, ' ')
      .trim();
    return [{ label, snippet }];
  });
}

/** De-duplicated, comma-joined list of the labels in a match set. */
export function joinLabels(matches: Match[]): string {
  return [...new Set(matches.map((m) => m.label))].join(', ');
}
