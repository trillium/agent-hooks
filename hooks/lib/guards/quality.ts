/**
 * guards/quality.ts — Always-on quality guards.
 *
 * These fire in every mode (they are not gated on YOLO). Each catches a
 * distinct "looks done but isn't" failure:
 *
 *   coachingGuardModule        — the response hands a verification step BACK to
 *                                the user ("once it deploys, check…"). The agent
 *                                has tools; it should own the poll itself.
 *
 *   preexistingScopeModule     — the response punts on an issue as "pre-existing"
 *                                / "out of scope" / "I'll leave that for now".
 *                                That is never an exit ramp: either handle it in
 *                                this session, or file a follow-up task NOW.
 *
 *   assertionGuardModule       — the response states a checkable fact with a
 *                                hedge ("almost certainly", "probably already
 *                                exists") instead of checking it.
 *
 *   timeWaitAssertionModule    — the response asserts the state of a background
 *                                async process (agent running, build in flight,
 *                                CI pending) without verifying, risking a silent
 *                                dead-end where no completion signal ever comes.
 */

import {
  matchPatterns,
  joinLabels,
  type BehaviorModule,
  type Match,
  type LabeledPattern,
} from '../enforcement';

// ── coaching-guard ──────────────────────────────────────────────────────────

const COACHING_PATTERNS: LabeledPattern[] = [
  {
    label: 'once-then-verify',
    rx: /\bonce\s+.{3,80}?(completes?|finishes?|redeploys?|is\s+(live|done|up|deployed|ready))\s*,?\s*(you\s+can\s+)?(check|verify|confirm|hit|run|test|open|visit|navigate)\b/i,
  },
  {
    label: 'after-deploy-verify',
    rx: /\bafter\s+(the\s+)?(deploy|build|ci|test\s+run|migration|restart|reload|redeploy)\s*,?\s*(you\s+can\s+)?(check|verify|confirm|run|hit|test|see\s+if|make\s+sure)\b/i,
  },
  {
    label: 'let-me-know-verify',
    rx: /\blet me know (if|when|whether)\b.{0,80}(work|correct|live|show|return|appear|load|fix|right|success)/i,
  },
  { label: 'you-can-verify', rx: /\byou can\s+(verify|check|confirm|test)\b/i },
  {
    label: 'you-may-need-to',
    rx: /\byou (may|might|will) need to\s+(hit|press|run|open|attach|click|type|enter|restart|reload|refresh|check|verify|confirm|install|start|stop|switch)\b/i,
  },
  {
    label: 'imperative-then-conditional',
    rx: /^(check|verify|confirm|hit|run|open|visit|navigate)\s+.{5,120}(after|once|when|to\s+confirm|to\s+verify)\b/im,
  },
  {
    label: 'if-shows-correctly',
    rx: /\bif\s+(it|the\s+\w+)\s+(shows?|returns?|works?|loads?|displays?|appears?)\s+(correctly|as\s+expected|properly|200)\b/i,
  },
  {
    label: 'check-x-for-y',
    rx: /\bcheck\s+(the\s+)?\w.{3,60}\s+for\s+(that\s+)?(sha|status|result|error|response|output|code|value)\b/i,
  },
  {
    label: 'imperative-then-you-should-see',
    rx: /\b(check|open|visit|hit|load|navigate|browse|head|go|pull up)\s+[^\n]{3,200}?\s+you\s+(should|will|'?ll|can|might|may)\s+(see|find|notice|spot|observe|get|view|encounter|hear|read)\b/i,
  },
];

function buildCoachingNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const example = matches[0]?.snippet ?? '';
  return [
    '🔴 COACHING GUARD — own this verification',
    `Coaching pattern detected: [${labels}]`,
    example ? `Snippet: "…${example}…"` : '',
    '',
    'You are about to hand a verification step to the user. That is not their job.',
    '',
    'Own it instead:',
    '  1. Identify the poll target (endpoint, SHA, file, test output, exit code).',
    '  2. Poll it yourself — a background loop, or a scheduled re-check matched to the ETA.',
    '  3. When the condition is met, verify and report the result. No action required from the user.',
    '',
    'Rewrite your response to end with what you will monitor and how. Then do it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const coachingGuardModule: BehaviorModule = {
  name: 'coaching-guard',
  gate: 'always',
  check(text) {
    return matchPatterns(text, COACHING_PATTERNS);
  },
  nudge(matches) {
    return buildCoachingNudge(matches);
  },
};

// ── preexisting-scope guard ─────────────────────────────────────────────────

const PREEXISTING_PATTERNS: LabeledPattern[] = [
  { label: 'pre-existing', rx: /\bpre-?existing (issue|bug|problem|error|failure|behavior|condition)\b/i },
  {
    label: 'unrelated-change',
    rx: /\bunrelated to (our|the|this|your) (change|fix|update|edit|migration|work|task|pr)\b/i,
  },
  { label: 'not-caused-by', rx: /\bnot caused by (our|the|this|your)\b/i },
  { label: 'separate-issue', rx: /\bthat'?s? (a )?separate (issue|problem|bug|concern|task)\b/i },
  { label: 'already-broken', rx: /\b(already (broken|failing)|was already (broken|failing|missing))\b/i },
  { label: 'out-of-scope', rx: /\b(out of scope|outside (the |our )?(scope|session))\b/i },
  { label: 'not-part-of-today', rx: /\bnot (part of|in) (this|our|today'?s) (scope|session|task|work)\b/i },
  {
    label: 'leave-alone-for-now',
    rx: /\b(I'?ll|we'?ll|let'?s|leaving|leave) (it |that |this |them )?(alone|untouched|as.?is)( for now| for later)\b/i,
  },
  {
    label: 'handle-separately-later',
    rx: /\b(address|fix|handle|tackle) (that|this|it|those|them) (separately|later|another time|in a follow.?up|down the line)\b/i,
  },
  { label: 'punt-it', rx: /\b(I'?ll|we'?ll|let'?s) (punt|skip|defer) (that|this|it|those|them)\b/i },
];

function buildPreexistingNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const example = matches[0]?.snippet ?? '';
  return [
    '🟠 SCOPE-OR-TASK — never silently punt',
    `Punt pattern detected: [${labels}]`,
    example ? `Snippet: "…${example}…"` : '',
    '',
    '"It was already broken" / "out of scope" / "I\'ll leave that alone for now" is NOT an exit ramp.',
    '',
    "  1. INSIDE this session's scope → handle it NOW.",
    '  2. OUTSIDE scope → file a follow-up task immediately, then move on.',
    '',
    'Silently noting "this is pre-existing" and moving on is not allowed. Decide which branch, then act.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const preexistingScopeModule: BehaviorModule = {
  name: 'preexisting-scope',
  gate: 'always',
  check(text) {
    return matchPatterns(text, PREEXISTING_PATTERNS);
  },
  nudge(matches) {
    return buildPreexistingNudge(matches);
  },
};

// ── assertion-guard ─────────────────────────────────────────────────────────

const ASSERTION_PATTERNS: LabeledPattern[] = [
  { label: 'almost-certainly', rx: /\balmost certainly\b/i },
  {
    label: 'probably-already',
    rx: /\b(probably|likely) already (has|have|exists?|is there|contains?|supports?|includes?)\b/i,
  },
  { label: 'they-must-have', rx: /\b(they|it) must (already )?have\b/i },
  { label: 'id-expect', rx: /\bI'?d expect (there to be|it to|this to)\b/i },
  { label: 'should-show-now', rx: /\b(should (show|display|appear|work|load|return|have)).{0,30}(now|entries|again)\b/i },
  { label: 'cant-yet', rx: /\bwe can'?t\s+\w.{0,40}\s+yet\b/i },
  { label: 'not-configured-yet', rx: /\bnot (yet )?configured\b/i },
  { label: 'need-x-before', rx: /\bwe need\s+.{3,60}\s+before we can\b/i },
  {
    label: 'only-returns',
    rx: /\b(api|endpoint|function|method|command|tool)\s+only (returns?|shows?|gives?|provides?|supports?|accepts?)\b/i,
  },
  { label: 'touches-no-new', rx: /\btouches? no new\b/i },
];

function buildAssertionNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const example = matches[0]?.snippet ?? '';
  return [
    '🔴 ASSERTION GUARD — verify before stating',
    `Unverified assertion pattern: [${labels}]`,
    example ? `Snippet: "…${example}…"` : '',
    '',
    'You stated something as fact without checking it.',
    '',
    '  1. VERIFY the claim NOW — read the file, run the code, grep the source, check the API.',
    '  2. If it was WRONG: correct it explicitly, citing file:line or command output.',
    '  3. If it was CORRECT: proceed, stating what you checked and where.',
    '',
    'Hedging language ("almost certainly", "probably") does not transfer verification',
    'responsibility. If it is checkable, check it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const assertionGuardModule: BehaviorModule = {
  name: 'assertion-guard',
  gate: 'always',
  check(text) {
    return matchPatterns(text, ASSERTION_PATTERNS);
  },
  nudge(matches) {
    return buildAssertionNudge(matches);
  },
};

// ── time-wait-assertion-guard ───────────────────────────────────────────────

const TIME_WAIT_PATTERNS: LabeledPattern[] = [
  {
    label: 'still-running',
    rx: /\b(agent|worker|subagent|build|deploy|ci|pipeline|job|task|process)\b.{0,40}\bstill (running|in.?progress|in.?flight|active|executing|working|building|deploying)\b/i,
  },
  {
    label: 'passive-wait',
    rx: /\b(I'?ll|will|am)\s+(wait|waiting)\s+(for\s+(the\s+)?(notification|signal|completion|result|agent|worker|subagent|build|ci)|until\s+(it|the))\b/i,
  },
  { label: 'hasnt-finished-yet', rx: /\b(hasn'?t|haven'?t)\s+finished\s+yet\b/i },
  {
    label: 'nothing-landed-yet',
    rx: /\b(no (commits?|changes?|output|results?)|nothing\s+(landed|committed|appeared|showed up))\s+(yet|so far)\b/i,
  },
  {
    label: 'probably-still',
    rx: /\b(probably|likely|may|might|could)\s+(still\s+(be\s+)?)?(running|in.?progress|active|working|building)\b/i,
  },
];

function buildTimeWaitNudge(matches: Match[]): string {
  const labels = joinLabels(matches);
  const example = matches[0]?.snippet ?? '';
  return [
    '🔴 TIME-WAIT ASSERTION — verify + schedule fallback',
    `Unverified async process state: [${labels}]`,
    example ? `Snippet: "…${example}…"` : '',
    '',
    'DEAD-END RISK: if the assertion is wrong and the process already finished',
    'without a notification, no future signal will arrive — you wait forever.',
    '',
    'REQUIRED — do both:',
    '  1. VERIFY NOW: git log / output line count / process list / CI status.',
    '  2. SCHEDULE A FALLBACK regardless: a timed re-check, in case the signal is lost.',
    '',
    'Silence from a completed process is indistinguishable from silence while running.',
    'The timer is the safety net. Always arm it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const timeWaitAssertionModule: BehaviorModule = {
  name: 'time-wait-assertion-guard',
  gate: 'always',
  check(text) {
    return matchPatterns(text, TIME_WAIT_PATTERNS);
  },
  nudge(matches) {
    return buildTimeWaitNudge(matches);
  },
};
