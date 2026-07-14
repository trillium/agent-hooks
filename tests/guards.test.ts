/**
 * guards.test.ts — Unit coverage for each behavioral-guard module.
 *
 * Tests operate on the module `check`/`nudge` surface directly (no subprocess,
 * no stdin), so they are fast and deterministic. Each guard is asserted to fire
 * on a positive case and to stay silent on a benign case.
 */

import { describe, expect, it } from 'bun:test';
import { stripQuotedSpans, matchPatterns } from '../hooks/lib/enforcement';
import { continuationGuardModule } from '../hooks/lib/guards/continuation';
import {
  coachingGuardModule,
  preexistingScopeModule,
  assertionGuardModule,
  timeWaitAssertionModule,
} from '../hooks/lib/guards/quality';
import { effortTimeGuardModule } from '../hooks/lib/guards/effort-time';
import {
  yoloDeferralModule,
  yoloWorkLoopModule,
  parseYoloDecisions,
  extractOutstandingWork,
} from '../hooks/lib/guards/yolo';
import type { BehaviorModule, EnforcerState } from '../hooks/lib/enforcement';

const noYolo: EnforcerState = { yoloActive: false, stopHookActive: false, scratch: null };
const yolo: EnforcerState = { yoloActive: true, stopHookActive: false, scratch: null };

/** Evaluate a module's gate against state, narrowing the 'always' | fn union. */
function gateOpen(mod: BehaviorModule, state: EnforcerState): boolean {
  return mod.gate === 'always' || mod.gate(state);
}

describe('enforcement primitives', () => {
  it('stripQuotedSpans preserves length and neutralizes quoted content', () => {
    const input = 'say "want me to" now';
    const out = stripQuotedSpans(input);
    expect(out.length).toBe(input.length);
    expect(out).not.toContain('want me to');
  });

  it('matchPatterns ignores triggers inside quotes', () => {
    const patterns = [{ label: 'want-me-to', rx: /\bwant me to\b/i }];
    expect(matchPatterns('do you want me to run it', patterns)).toHaveLength(1);
    expect(matchPatterns('the phrase "want me to" is a deferral', patterns)).toHaveLength(0);
  });
});

describe('continuation-guard', () => {
  it("blocks a trailing 'I'll now …' commitment", () => {
    const m = continuationGuardModule.check("I checked the file. I'll now implement the fix.", noYolo);
    expect(m.length).toBeGreaterThan(0);
    expect(continuationGuardModule.nudge(m)).toContain('CONTINUATION GUARD');
  });

  it('passes when substantive content follows the commitment', () => {
    const text =
      "I'll now implement the fix by editing config.ts to add the retry wrapper, then " +
      'running the tests and confirming they pass before reporting the result back here.';
    expect(continuationGuardModule.check(text, noYolo)).toHaveLength(0);
  });

  it('passes when the response ends with a summary block', () => {
    expect(continuationGuardModule.check('I fixed it. Next, I will deploy.\n\n## Summary', noYolo)).toHaveLength(0);
  });

  it('yields to the scope guard on a scoping verb', () => {
    expect(continuationGuardModule.check("I'll leave that for now.", noYolo)).toHaveLength(0);
  });
});

describe('coaching-guard', () => {
  it('blocks handing verification back to the user', () => {
    const m = coachingGuardModule.check('Once the deploy completes, check the /health endpoint.', noYolo);
    expect(m.length).toBeGreaterThan(0);
  });
  it('passes plain reporting', () => {
    expect(coachingGuardModule.check('I verified /health returns 200.', noYolo)).toHaveLength(0);
  });
});

describe('preexisting-scope guard', () => {
  it('blocks a silent punt', () => {
    const m = preexistingScopeModule.check("That's a pre-existing bug, out of scope for this change.", noYolo);
    expect(m.length).toBeGreaterThan(0);
  });
  it('passes a normal statement', () => {
    expect(preexistingScopeModule.check('I fixed the failing test.', noYolo)).toHaveLength(0);
  });
});

describe('assertion-guard', () => {
  it('blocks an unverified hedge about a checkable fact', () => {
    const m = assertionGuardModule.check('The endpoint almost certainly returns JSON.', noYolo);
    expect(m.length).toBeGreaterThan(0);
  });
  it('passes a verified statement', () => {
    expect(assertionGuardModule.check('I ran it; the endpoint returns JSON (200).', noYolo)).toHaveLength(0);
  });
});

describe('time-wait-assertion-guard', () => {
  it('blocks an unverified async-process assertion', () => {
    const m = timeWaitAssertionModule.check('The agent is probably still running.', noYolo);
    expect(m.length).toBeGreaterThan(0);
  });
  it('passes a verified state', () => {
    expect(timeWaitAssertionModule.check('git log shows 3 commits landed.', noYolo)).toHaveLength(0);
  });
});

describe('effort-time-guard', () => {
  it('blocks a time-unit estimate', () => {
    const m = effortTimeGuardModule.check('This should take about 3 hours.', noYolo);
    expect(m.length).toBeGreaterThan(0);
  });
  it('passes a complexity descriptor', () => {
    expect(effortTimeGuardModule.check('This is a medium-complexity change touching 4 files.', noYolo)).toHaveLength(0);
  });
});

describe('yolo-deferral', () => {
  it('blocks a deferral only when YOLO is active', () => {
    expect(gateOpen(yoloDeferralModule, noYolo)).toBe(false);
    expect(gateOpen(yoloDeferralModule, yolo)).toBe(true);
    expect(yoloDeferralModule.check('Want me to proceed?', yolo).length).toBeGreaterThan(0);
  });
});

describe('yolo-work-loop', () => {
  const scratch = [
    '## Active Background Agents',
    '- forge on retry-fix',
    '## Open PRs',
    '- None',
    '## Pending',
    '- wire the config flag',
  ].join('\n');

  it('extracts outstanding items across sections, skipping None', () => {
    const items = extractOutstandingWork(scratch);
    expect(items.some((i) => i.includes('forge on retry-fix'))).toBe(true);
    expect(items.some((i) => i.includes('wire the config flag'))).toBe(true);
    expect(items.some((i) => i.includes('None'))).toBe(false);
  });

  it('fires when scratch has outstanding work and YOLO is active', () => {
    const state: EnforcerState = { ...yolo, scratch };
    expect(yoloWorkLoopModule.check('', state).length).toBeGreaterThan(0);
  });

  it('does not fire without scratch', () => {
    expect(yoloWorkLoopModule.check('', yolo)).toHaveLength(0);
  });
});

describe('YOLO decision capture', () => {
  it('parses decision + tradeoff markers only when YOLO active', () => {
    const text = 'YOLO_DECISION: chose squash merge\nYOLO_TRADEOFF: loses individual commit history';
    expect(parseYoloDecisions(text, false)).toHaveLength(0);
    const parsed = parseYoloDecisions(text, true);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.decision).toContain('squash merge');
    expect(parsed[0]!.tradeoff).toContain('commit history');
  });
});
