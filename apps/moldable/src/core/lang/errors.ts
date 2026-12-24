// What leaves the interpreter when a script stops badly.

/** A value thrown by script `throw`. Native errors travel as themselves. */
export class Thrown { constructor(readonly value: unknown) {} }

/** Budget exhausted or run cancelled: script `try`/`catch` cannot swallow it. */
export class Halt extends Error { constructor(message: string) { super(message); this.name = "Halt"; } }

export interface Frame { name: string; line: number; col: number; locals: Record<string, unknown> }
export interface ScriptError { name: string; message: string; line: number; col: number; frames: Frame[]; value: unknown }
export type RunResult = { ok: true; value: unknown; steps: number } | { ok: false; error: ScriptError; steps: number };

/** String form of any thrown value that cannot itself throw. */
export function safeString(v: unknown): string {
  try { return typeof v === "string" ? v : JSON.stringify(v) ?? String(v); } catch { return Object.prototype.toString.call(v); }
}

/** What an error says, always as text: a script can put anything in the `message` of an error it throws. */
export const errorText = (e: unknown): string => safeString(e instanceof Error ? e.message : e);
