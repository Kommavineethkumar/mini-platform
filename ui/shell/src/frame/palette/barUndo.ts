// "The bar knows the pane" (Labs: labs.bar), next step: one undo for what the bar ran (command.html#bar: "one undo, ⌘Z,
// for 10 minutes, is the safety net"). An app's action may answer with an `undo` hint, `{action, input?, title?}`: its
// own action that takes the change back (CONTRACT "Undo from the bar"). When an action run from the bar answers with
// one, the bar keeps it, in this window's memory only (never stored, never sent), for 10 minutes, and only the newest:
// with nothing typed it lists "Undo Create a note" under the pane's own commands, and ⌘Z (Ctrl+Z elsewhere) picks it.
// Nothing runs by itself: the person's press runs the undo action through the palette's usual path, and an undo that
// deletes something waits for the confirm step's own press, as any such action in the bar does. An undo that would send
// data out of Mini is never kept. Pure, but for the one in-memory signal at the end.
import { signal } from "@preact/signals";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { hasCardNumberIn, isSensitiveField, looksLikeCardNumber } from "../../state/recdo";
import { formatRelativeTime } from "./system";

export const UNDO_PREFIX = "undo:";
export const UNDO_GROUP_KEY = "bar:undo";
/** How long the bar keeps an undo: the design's ten minutes. */
export const UNDO_TTL_MS = 10 * 60_000;
/** The largest undo input kept, as JSON. */
export const UNDO_INPUT_MAX = 8 * 1024;
/** The longest line an app may give for what its undo does. */
export const UNDO_LINE_MAX = 80;

type Ran = Pick<ActionInfo, "id" | "appId" | "title"> & { appName?: string };

export interface BarUndo {
  id: string;
  appId: string;
  appName: string;
  workspace: string;
  /** The title of the action that made the change ("Create a note"). */
  from: string;
  /** The app's own action that takes it back, by id; the bar looks it up in the catalog each time it shows it. */
  action: string;
  input: Record<string, unknown>;
  /** What the undo does, in the app's words, one line ("Move “Standup” to Trash"), or null. */
  line: string | null;
  at: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const UNSAFE = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g;

/** One plain line from the app's words, or null. */
function lineOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const chars = [...t];
  return chars.length > UNDO_LINE_MAX ? `${chars.slice(0, UNDO_LINE_MAX - 1).join("").trimEnd()}…` : t;
}

/**
 * Does any key in this value name a secret, or any string in it read as a card number? Round two hundred and fifteen: a
 * string that holds one anywhere in it too (`hasCardNumberIn`, as the Agent's Replay reads the same hint), however its
 * digits are separated.
 */
function holdsSecret(v: unknown, depth = 0): boolean {
  if (depth > 5) return true;
  if (typeof v === "string") return looksLikeCardNumber(v) || hasCardNumberIn(v);
  if (Array.isArray(v)) return v.some((x) => holdsSecret(x, depth + 1));
  if (isObj(v)) return Object.entries(v).some(([k, x]) => isSensitiveField(k, undefined, x) || holdsSecret(x, depth + 1));
  return false;
}

/**
 * The undo hint an action answered, checked: `undo.action` is a plain action id (the app's own: the bar looks it up
 * under the same app), `undo.input` an object of at most `UNDO_INPUT_MAX` bytes as JSON with no secret in it, and
 * `undo.title` one line. Null for anything else, so a malformed hint only means no undo.
 */
export function undoOf(output: unknown): { action: string; input: Record<string, unknown>; line: string | null } | null {
  if (!isObj(output) || !isObj(output.undo)) return null;
  const u = output.undo;
  if (typeof u.action !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(u.action)) return null;
  if (u.input !== undefined && !isObj(u.input)) return null;
  const input = (u.input ?? {}) as Record<string, unknown>;
  let size: number;
  try { size = new TextEncoder().encode(JSON.stringify(input)).length; } catch { return null; }
  if (size > UNDO_INPUT_MAX || holdsSecret(input)) return null;
  return { action: u.action, input, line: lineOf(u.title) };
}

/** What the bar keeps after `ran` answered `output`: its undo when it has one, else `prev` (an older undo stays). */
export function keepUndo(prev: BarUndo | null, ran: Ran, output: unknown, ctx: { workspace: string; now: number; id: string }): BarUndo | null {
  const u = undoOf(output);
  if (!u) return prev;
  return { id: ctx.id, appId: ran.appId, appName: ran.appName ?? ran.appId, workspace: ctx.workspace, from: ran.title, action: u.action, input: u.input, line: u.line, at: ctx.now };
}

/**
 * The undo action as the catalog lists it now, or null when the bar should not offer it: too old, another workspace,
 * an action its app no longer lists (only the app that made the change may take it back), or one that would send data
 * out of Mini.
 */
export function undoAction(u: BarUndo | null, catalog: readonly ActionInfo[], workspace: string, now: number): ActionInfo | null {
  if (!u || u.workspace !== workspace || now - u.at >= UNDO_TTL_MS || now < u.at) return null;
  const a = catalog.find((x) => x.appId === u.appId && x.id === u.action);
  if (!a || a.sideEffect === "external") return null;
  return a;
}

/** The undo as one bar row: "Undo Create a note", with what it does, where and when as its second line. */
export function undoItem(u: BarUndo, a: ActionInfo, now: number): PaletteItem {
  const when = formatRelativeTime(u.at, now);
  return {
    id: `${UNDO_PREFIX}${u.id}`, kind: "view", icon: "history",
    title: `Undo ${u.from}`,
    sub: [u.line ?? a.title, u.appName, when].filter(Boolean).join(" · "),
    data: { undo: u, action: a },
  };
}

export const undoOfItem = (it: PaletteItem | undefined): { undo: BarUndo; action: ActionInfo } | null =>
  it?.id.startsWith(UNDO_PREFIX) ? ((it.data as { undo?: BarUndo; action?: ActionInfo } | undefined)?.undo ? (it.data as { undo: BarUndo; action: ActionInfo }) : null) : null;

/** ⌘Z on a Mac, Ctrl+Z elsewhere, with no other modifier. Read from `code` too, for layouts that put Z elsewhere. */
export function isUndoKey(e: Pick<KeyboardEvent, "key" | "code" | "altKey" | "shiftKey">, mod: boolean): boolean {
  return mod && !e.altKey && !e.shiftKey && (e.code === "KeyZ" || e.key === "z" || e.key === "Z");
}

// ---------------------------------------------------------------- this window's one undo (memory only)

/** The newest undo the bar can offer in this window. Never written to storage. */
export const barUndo = signal<BarUndo | null>(null);
let seq = 0;

/** Keep the undo `ran` answered with (lab on, in-window bar only). */
export function recordBarUndo(ran: Ran, output: unknown, workspace: string, now = Date.now()): void {
  barUndo.value = keepUndo(barUndo.peek(), ran, output, { workspace, now, id: `${now.toString(36)}-${++seq}` });
}

/** The toast's Undo for an undo that deletes: the bar opens with that undo first and its confirm step showing. */
export const barUndoAsk = signal<string | null>(null);

/** Drop the undo: once it has run, or when the lab goes off. With an id, only while it is still that one. */
export function forgetBarUndo(id?: string): void {
  if (id === undefined || barUndo.peek()?.id === id) { barUndo.value = null; barUndoAsk.value = null; }
}
