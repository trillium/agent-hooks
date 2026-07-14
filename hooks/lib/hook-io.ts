/**
 * hook-io.ts — Self-contained stdin reader and transcript resolver for
 * Claude Code hooks.
 *
 * Claude Code invokes a hook by writing a JSON payload to the hook process's
 * stdin. For a `Stop` hook that payload includes the assistant's final message
 * either directly (`last_assistant_message`) or, on older runtimes, only a path
 * to the on-disk JSONL transcript (`transcript_path`). This module resolves
 * that message with zero external dependencies:
 *
 *   readHookInput()          → parse the JSON payload from stdin (500ms budget)
 *   resolveLastAssistantMessage(input) → return the assistant's final text,
 *                              preferring the inline field, falling back to a
 *                              lean JSONL transcript parse.
 *
 * Nothing here is PAI-specific. It runs in any Claude Code install.
 */

import { readFileSync, existsSync } from 'node:fs';

export interface HookInput {
  /** Stable id for the current session. */
  session_id?: string;
  /** Absolute path to the JSONL transcript on disk. */
  transcript_path?: string;
  /** The event that fired this hook, e.g. "Stop" or "UserPromptSubmit". */
  hook_event_name?: string;
  /** The assistant's final message text, when the runtime supplies it inline. */
  last_assistant_message?: string;
  /** True when this Stop was itself triggered by a hook block (re-entry guard). */
  stop_hook_active?: boolean;
  /** The submitted user prompt (UserPromptSubmit hooks). */
  prompt?: string;
  /** Alternate field name some runtimes use for the submitted prompt. */
  user_prompt?: string;
}

/**
 * Read and parse the JSON payload from stdin, with a hard 500ms timeout so a
 * hook can never hang the turn. Returns null when stdin is empty or malformed —
 * callers treat null as "nothing to enforce" and exit cleanly.
 */
export async function readHookInput(): Promise<HookInput | null> {
  try {
    const decoder = new TextDecoder();
    const reader = Bun.stdin.stream().getReader();
    let input = '';

    const timeoutPromise = new Promise<void>((resolve) => {
      setTimeout(resolve, 500);
    });

    const readPromise = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        input += decoder.decode(value, { stream: true });
      }
    })();

    await Promise.race([readPromise, timeoutPromise]);

    if (input.trim()) {
      return JSON.parse(input) as HookInput;
    }
  } catch (error) {
    console.error('[hook-io] Error reading stdin:', (error as Error).message);
  }
  return null;
}

/**
 * Return the text of the submitted user prompt for a UserPromptSubmit hook,
 * tolerating both field names runtimes use. Empty string when neither is set.
 */
export function resolveUserPrompt(input: HookInput): string {
  return (input.prompt ?? input.user_prompt ?? '').trim();
}

/**
 * Resolve the assistant's most recent message text.
 *
 * 1. Prefer the inline `last_assistant_message` field — the fast, always-correct
 *    path on current Claude Code runtimes.
 * 2. Otherwise parse the on-disk JSONL transcript: each line is one event; the
 *    last event with `type === "assistant"` (or `role === "assistant"`) holds
 *    the message. Text is flattened out of either a plain string `content` or
 *    an array of `{ type: "text", text }` content blocks.
 *
 * Returns an empty string when no assistant text can be found — callers treat
 * that as "nothing to enforce".
 */
export function resolveLastAssistantMessage(input: HookInput): string {
  if (input.last_assistant_message?.trim()) {
    return input.last_assistant_message;
  }

  const path = input.transcript_path;
  if (!path || !existsSync(path)) return '';

  let raw: string;
  try {
    raw = readFileSync(path, 'utf-8');
  } catch {
    return '';
  }

  const lines = raw.split('\n');
  // Walk backwards so the first assistant event we hit is the most recent.
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;

    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }

    const text = extractAssistantText(event);
    if (text.trim()) return text;
  }
  return '';
}

/**
 * Pull assistant text out of one transcript event. Handles the two shapes
 * Claude Code emits: a top-level `{ type: "assistant", message: {...} }` wrapper
 * and a bare `{ role: "assistant", content: ... }`. Content is either a string
 * or an array of content blocks; only `text` blocks contribute.
 */
function extractAssistantText(event: unknown): string {
  if (!event || typeof event !== 'object') return '';
  const rec = event as Record<string, unknown>;

  const isAssistant =
    rec.type === 'assistant' ||
    rec.role === 'assistant' ||
    (rec.message as Record<string, unknown> | undefined)?.role === 'assistant';
  if (!isAssistant) return '';

  const message = (rec.message ?? rec) as Record<string, unknown>;
  const content = message.content;

  if (typeof content === 'string') return content;

  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') return block;
        if (block && typeof block === 'object') {
          const b = block as Record<string, unknown>;
          if (b.type === 'text' && typeof b.text === 'string') return b.text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }

  return '';
}
