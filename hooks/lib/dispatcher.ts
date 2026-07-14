/**
 * dispatcher.ts — Shared Stop-hook dispatch engine.
 *
 * A behavioral-guard hook is: read the assistant's last message, walk an
 * ordered list of `BehaviorModule`s, and on the FIRST module that both (a) has
 * an open gate and (b) returns matches, emit a `{ decision: "block", reason }`
 * verdict so Claude Code re-prompts the agent with the corrective `reason`.
 *
 * Every guard file in hooks/ is just a thin entrypoint that builds its module
 * list and calls `runStopDispatch(modules)`. That is what makes each guard
 * independently usable: enable one, several, or all — the engine is identical.
 *
 * Safety properties:
 *   • Re-entry guard: if `stop_hook_active` is set, exit 0 without firing, so a
 *     block never triggers itself in an infinite loop.
 *   • Fault isolation: a throw inside any module's `check` is swallowed and the
 *     module is skipped. A buggy guard can never wedge the turn.
 *   • Always exit 0: the block is expressed in the JSON verdict on stdout, not
 *     the exit code, per the Claude Code Stop-hook contract.
 */

import {
  readHookInput,
  resolveLastAssistantMessage,
  type HookInput,
} from './hook-io';
import { isYoloActive } from './yolo-state';
import { logHookFiring } from './observability';
import { joinLabels, type BehaviorModule, type EnforcerState } from './enforcement';

export interface DispatchOptions {
  /** Namespace used in log lines, e.g. "yolo-mode-enforcer". */
  source: string;
  /**
   * Optional provider of scratch/plan text for modules that inspect it
   * (e.g. yolo-work-loop). Returns null when no scratch source is wired.
   */
  readScratch?: () => string | null;
  /**
   * Optional side effect run once BEFORE the module loop, given the resolved
   * message and state. Used for auto-capture that must fire even when a later
   * module blocks. Must never throw in a way that affects the verdict.
   */
  beforeDispatch?: (text: string, state: EnforcerState) => void;
}

/**
 * Run a Stop dispatch over `modules`. Reads stdin, resolves the last assistant
 * message, builds shared state, walks the modules, and prints a block verdict
 * for the first match. Always resolves; callers should `process.exit(0)` after.
 */
export async function runStopDispatch(
  modules: readonly BehaviorModule[],
  options: DispatchOptions,
): Promise<void> {
  const input = (await readHookInput()) as HookInput | null;
  if (!input) return;

  const state: EnforcerState = {
    yoloActive: isYoloActive(),
    stopHookActive: input.stop_hook_active ?? false,
    scratch: options.readScratch ? safeCall(options.readScratch, null) : null,
  };

  const lastResponse = resolveLastAssistantMessage(input);
  if (!lastResponse?.trim()) return;

  // Respect re-entry: a Stop caused by our own block must not fire again.
  if (state.stopHookActive) return;

  if (options.beforeDispatch) {
    try {
      options.beforeDispatch(lastResponse, state);
    } catch {
      /* pre-dispatch side effects never affect the verdict */
    }
  }

  for (const mod of modules) {
    const gateOpen = mod.gate === 'always' || mod.gate(state);
    if (!gateOpen) continue;

    let matches;
    try {
      matches = mod.check(lastResponse, state);
    } catch {
      // A buggy module can never wedge the turn.
      continue;
    }

    if (!matches || matches.length === 0) continue;

    const reason = mod.nudge(matches);
    console.log(JSON.stringify({ decision: 'block' as const, reason }));
    const labels = joinLabels(matches);
    console.error(`[${options.source}:${mod.name}] Blocked — ${labels}`);
    logHookFiring(options.source, `blocked (${mod.name}): ${labels}`, {
      session_id: input.session_id,
    });
    return;
  }
}

/** Call a thunk, returning `fallback` if it throws. */
function safeCall<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
