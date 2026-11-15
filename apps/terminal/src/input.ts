// Pure validation for `terminal.input.v1` (no DOM, no SDK). The action runs in the headless worker, so an agent can type into a shell
// without the view being open; because that is the most powerful thing this app can do, the input is checked strictly here rather
// than trusting the manifest schema alone (the schema documents the shape, this enforces it and says what is wrong in words).

export interface TerminalInput { sessionId: string; data: string; appendNewline?: boolean }

/** Longest text accepted in one call. Large enough for a script, small enough that one call cannot flood a shell. */
export const MAX_INPUT_CHARS = 16_384;
/** Host session ids are short (`pty_…`); this only stops absurd values from reaching the host. */
export const MAX_SESSION_ID_CHARS = 200;

const KEYS = new Set(["sessionId", "data", "appendNewline"]);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

/** What a terminal sends for the Enter key (a carriage return, not a line feed: the tty driver turns it into one). */
export const ENTER = "\r";

export type InputResult = { ok: true; value: { sessionId: string; data: string } } | { ok: false; error: string };

/**
 * Check the raw input and build what is written to the PTY. Control characters in `data` are legitimate keystrokes
 * (`\x03` is Ctrl+C, `\x1b[A` is the Up arrow) and are allowed; NUL is not (it is never typed and some shells drop or misparse it).
 * Enter is added only when asked for and when `data` does not already end in one, so "ls\n" plus appendNewline runs once, not twice.
 */
export function parseInput(raw: unknown): InputResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail("Input must be an object with sessionId and data.");
  const o = raw as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => !KEYS.has(k));
  if (unknown.length) return fail(`Unknown input ${unknown.length === 1 ? "property" : "properties"}: ${unknown.map((k) => JSON.stringify(k.slice(0, 40))).join(", ")}. Allowed: sessionId, data, appendNewline.`);

  if (typeof o.sessionId !== "string") return fail("sessionId must be a string (an id from terminal.sessions.v1).");
  if (CONTROL.test(o.sessionId)) return fail("sessionId must not contain control characters.");
  const sessionId = o.sessionId.trim();
  if (!sessionId) return fail("sessionId must not be empty.");
  if (sessionId.length > MAX_SESSION_ID_CHARS) return fail(`sessionId is too long (at most ${MAX_SESSION_ID_CHARS} characters).`);

  if (typeof o.data !== "string") return fail("data must be a string.");
  if (!o.data) return fail("data must not be empty.");
  if (o.data.length > MAX_INPUT_CHARS) return fail(`data is too long (${o.data.length} characters; at most ${MAX_INPUT_CHARS}).`);
  if (o.data.includes("\0")) return fail("data must not contain a NUL (\\0) character.");

  if (o.appendNewline !== undefined && typeof o.appendNewline !== "boolean") return fail("appendNewline must be true or false.");

  return { ok: true, value: { sessionId, data: withEnter(o.data, o.appendNewline === true) } };
}

/** `data` with Enter appended when `append` is set and it does not already end in `\r` or `\n`. */
export function withEnter(data: string, append: boolean): string {
  return append && !/[\r\n]$/.test(data) ? data + ENTER : data;
}

/**
 * UTF-8 length in bytes, counted by hand: the worker runs in QuickJS, which has no `TextEncoder`. A lone surrogate counts 3,
 * like the U+FFFD that an encoder would write for it.
 */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

const fail = (error: string): InputResult => ({ ok: false, error });
