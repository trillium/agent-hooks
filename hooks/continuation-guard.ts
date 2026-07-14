#!/usr/bin/env bun
/**
 * continuation-guard.ts — Stop hook (independently usable).
 *
 * Blocks the "promise-then-stop": the agent ends its turn with a first-person
 * future-tense commitment ("I'll now implement X", "Next, I'll run Y") and no
 * work after it. The block pushes the agent to execute the promised work in the
 * next turn instead of parking on the announcement.
 *
 * See hooks/lib/guards/continuation.ts for the detection thresholds and the
 * scoping / summary-block exclusions.
 *
 * TRIGGER: Stop
 * EXIT: always 0; the block is expressed in the JSON verdict on stdout.
 */

import { runStopDispatch } from './lib/dispatcher';
import { continuationGuardModule } from './lib/guards/continuation';

await runStopDispatch([continuationGuardModule], {
  source: 'continuation-guard',
});

process.exit(0);
