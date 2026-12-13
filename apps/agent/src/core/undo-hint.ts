// An app's own way back from a change it made (CONTRACT "Undo from the bar"): an action's answer may carry
// `undo: {action, input?, title?}`, one of the same app's own actions that takes the change back. The shell's bar reads
// it with `undoOf` (ui/shell/src/frame/palette/barUndo.ts); Replay reads the same hint from a step's kept answer, with the
// same limits, so a step with no kept file copy can still be taken back by the app that made it (core/replay-inverse.ts).
// Pure: it only reads the answer it is given.
import { cardNumbersIn, luhn } from "./stain-number";

/** The largest undo input kept, as JSON (the contract's 8 KB). */
export const UNDO_INPUT_MAX = 8 * 1024;
/** The longest line an app may give for what its undo does. */
export const UNDO_LINE_MAX = 80;

export interface UndoHint {
  /** The app's own action that takes the change back, by id. */
  action: string;
  input: Record<string, unknown>;
  /** What the undo does, in the app's words, one line ("Take “Standup” out of Trash"), or null. */
  line: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const UNSAFE = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g;
/** A key that names a secret: the hint is void when its input carries one. */
const SECRET_KEY = /pass(word|code|phrase)?|secret|token|api[-_]?key|credential|cvv|cvc|card[-_]?number|\bpin\b|otp|ssn|private[-_]?key/i;
const ACTION_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

/** One plain line from the app's words, or null. */
function lineOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const chars = [...t];
  return chars.length > UNDO_LINE_MAX ? `${chars.slice(0, UNDO_LINE_MAX - 1).join("").trimEnd()}…` : t;
}

/**
 * 13 to 19 digits (spaces and dashes allowed) that pass the Luhn check, or (round two hundred and fifteen) any card number
 * the Stain rule finds in text (core/stain-number.ts `cardNumbersIn`): one written with dots, slashes, underscores,
 * fullwidth signs or mixed separators voids the hint as one with spaces does.
 */
function looksLikeCardNumber(s: string): boolean {
  for (const m of s.matchAll(/\d(?:[ -]?\d){12,18}/g)) {
    if (luhn(m[0].replace(/\D/g, ""))) return true;
  }
  return cardNumbersIn(s).length > 0;
}

function holdsSecret(v: unknown, depth = 0): boolean {
  if (depth > 5) return true;
  if (typeof v === "string") return looksLikeCardNumber(v);
  if (Array.isArray(v)) return v.some((x) => holdsSecret(x, depth + 1));
  if (isObj(v)) return Object.entries(v).some(([k, x]) => SECRET_KEY.test(k) || holdsSecret(x, depth + 1));
  return false;
}

/**
 * The undo hint an answer carries, checked: a plain action id, an input object of at most `UNDO_INPUT_MAX` bytes as JSON
 * with no secret in it, and one line. Null for anything else, so a malformed hint only means no way back.
 */
export function undoHintOf(output: unknown): UndoHint | null {
  if (!isObj(output) || !isObj(output.undo)) return null;
  const u = output.undo;
  if (typeof u.action !== "string" || !ACTION_ID.test(u.action)) return null;
  if (u.input !== undefined && !isObj(u.input)) return null;
  const input = (u.input ?? {}) as Record<string, unknown>;
  let size: number;
  try { size = new TextEncoder().encode(JSON.stringify(input)).length; } catch { return null; }
  if (size > UNDO_INPUT_MAX || holdsSecret(input)) return null;
  return { action: u.action, input, line: lineOf(u.title) };
}

/** The first part of an action id (`notes` for `notes.revisions.restore.v1`). */
const rootOf = (action: string | undefined) => (action?.includes(".") ? (action.split(".")[0] as string) : "");

/**
 * A hint that may be from `action`'s own app: the undo names an action under the same first part (`notes.restore.v1`
 * or `notes.revisions.restore.v1` for `notes.delete.v1`). Only a first sieve: before anything runs, the catalog must
 * list both under the same app (`wayBack` in core/replay-inverse.ts).
 */
export function sameAppHint(action: string | undefined, output: unknown): UndoHint | null {
  const hint = undoHintOf(output);
  const root = rootOf(action);
  return hint && root && rootOf(hint.action) === root ? hint : null;
}
