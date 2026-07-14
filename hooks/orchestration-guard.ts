#!/usr/bin/env bun
/**
 * orchestration-guard.ts — Stop hook (opt-in; NOT in all-guards).
 *
 * For orchestrator/delegator setups only: blocks the top-level agent from
 * implementing inline (large code blocks, announced source-file edits, "here's
 * the implementation", "let me implement…") and redirects it to delegate the
 * work and synthesize the result.
 *
 * DISABLED by default. It fires only when AGENT_HOOKS_ORCHESTRATION is set to
 * 1/true/on, and is additionally gated off under YOLO mode. Tune its
 * delegate/allowed vocabulary with AGENT_HOOKS_ORCHESTRATION_DELEGATE and
 * AGENT_HOOKS_ORCHESTRATION_ALLOWED — see hooks/lib/guards/orchestration.ts.
 *
 * Wire this separately from all-guards; a solo agent editing code directly is
 * correct in most setups, so it is not part of the default bundle.
 *
 * TRIGGER: Stop
 * EXIT: always 0; the block is expressed in the JSON verdict on stdout.
 */

import { runStopDispatch } from './lib/dispatcher';
import { orchestrationGuardModule } from './lib/guards/orchestration';

await runStopDispatch([orchestrationGuardModule], {
  source: 'orchestration-guard',
});

process.exit(0);
