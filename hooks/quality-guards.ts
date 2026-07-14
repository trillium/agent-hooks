#!/usr/bin/env bun
/**
 * quality-guards.ts — Stop hook (independently usable).
 *
 * Bundles the always-on "looks done but isn't" guards into one hook:
 *
 *   coaching-guard        — don't hand a verification step back to the user.
 *   preexisting-scope     — don't silently punt on "pre-existing"/"out of scope".
 *   assertion-guard       — don't state a checkable fact behind a hedge.
 *   time-wait-assertion   — don't assert async process state without verifying.
 *
 * Order matters: the first module that matches wins. Coaching (handing off
 * verification) is the most disruptive, then scope-or-task, then the general
 * assertion guard, then its async-process subclass.
 *
 * Enable just this hook if you want the quality guards without the YOLO or
 * continuation behaviors. Each module is also importable individually from
 * hooks/lib/guards/quality.ts.
 *
 * TRIGGER: Stop
 * EXIT: always 0; the block is expressed in the JSON verdict on stdout.
 */

import { runStopDispatch } from './lib/dispatcher';
import {
  coachingGuardModule,
  preexistingScopeModule,
  assertionGuardModule,
  timeWaitAssertionModule,
} from './lib/guards/quality';

await runStopDispatch(
  [coachingGuardModule, preexistingScopeModule, assertionGuardModule, timeWaitAssertionModule],
  { source: 'quality-guards' },
);

process.exit(0);
