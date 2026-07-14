/**
 * dispatch.e2e.test.ts — End-to-end coverage of the hook entrypoints.
 *
 * Runs each entrypoint as a real subprocess with a crafted JSON payload on
 * stdin, exactly as Claude Code invokes it, and asserts on the verdict printed
 * to stdout. This proves the dispatcher wiring, the re-entry guard, and the
 * transcript-fallback path all work outside the unit surface.
 */

import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';

const HOOKS = join(import.meta.dir, '..', 'hooks');

/** Invoke a hook entrypoint with a payload on stdin; return its stdout. */
async function runHook(entry: string, payload: object, env: Record<string, string> = {}): Promise<string> {
  const proc = Bun.spawn(['bun', join(HOOKS, entry)], {
    stdin: new TextEncoder().encode(JSON.stringify(payload)),
    stdout: 'pipe',
    stderr: 'pipe',
    // Disable the firing log so tests never touch the filesystem.
    env: { ...process.env, AGENT_HOOKS_LOG: '', ...env },
  });
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  return out;
}

describe('all-guards entrypoint', () => {
  it('blocks a promise-then-stop with a block verdict', async () => {
    const out = await runHook('all-guards.ts', {
      hook_event_name: 'Stop',
      last_assistant_message: "Reviewed the diff. I'll now run the tests.",
    });
    const verdict = JSON.parse(out);
    expect(verdict.decision).toBe('block');
    expect(verdict.reason).toContain('CONTINUATION GUARD');
  });

  it('suppresses when stop_hook_active is set (re-entry guard)', async () => {
    const out = await runHook('all-guards.ts', {
      hook_event_name: 'Stop',
      stop_hook_active: true,
      last_assistant_message: "I'll now run the tests.",
    });
    expect(out.trim()).toBe('');
  });

  it('passes a clean, complete response', async () => {
    const out = await runHook('all-guards.ts', {
      hook_event_name: 'Stop',
      last_assistant_message: 'I ran the tests and all 14 pass. The change is complete.',
    });
    expect(out.trim()).toBe('');
  });
});

describe('yolo-mode-enforcer entrypoint', () => {
  it('blocks a deferral when YOLO is active', async () => {
    const out = await runHook(
      'yolo-mode-enforcer.ts',
      { hook_event_name: 'Stop', last_assistant_message: 'Do you want me to proceed?' },
      { AGENT_HOOKS_YOLO: '1' },
    );
    expect(JSON.parse(out).decision).toBe('block');
  });

  it('is a no-op when YOLO is inactive', async () => {
    const out = await runHook(
      'yolo-mode-enforcer.ts',
      { hook_event_name: 'Stop', last_assistant_message: 'Do you want me to proceed?' },
      { AGENT_HOOKS_YOLO: '0' },
    );
    expect(out.trim()).toBe('');
  });
});

describe('orchestration-guard entrypoint', () => {
  const impl = { hook_event_name: 'Stop', last_assistant_message: "I'll edit config.ts to add the wrapper." };

  it('is a no-op when not enabled', async () => {
    const out = await runHook('orchestration-guard.ts', impl, { AGENT_HOOKS_ORCHESTRATION: '' });
    expect(out.trim()).toBe('');
  });

  it('blocks inline implementation when enabled', async () => {
    const out = await runHook('orchestration-guard.ts', impl, { AGENT_HOOKS_ORCHESTRATION: '1' });
    const verdict = JSON.parse(out);
    expect(verdict.decision).toBe('block');
    expect(verdict.reason).toContain('ORCHESTRATION MODE');
    expect(verdict.reason).not.toMatch(/Forge|Engineer|Architect|subagent_type|brain/i);
  });

  it('is a no-op under YOLO even when enabled', async () => {
    const out = await runHook('orchestration-guard.ts', impl, {
      AGENT_HOOKS_ORCHESTRATION: '1',
      AGENT_HOOKS_YOLO: '1',
    });
    expect(out.trim()).toBe('');
  });
});

describe('redirect-detection entrypoint', () => {
  it('injects context on a course correction and never blocks', async () => {
    const out = await runHook('redirect-detection.ts', {
      hook_event_name: 'UserPromptSubmit',
      prompt: 'no, use bun not npm',
    });
    expect(out).toContain('REDIRECT SIGNAL');
    expect(() => JSON.parse(out)).toThrow(); // plain text, not a block verdict
  });
});

describe('transcript fallback', () => {
  it('resolves the last assistant message from a JSONL transcript file', async () => {
    const tmp = join(import.meta.dir, `fixture-transcript-${Date.now()}.jsonl`);
    const lines = [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: "Done. I'll now deploy it." }] },
      }),
    ].join('\n');
    await Bun.write(tmp, lines);
    try {
      const out = await runHook('continuation-guard.ts', {
        hook_event_name: 'Stop',
        transcript_path: tmp,
      });
      expect(JSON.parse(out).decision).toBe('block');
    } finally {
      await Bun.file(tmp).unlink?.();
    }
  });
});
