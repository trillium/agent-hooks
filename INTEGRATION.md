# Integration guide

This is the deep reference for `agent-hooks`: how the dispatch engine works, per-guard detection and configuration, false-positive exclusions, ordering, and how to extend the library. For install and quick-start see [README.md](README.md).

---

## How a hook runs

Claude Code fires a hook by launching its command with a JSON payload on **stdin**. For a `Stop` hook the payload carries the assistant's final message; for a `UserPromptSubmit` hook it carries the submitted prompt. A hook communicates back two ways:

- **Exit code + stdout JSON** — a `Stop` hook that prints `{"decision":"block","reason":"…"}` tells Claude Code *not* to end the turn and to re-prompt the agent with `reason`. That is the mechanism every guard here uses.
- **Plain stdout** — a `UserPromptSubmit` hook's stdout is injected into the agent's next turn as context. `redirect-detection` uses this; it never blocks.

Every guard **always exits 0**. The block is expressed in the JSON verdict, never the exit code — a non-zero exit would be treated as a hook error, not a block.

### The shared dispatch engine

Each Stop guard entrypoint is a thin file that builds a list of guard *modules* and calls `runStopDispatch(modules, options)` (`hooks/lib/dispatcher.ts`). The engine:

1. Reads and parses stdin (`readHookInput`, 500 ms hard timeout).
2. Resolves the last assistant message — preferring the inline `last_assistant_message` field, falling back to parsing the on-disk JSONL transcript (`resolveLastAssistantMessage` in `hooks/lib/hook-io.ts`). No PAI or vendor-specific transcript format is assumed.
3. Builds `EnforcerState` once: `{ yoloActive, stopHookActive, scratch }`.
4. **Re-entry guard** — if `stop_hook_active` is set (this Stop was itself caused by a hook block), exits without firing. This prevents an infinite block loop.
5. Runs an optional `beforeDispatch` side effect (used for YOLO decision capture) that fires even if a later module blocks.
6. Walks the modules in order. For the **first** module whose gate is open and whose `check()` returns matches, it prints the block verdict and stops. Later modules do not run.

**Fault isolation:** a throw inside any module's `check()` is caught and the module is skipped. One buggy guard can never wedge your turn.

### A guard module

Every guard is a `BehaviorModule` (`hooks/lib/enforcement.ts`):

```ts
interface BehaviorModule {
  name: string;
  gate: 'always' | ((state: EnforcerState) => boolean);
  check(text: string, state: EnforcerState): Match[];   // [] = no violation
  nudge(matches: Match[]): string;                       // the corrective prompt
}
```

This shape is what makes guards independently composable: the four entrypoints (`yolo-mode-enforcer`, `continuation-guard`, `quality-guards`, `effort-time-guard`) and the `all-guards` aggregate are all just different module lists over the same engine.

### Quote-aware matching

Guards must fire when the agent *uses* a trigger phrase, not when it *quotes* one as an example. `matchPatterns` (`hooks/lib/enforcement.ts`) first runs `stripQuotedSpans`, which replaces the contents of `"…"` and `` `…` `` spans with equal-length whitespace — neutralizing the phrase while preserving character positions so the reported snippet still lines up with the original text. So:

- "do you **want me to** run it" → fires
- "the phrase `want me to` is a deferral" → does **not** fire

Wrap any example trigger phrase in backticks or quotes and the guards leave it alone.

---

## Per-guard reference

### continuation-guard

`hooks/lib/guards/continuation.ts` · gate: **always**

**Detects:** a first-person future-tense commitment in the *tail* of the response ("I'll now implement X", "Next, I'll run Y", "I'm going to deploy Z", "Next step:") with little or no content after it — the promise-then-stop.

**Mechanics:**
- Inspects only the last `TAIL_WINDOW` (350) characters, so a mid-response "I'll explain…" immediately followed by the explanation does not fire.
- If ≥ `AFTER_MATCH_THRESHOLD` (80) chars of content follow the matched phrase, the commitment has substance behind it and is skipped.

**Exclusions (won't fire):**
- **Scoping verbs** in the immediate context (leave / skip / defer / ignore / set aside / table / park). "I'll leave that for now" is a scope decision — the scope-or-task guard owns it.
- **Summary-block sentinel** — a response ending in a structured closing block (`## Summary`, or a couple of built-in markers) is complete by design. Extend the sentinel for your own format with `AGENT_HOOKS_SUMMARY_SENTINEL` (a regex source string).

**In action:**
```
in:  "Reviewed the diff. I'll now run the tests."
out: 🔴 CONTINUATION GUARD — you promised work and stopped
     Pattern: [ill-now]  … Do the work in this response — tool calls, edits, implementation.
```

---

### yolo-mode-enforcer

`hooks/lib/guards/yolo.ts` · gate: **YOLO active** · entrypoint `hooks/yolo-mode-enforcer.ts`

Two modules, both gated on autonomous mode (see *YOLO detection* below).

**yolo-work-loop** — if the scratch/plan file still lists outstanding work, block and push the agent to execute the next item.
- Reads the first existing scratch file (`hooks/lib/scratch.ts`): `$AGENT_HOOKS_SCRATCH`, then `$CLAUDE_PROJECT_DIR/Plans/scratch.md`, `.claude/scratch.md`, `$HOME/.claude/scratch.md`.
- Parses three conventional sections — `## Active Background Agents`, `## Open PRs`, `## Pending` — keeping `-` bullets that aren't "None".
- Fires only when at least one outstanding item exists. No scratch file ⇒ silent.

**yolo-deferral** — block when the response hands a decision back to you. Trigger families: "your call / your choice / up to you / let me know", "should I proceed", "want me to", "do you want", "would you like", "which … do you prefer", option/menu constructs ("here are the options", "option A … option B"), "I can either", "pick one", "tell me which", "ready to proceed", "you'll need to …", and soft signal-and-wait phrasing ("say the word", "give the word", "at your signal", "whenever you're ready").

**Decision capture side effect** — before dispatch, the entrypoint scans for `YOLO_DECISION:` and `YOLO_TRADEOFF:` markers (matched positionally) and appends each to a decisions log (`AGENT_HOOKS_DECISIONS_LOG`, default `…/.claude/yolo-decisions.jsonl`). This fires even when a guard blocks, so the audit trail is never lost. Storage is deliberately a flat JSONL file — swap the sink in the entrypoint if you want a different backend.

**When YOLO is off, this whole hook is a no-op.**

---

### quality-guards

`hooks/lib/guards/quality.ts` · gate: **always** · entrypoint `hooks/quality-guards.ts`

Four always-on modules, evaluated in this order (first match wins):

**coaching-guard** — the response hands a verification step to you instead of running it. Triggers: "once X completes/redeploys, check/verify…", "after the deploy, confirm…", "let me know if it works", "you can verify…", "you may/might/will need to (hit/press/run/open…)", a bare imperative followed by a conditional ("Check X … once/after…"), "if it shows correctly", "check X for the SHA/status/result", and "check/open/visit … you should/will see …". The agent has tools; it should own the poll.

**preexisting-scope** — a silent punt. Triggers: "pre-existing bug/issue", "unrelated to our change", "not caused by this", "that's a separate issue", "already broken/failing", "out of scope", "not part of today's work", "I'll leave that alone for now / for later", "handle that separately/later/in a follow-up", "I'll punt/skip/defer that". The corrective is binary: handle it in this session, or file a follow-up task now.

**assertion-guard** — a checkable fact stated behind a hedge. Triggers: "almost certainly", "probably/likely already has/exists", "they/it must have", "I'd expect there to be", "should show … now", "we can't X yet", "not configured (yet)", "we need X before we can", "the API only returns/supports…", "touches no new…". Verify, then state.

**time-wait-assertion** — an unverified claim about an async process, which risks a *silent dead-end* (if it already finished with no signal, you wait forever). Triggers: "agent/build/CI still running", "I'll wait for the notification", "hasn't finished yet", "no commits/output yet", "probably still running". The corrective requires both verifying now *and* arming a timed fallback.

---

### effort-time-guard

`hooks/lib/guards/effort-time.ts` · gate: **always** · entrypoint `hooks/effort-time-guard.ts`

**Detects:** wall-clock effort estimates — "takes 2 hours", "should take 1–2 hours", "will take a day", "30 min of work", "scope: 30-60min", "ETA 2 days", "a few hours of work", "a day of work". Both digit ("3 hours") and digit-less ("a day") forms.

**Why:** an LLM has no concept of clock time. These numbers feel grounded but are hallucinations, and they leak false precision into estimates a reader then trusts. The corrective requires reframing in **complexity** (trivial/small/medium/large), **countables** (N files, N decisions, ~N LOC), or **blast radius** (reversible/irreversible).

**Doesn't fire on:** time numbers inside quotes/backticks (so echo a user's number back in backticks), or technical durations phrased as limits (a "5-minute TTL" is not matched by the estimate patterns).

---

### redirect-detection

`hooks/redirect-detection.ts` · **UserPromptSubmit** · never blocks

**Detects** you correcting course in your *prompt*: a tool/skill swap ("use X not Y", "wrong tool", "not that one"), a cancel ("cancel that", "stop that", "nevermind"), or an approach change ("no, use…", "wait, actually…", "hold on,…"). Patterns are ordered most-specific → least; first match wins, tagged `high` or `medium` confidence.

**Effect:** writes a `[REDIRECT SIGNAL | … | type]` line to stdout — injected into the agent's next turn so it re-reads the corrected instruction carefully — and appends a structured record to the corrections log (`AGENT_HOOKS_CORRECTIONS_LOG`). It is a *signal*, not a block; the prompt always proceeds.

---

### orchestration-guard *(opt-in)*

`hooks/lib/guards/orchestration.ts` · entrypoint `hooks/orchestration-guard.ts` · gate: **enabled AND not YOLO**

For setups where the top-level agent is an **orchestrator** that should delegate implementation, not do it inline. **Not part of `all-guards`** — wire it separately, and only if you run an orchestrator/delegator pattern.

**Detects:** the orchestrator producing implementation output directly:
- `impl-code-block` — a fenced code block in a typed language (ts/tsx/js/go/python/rust/ruby/java/cpp/c/swift/kotlin/bash) with a 200+ char body.
- `direct-edit-impl-file` — announcing an edit to a source file ("I'll edit config.ts", "let me update handler.go").
- `here-is-impl` — "here's the implementation / code / fix / updated file".
- `inline-implement` — "let me implement…", "I'll implement…", "I'll code this up".

**Gate (two conditions, both required):**
- `AGENT_HOOKS_ORCHESTRATION` set to `1`/`true`/`on`. Absent or off ⇒ the guard never fires. It is disabled by default.
- YOLO mode inactive. YOLO means "stop adding ceremony, ship it", and delegation enforcement is ceremony by design, so the guard steps aside under YOLO.

**Sanitized & configurable:** the nudge makes **no assumptions about your agent framework** — it names no specific agents, commands, or stores. It tells the orchestrator to "delegate, don't implement" and its valid output modes (delegate · synthesize · route), filling two slots from env so the message speaks your system's language:
- `AGENT_HOOKS_ORCHESTRATION_DELEGATE` — how to delegate in your setup (a spawn command, a sub-agent call). Generic default if unset.
- `AGENT_HOOKS_ORCHESTRATION_ALLOWED` — what the orchestrator may write directly (plans, docs, tracking entries). Generic default if unset.

**In action (default nudge):**
```
in:  "I'll edit config.ts to add the retry wrapper."
out: 🔴 ORCHESTRATION MODE — delegate, don't implement
     Implementation pattern detected: [direct-edit-impl-file]
     As orchestrator, your only valid output modes are: delegate · synthesize · route.
     …
```

---

## Dispatch order in `all-guards`

`all-guards.ts` runs every Stop guard in one dispatch. Order matters because the first match wins:

1. `yolo-work-loop` — "keep going" beats everything when work is queued.
2. `yolo-deferral` — decide vs. defer.
3. `continuation-guard` — a mid-commitment stop is higher leverage than a handed-off verification.
4. `coaching-guard` — handing off verification is more disruptive than an unverified claim or a scope punt.
5. `preexisting-scope` — scope-or-task beats a generic "verify it" when both could fire on "this is a pre-existing bug".
6. `assertion-guard` — the general unverified-claim guard.
7. `time-wait-assertion` — a specific, higher-stakes subclass of assertion (silent dead-end); runs after the general guard to catch what it misses.
8. `effort-time-guard` — the least disruptive nudge, so higher-leverage redirects win on a shared snippet.

`orchestration-guard` is deliberately **absent** from this list — it is opt-in and setup-specific. Wire it as its own Stop hook when you want it.

To change priorities, reorder the module list in `all-guards.ts`, or run a subset via the individual entrypoints in whatever order you register them in `settings.json` (Claude Code runs multiple Stop hooks; the first to return a block wins).

---

## Writing your own guard

1. Add a module to a file under `hooks/lib/guards/` (or a new file there):

```ts
import { matchPatterns, joinLabels, type BehaviorModule } from '../enforcement';

const MY_PATTERNS = [{ label: 'my-trigger', rx: /\bnever mind the tests\b/i }];

export const myGuardModule: BehaviorModule = {
  name: 'my-guard',
  gate: 'always',                      // or (state) => state.yoloActive
  check(text) { return matchPatterns(text, MY_PATTERNS); },
  nudge(matches) {
    return `🔴 MY GUARD — [${joinLabels(matches)}]\nRun the tests before claiming done.`;
  },
};
```

2. Register it in an entrypoint's module list (a new file, or add it to `all-guards.ts`):

```ts
import { runStopDispatch } from './lib/dispatcher';
import { myGuardModule } from './lib/guards/my-guard';
await runStopDispatch([myGuardModule], { source: 'my-guard' });
process.exit(0);
```

3. Add a test in `tests/guards.test.ts` asserting a positive and a benign case, then `bun test`.

Guidelines that keep guards safe: match on **stripped** text via `matchPatterns` (so quoted examples are ignored), keep `check` pure and cheap (no network, no unbounded I/O), and make the `nudge` say *exactly what to do next*, not just what's wrong.

---

## Testing

```bash
bun test            # 28 unit + e2e tests
bun run typecheck   # tsc --noEmit
```

`tests/guards.test.ts` exercises each module's `check`/`nudge` directly (fast, deterministic). `tests/dispatch.e2e.test.ts` runs the actual entrypoints as subprocesses with crafted stdin payloads, covering the block verdict, the re-entry guard, the no-op-when-YOLO-off path, redirect context injection, and the JSONL transcript-fallback path.
