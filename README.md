# agent-hooks

**Behavioral enforcement hooks for Claude Code agents.**

A small, portable library of [Claude Code hooks](https://docs.claude.com/en/docs/claude-code/hooks) that catch the ways an AI agent quietly _stops short_ — promising work and not doing it, handing a decision back to you, coaching you through a verification it should run itself, stating a checkable fact without checking, or inventing a "2 hours of work" estimate out of thin air.

When a guard fires on the agent's final message, it blocks the turn from ending and injects a corrective prompt, so the agent re-tries and actually finishes the job. Nothing here is project-specific — copy the hooks into any Claude Code install, wire two lines into `settings.json`, and the guards are live.

- **Zero runtime dependencies.** TypeScript, runs on [Bun](https://bun.sh). Uses only what Claude Code already ships.
- **Independently usable.** Enable all guards with one hook, or pick exactly the ones you want.
- **Fail-safe.** A buggy or slow guard can never wedge your turn — every guard is time-bounded, fault-isolated, and exits clean.
- **Tested.** 28 unit + end-to-end tests; typechecks clean.

---

## The philosophy: enforce behavior the model drifts away from

Prompt instructions decay. You tell the agent "don't ask me, just decide" and it complies — for a while — then twenty exchanges later it's back to "want me to proceed?" Instructions live in context that gets compacted, buried, and out-prioritized. A **hook** does not: it is deterministic code the harness runs on every turn, outside the model's attention budget. It cannot be argued with or forgotten.

These guards encode a specific stance: **an agent's job is to finish, verify, and own the outcome — not to narrate a plan and hand the work back.** Each guard targets one concrete way agents violate that stance, detects it with pattern matching over the response text, and blocks the stop with a prompt that says exactly what to do instead.

---

## What each hook does

| Guard | Trigger | Catches |
|-------|---------|---------|
| **yolo-mode-enforcer** | Stop | While autonomous mode is on: the agent **defers a decision** back to you ("should I…", "want me to…", option menus, "say the word"), or **parks with queued work** still listed in your scratch/plan file. Blocks and pushes it to decide + execute. Also logs any `YOLO_DECISION:` / `YOLO_TRADEOFF:` it declares. |
| **continuation-guard** | Stop | The **promise-then-stop**: the response ends on "I'll now implement X" / "Next, I'll run Y" with no work after it. Blocks and requires executing the promised work. |
| **quality-guards** | Stop | Four always-on "looks done but isn't" checks bundled: <br>• **coaching** — hands a verification step back to you ("once it deploys, check…") <br>• **scope-or-task** — silently punts ("pre-existing", "out of scope", "leave that for now") <br>• **assertion** — states a checkable fact behind a hedge ("almost certainly returns JSON") <br>• **time-wait** — asserts an async process is "probably still running" without verifying, risking a silent dead-end |
| **effort-time-guard** | Stop | **Wall-clock effort estimates** ("takes 2 hours", "~30 min to implement", "1–2 days of work"). An LLM has no sense of clock time; these are false precision. Requires reframing in complexity / countables / blast-radius. |
| **redirect-detection** | UserPromptSubmit | You **correcting course** ("no, use bun not npm", "cancel that", "wrong tool"). Never blocks — injects a high-signal note so the agent registers the correction before acting, and logs it. |
| **orchestration-guard** | Stop | *(opt-in, off by default)* For **orchestrator/delegator setups**: the top-level agent implementing inline ("here's the implementation", "I'll edit X.ts", a large code block) instead of delegating. Blocks and redirects to delegate + synthesize. Vocabulary is fully configurable — no assumptions about your agent framework. |
| **all-guards** | Stop | The recommended all-in-one: runs every general Stop guard above in a tuned order (first match wins). Does **not** include `orchestration-guard` (a solo agent editing code is correct in most setups). |

Why they matter, in one line: **the failure mode of a capable agent is rarely a wrong answer — it's a stop one step before done.** These guards close that gap.

---

## Quick install

Requires [Bun](https://bun.sh) (Claude Code already uses it for TypeScript hooks).

```bash
# 1. Get the hooks onto your machine — clone anywhere, or copy the hooks/ dir.
git clone https://github.com/trillium/agent-hooks.git ~/code/agent-hooks

# 2. Copy the hook files into your Claude Code hooks directory.
#    User scope (all projects):
mkdir -p ~/.claude/hooks/agent-hooks
cp -R ~/code/agent-hooks/hooks/* ~/.claude/hooks/agent-hooks/

#    …or project scope (one repo):
mkdir -p .claude/hooks/agent-hooks
cp -R ~/code/agent-hooks/hooks/* .claude/hooks/agent-hooks/
```

The `hooks/lib/` directory must travel with the entrypoints — the guards import their shared engine from there. Keeping the whole `hooks/` tree together (as above) handles that.

## Enable in settings.json

Add a `Stop` hook for the guards and a `UserPromptSubmit` hook for redirect detection. Merge these into `~/.claude/settings.json` (user scope) or `<project>/.claude/settings.json` (project scope):

```json
{
  "hooks": {
    "Stop": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "bun ~/.claude/hooks/agent-hooks/all-guards.ts" }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "bun ~/.claude/hooks/agent-hooks/redirect-detection.ts" }
        ]
      }
    ]
  }
}
```

Restart Claude Code (or start a new session) so it re-reads settings. That's it — the guards are live.

**Want a subset?** Replace the single `all-guards.ts` command with any mix of `yolo-mode-enforcer.ts`, `continuation-guard.ts`, `quality-guards.ts`, and `effort-time-guard.ts` — each is an independent entrypoint. See [`examples/settings.json`](examples/settings.json).

## Turning on YOLO mode

The two YOLO guards only fire while autonomous mode is active. Switch it on either way:

- **State file:** copy [`examples/yolo.json`](examples/yolo.json) to `~/.claude/yolo.json` and set `"active": true`.
- **Env var:** `export AGENT_HOOKS_YOLO=1`.

When it's off, `yolo-mode-enforcer` is a clean no-op.

## Orchestration mode (opt-in)

If your **top-level agent is an orchestrator** that should delegate implementation to worker agents rather than write code itself, wire the orchestration guard as its own Stop hook (it is deliberately **not** in `all-guards`, because a solo agent editing code directly is correct in most setups):

```json
{ "type": "command", "command": "bun ~/.claude/hooks/agent-hooks/orchestration-guard.ts" }
```

Then enable and tune it — it stays disabled until you do:

```bash
export AGENT_HOOKS_ORCHESTRATION=1
# Optional: describe your delegation mechanism and allowed direct writes,
# so the nudge speaks your system's language (no framework is assumed):
export AGENT_HOOKS_ORCHESTRATION_DELEGATE="spawn a worker agent via <your command>, then synthesize its result"
export AGENT_HOOKS_ORCHESTRATION_ALLOWED="plans, design docs, and task-tracking entries"
```

It is additionally a no-op under YOLO mode (delegation enforcement is ceremony YOLO intentionally skips).

---

## Verify it works

```bash
# From the repo, block a promise-then-stop:
echo '{"hook_event_name":"Stop","last_assistant_message":"Reviewed it. I will now run the tests."}' \
  | bun hooks/continuation-guard.ts
# → {"decision":"block","reason":"🔴 CONTINUATION GUARD …"}

# Run the test suite:
bun test
```

---

## Configuration

All configuration is environment variables — no config file required. Every path resolver falls back sensibly (`$CLAUDE_PROJECT_DIR` → `$HOME/.claude`), so the defaults just work.

| Variable | Effect | Default |
|----------|--------|---------|
| `AGENT_HOOKS_YOLO` | `1`/`true`/`on` forces YOLO active; anything else forces it off | unset → read state file |
| `AGENT_HOOKS_YOLO_FILE` | Path to the `{ "active": bool }` state file | `…/.claude/yolo.json` |
| `AGENT_HOOKS_SCRATCH` | Path to the scratch/plan file the work loop reads | `Plans/scratch.md`, `.claude/scratch.md` |
| `AGENT_HOOKS_LOG` | Firing-log path; empty string disables logging | `…/.claude/agent-hooks-firings.jsonl` |
| `AGENT_HOOKS_DECISIONS_LOG` | Where captured YOLO decisions are appended | `…/.claude/yolo-decisions.jsonl` |
| `AGENT_HOOKS_CORRECTIONS_LOG` | Where redirect corrections are appended | `…/.claude/agent-hooks-corrections.jsonl` |
| `AGENT_HOOKS_SUMMARY_SENTINEL` | Extra regex marking a "complete" closing block (continuation-guard exclusion) | built-in defaults |
| `AGENT_HOOKS_ORCHESTRATION` | `1`/`true`/`on` enables the opt-in orchestration guard; off otherwise | disabled |
| `AGENT_HOOKS_ORCHESTRATION_DELEGATE` | Free-text describing how the orchestrator should delegate (shown in the nudge) | generic default |
| `AGENT_HOOKS_ORCHESTRATION_ALLOWED` | Free-text describing what the orchestrator may write directly | generic default |

---

## Deep dive

[`INTEGRATION.md`](INTEGRATION.md) has the full per-guard reference: how each detects its pattern, every trigger phrase, the exact block message, the false-positive exclusions, dispatch ordering, and how to add your own guard.

## License

MIT — see [LICENSE](LICENSE).
