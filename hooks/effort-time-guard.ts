#!/usr/bin/env bun
/**
 * effort-time-guard.ts — Stop hook (independently usable).
 *
 * Blocks time-unit effort estimates ("takes 2 hours", "~30 min to implement",
 * "1-2 days of work"). An LLM has no wall-clock sense; these numbers are
 * false precision. The block requires reframing in complexity, countables, or
 * blast radius. See hooks/lib/guards/effort-time.ts.
 *
 * TRIGGER: Stop
 * EXIT: always 0; the block is expressed in the JSON verdict on stdout.
 */

import { runStopDispatch } from './lib/dispatcher';
import { effortTimeGuardModule } from './lib/guards/effort-time';

await runStopDispatch([effortTimeGuardModule], {
  source: 'effort-time-guard',
});

process.exit(0);
