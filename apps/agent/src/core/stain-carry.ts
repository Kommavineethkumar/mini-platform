// Stain (Labs, off by default; design hub moonshots.html#stain, "What it needs" 2: the stain travels with the value).
//
// A run's stain table ends with its chat. So a page's address the agent wrote into a note, a file or a draft came back clean
// in a later chat that read that note: the stain was washed by a detour through one of Mini's own apps, with no press. Now
// the Agent remembers, on this device, each stained value it wrote into Mini (a call that changes something but does not
// leave Mini), with the page's site and the app it went into. A later run that reads the value back from anywhere in Mini
// marks it again with the same site, and the card says how it came: "From harbourferries.example, by way of Notes."
//
// It only marks more: nothing here makes a value washable, changes a call or loosens what the host asks. Only the value is
// kept, never the text around it, so a value that came back this way has no page source and offers no Vouch (wash and
// Swap for… still work). Kept in the Agent's own host storage (`platform.store`: this device only, never synced), per
// workspace, for 7 days, at most 300 values, oldest first out.
//
// Memory is one more way in and out (round thirty-five): a value the agent saves to memory, or that a finished run's
// episode keeps in its last words, is kept as gone into Memory, and it is marked again when memory brings it back into a
// later run's prompt or a recall, in any workspace, since a note kept for the person is recalled in every one.
//
// The clipboard is another (round seventy-seven, ./stain-clipboard.ts): a copy out of the Agent that holds marked values
// carries them, with their sites, in a private clipboard flavour; a paste of it into the Agent's own composer keeps them as
// gone into the Clipboard, and a run marks them again where the person's own messages hold them.
//
// Round one hundred and four: beside the apps, each entry keeps the notes and files it went into (`spots`: a note's id and
// title, or a workspace file's path and the app that wrote it; at most three, newest first), so the memory sheet's list can
// open the very note or file. Only ids, a short title and a path, never the text; they share the entry's 7 days, its
// workspace and its Forget, and are never answered to another app.
//
// Round one hundred and ten: a kept file follows a rename a run of the agent made with Files' own `files.rename.v1`
// (`renameOf`, `renameSpots`, `CarryBook.noteMove`), so the memory sheet and Mini's What Stain kept sheet open it where it is
// now. A rename the person made in Files is heard by Mini's window, not here (ui/shell/src/state/stainMoves.ts).
//
// Round one hundred and thirteen: Mini's window tells the Agent's open frames of such a rename once it kept it, paths only
// (`command labs.stain.moved`, ui/stainMovedHeard.ts), and the view follows it here too (`moveCarriedIn`).
import { updateKv } from "./store";
import { MAX_HISTORY_CHARS, MIN_ADDRESS, normalizeStain, sendsOut, toolResultTexts, type StainTable } from "./stain";
import { amountOf, amountsIn, sameAmount } from "./stain-amount";
import type { KvStore, ModelMessage, RiskClass } from "./types";

/** The key of the carried values in the Agent's own host storage. */
export const STAIN_CARRY_KEY = "mini.agent.stainCarried.v1";
/** The most carried values kept, across workspaces; the oldest goes first. */
export const MAX_CARRIED = 300;
/** How long a carried value is remembered after the agent last wrote it into Mini. */
export const CARRY_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** The longest value kept (the table's values are at most 80 characters on a flag). */
const MAX_VALUE = 200;
/** The most apps kept beside an entry's `via`, the newest first. */
export const MAX_EARLIER = 7;
/** The most notes and files kept for an entry (round one hundred and four), the newest first. */
export const MAX_SPOTS = 3;
/** The longest note title kept for a spot. */
export const SPOT_TITLE_MAX = 60;

/**
 * One note or file a value went into (round one hundred and four): a note by its id, with its title when it had one, or a
 * workspace file by its path, with the app whose own write put it there (the one that opens it again).
 */
export type CarriedSpot = { app: "notes"; note: string; title?: string } | { app: "editor" | "files"; path: string };

export interface CarriedStain {
  /** The value as the agent wrote it, normalised. */
  value: string;
  /** The site of the page it came from. */
  origin: string;
  /** The app it last went into ("Notes"): the card's words name this one. */
  via: string;
  /**
   * The other apps it went into before `via` (round seventy-nine), newest first, at most `MAX_EARLIER`; absent when there
   * are none. A value the Agent wrote into Notes and then into the Editor is still one entry, gone into both, so a mark in
   * the note does not leave it. An entry kept before this field existed went only into its `via`.
   */
  earlier?: string[];
  /**
   * The notes and files it went into (round one hundred and four), newest first, at most `MAX_SPOTS`, once each; absent when
   * none is known (memory, a paste, another app, or an entry kept before this field existed).
   */
  spots?: CarriedSpot[];
  /** The workspace the write ran in: a value comes back marked only in its own workspace. */
  workspace: string;
  /** When the agent last wrote it into Mini. */
  at: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ORIGIN = /^[a-z0-9.-]{1,253}$/;
const VIA = /^[A-Za-z][A-Za-z0-9 -]{0,39}$/;
/**
 * The `via` of a value the agent saved to its own memory. Memory is read back in a way no other app is: its notes go into the
 * prompt of a later run (the core block, the one-pager, the per-turn recall) rather than through a tool result, and a note
 * kept for the person is recalled in every workspace. So a value kept this way is its own entry (a later write of the same
 * value into Notes does not replace it), and it is marked again when memory brings it back in any workspace.
 */
export const MEMORY_VIA = "Memory";
const MEMORY_ACTION = "agent.memory.";
/**
 * The `via` of a value the person pasted into the Agent's own composer from a copy out of the Agent that carried the private
 * clipboard flavour (./stain-clipboard.ts, round seventy-seven). It is read back only from the person's own messages (the
 * prompt of a run and the earlier ones of its chat), never from a tool's output, so it is its own entry too.
 */
export const CLIPBOARD_VIA = "Clipboard";
const keyOf = (e: Pick<CarriedStain, "workspace" | "value" | "origin"> & { via?: string }) =>
  `${e.workspace}\n${e.value.includes("@") ? e.value.toLowerCase() : e.value}\n${e.origin}${e.via === MEMORY_VIA ? "\nmemory" : e.via === CLIPBOARD_VIA ? "\nclipboard" : ""}`;

/**
 * A path relative to the workspace, or undefined: an absolute path, a drive, a `${…}` placeholder, a `..` part, an empty
 * part or a control character is refused, as is a path past 1,024 characters. Backslashes read as `/`.
 */
export function workspacePath(path: string | undefined): string | undefined {
  if (!path || path.length > 1_024 || /[\p{Cc}]/u.test(path)) return undefined;
  if (/^[/\\]/.test(path) || /^[A-Za-z]:/.test(path) || path.includes("${")) return undefined;
  const parts = path.split(/[/\\]/);
  if (parts.some((p) => p === "" || p === ".." || p === ".")) return undefined;
  return parts.join("/");
}

/**
 * A note's title as a spot keeps it: the first line with text, without Markdown's heading marks, invisible and control
 * characters taken out and white space collapsed, cut at `SPOT_TITLE_MAX` characters with "…". Undefined when nothing is left.
 */
export function spotTitle(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  for (const raw of text.slice(0, 4_000).split(/\r?\n/)) {
    const line = raw.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/^\s*#{1,6}\s+/, "").replace(/\s+/g, " ").trim();
    if (!line) continue;
    const chars = [...line];
    return chars.length > SPOT_TITLE_MAX ? `${chars.slice(0, SPOT_TITLE_MAX - 1).join("").trimEnd()}…` : line;
  }
  return undefined;
}

const SPOT_NOTE = /^n_[a-z0-9]{1,64}$/;
/** Two spots are one place: the same note, or the same file whichever app wrote it. */
const spotKey = (s: CarriedSpot): string => (s.app === "notes" ? `note\n${s.note}` : `file\n${s.path}`);

/** A well-formed spot, as kept, or undefined. */
function spotOf(raw: unknown): CarriedSpot | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.app === "notes") {
    if (typeof raw.note !== "string" || !SPOT_NOTE.test(raw.note)) return undefined;
    const title = typeof raw.title === "string" ? spotTitle(raw.title) : undefined;
    return title ? { app: "notes", note: raw.note, title } : { app: "notes", note: raw.note };
  }
  if (raw.app !== "editor" && raw.app !== "files") return undefined;
  const path = typeof raw.path === "string" ? workspacePath(raw.path) : undefined;
  return path && path === raw.path ? { app: raw.app, path } : undefined;
}

/** The well-formed spots of a list, newest first as given, once each, at most `MAX_SPOTS`. */
export function spotsOf(raw: unknown): CarriedSpot[] {
  const out: CarriedSpot[] = [];
  const seen = new Set<string>();
  for (const v of Array.isArray(raw) ? raw.slice(0, 50) : []) {
    if (out.length >= MAX_SPOTS) break;
    const spot = spotOf(v);
    if (!spot || seen.has(spotKey(spot))) continue;
    seen.add(spotKey(spot));
    out.push(spot);
  }
  return out;
}

/** A value worth carrying: not cut short on a card, long enough to mean something, or an amount. */
export function carryable(raw: unknown): string | undefined {
  // A value cut short on a card ends in "…" (which NFKC would turn into "...").
  if (typeof raw !== "string" || raw.trimEnd().endsWith("…")) return undefined;
  const v = normalizeStain(raw);
  if (!v || v.length > MAX_VALUE) return undefined;
  return v.length >= MIN_ADDRESS || amountOf(v)?.cur ? v : undefined;
}

/** Whether a kept value went into the app `via` (its last app, or one before it). */
export const wentInto = (e: Pick<CarriedStain, "via" | "earlier">, via: string): boolean => e.via === via || !!e.earlier?.includes(via);

/** The well-formed apps an entry went into before `via`, once each, never Memory or the Clipboard (their own entries). */
function earlierOf(raw: unknown, via: string): string[] {
  const out: string[] = [];
  for (const v of Array.isArray(raw) ? raw.slice(0, 50) : []) {
    if (out.length >= MAX_EARLIER) break;
    if (typeof v === "string" && VIA.test(v) && v !== via && v !== MEMORY_VIA && v !== CLIPBOARD_VIA && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Two entries of one value and site: the newer one's app and time, with every app either went into. */
function mergeCarried(older: CarriedStain, newer: CarriedStain): CarriedStain {
  const earlier = earlierOf([...(newer.earlier ?? []), older.via, ...(older.earlier ?? [])], newer.via);
  const spots = spotsOf([...(newer.spots ?? []), ...(older.spots ?? [])]);
  const merged: CarriedStain = { value: newer.value, origin: newer.origin, via: newer.via, workspace: newer.workspace, at: newer.at };
  if (earlier.length) merged.earlier = earlier;
  if (spots.length) merged.spots = spots;
  return merged;
}

/**
 * Keep only well-formed, unexpired entries, one per value, origin and workspace (the newest app and time, with the apps it
 * went into before), newest last, capped. An entry kept before round seventy-nine, with a single `via`, reads as is.
 */
export function cleanCarried(raw: unknown, now: number): CarriedStain[] {
  const by = new Map<string, CarriedStain>();
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!isRecord(e)) continue;
    const value = carryable(e.value);
    const origin = typeof e.origin === "string" ? e.origin : "";
    const via = typeof e.via === "string" ? e.via : "";
    const workspace = typeof e.workspace === "string" ? e.workspace : "";
    const at = typeof e.at === "number" && Number.isFinite(e.at) ? e.at : Number.NaN;
    if (!value || !ORIGIN.test(origin) || !VIA.test(via) || workspace.length > 200) continue;
    // Ended, or dated in the future (an edited entry must not last longer than a write could make it).
    if (!(at <= now + 60_000) || now - at > CARRY_KEEP_MS) continue;
    // Memory and the Clipboard are their own entries (`keyOf`): nothing else is kept beside them.
    const own = via === MEMORY_VIA || via === CLIPBOARD_VIA;
    const earlier = own ? [] : earlierOf(e.earlier, via);
    const spots = own ? [] : spotsOf(e.spots);
    const entry: CarriedStain = earlier.length ? { value, origin, via, workspace, at, earlier } : { value, origin, via, workspace, at };
    if (spots.length) entry.spots = spots;
    const had = by.get(keyOf(entry));
    by.set(keyOf(entry), !had ? entry : had.at <= at ? mergeCarried(had, entry) : mergeCarried(entry, had));
  }
  return [...by.values()].sort((a, b) => a.at - b.at).slice(-MAX_CARRIED);
}

/** The app a call writes into, in words: `notes.create.v1` is "Notes". */
export function appLabel(actionId: string): string {
  if (actionId.startsWith(MEMORY_ACTION)) return MEMORY_VIA;
  const app = (actionId.split(".")[0] ?? "").replace(/[^A-Za-z0-9-]/g, "");
  return app ? app.charAt(0).toUpperCase() + app.slice(1, 40) : "Mini";
}

/** Whether a call writes what it carries somewhere inside Mini: it changes something, and it does not leave Mini. */
export function writesIntoMini(actionId: string, input: unknown, risk: RiskClass | undefined, sideEffect: string | undefined): boolean {
  const writes = sideEffect ? sideEffect !== "none" : risk !== undefined && risk !== "read";
  return writes && sideEffect !== "external" && !sendsOut(actionId, risk, input);
}

/** The stained values a call would write into Mini, each with its page's site; none for a call that is not such a write. */
export function carriedBy(table: StainTable, actionId: string, input: unknown, risk: RiskClass | undefined, sideEffect: string | undefined): { value: string; origin: string }[] {
  return writesIntoMini(actionId, input, risk, sideEffect) ? markedIn(table, input) : [];
}

/** The marked values an input carries that are worth keeping, once each, with their page's site. */
function markedIn(table: StainTable, input: unknown): { value: string; origin: string }[] {
  const out = new Map<string, { value: string; origin: string }>();
  for (const m of table.find(input)) {
    const value = carryable(m.value);
    if (value && ORIGIN.test(m.origin)) out.set(`${value}\n${m.origin}`, { value, origin: m.origin });
  }
  return [...out.values()];
}

/**
 * Add the values a write carried into Mini (`via`, the app; `spot`, the note or file it wrote, round one hundred and four).
 * Returns the new list, or undefined when nothing changed (a value already kept is written again only when it last went into
 * another app, went into a note or file not kept for it yet, or its entry is more than a day old, so a run's every write does
 * not touch storage). A value written into a second app keeps the first beside it (`earlier`), and a second note or file the
 * first (`spots`).
 */
export function rememberCarried(list: readonly CarriedStain[], items: readonly { value: string; origin: string }[], via: string, workspace: string, now: number, spot?: CarriedSpot): CarriedStain[] | undefined {
  if (!items.length || !VIA.test(via)) return undefined;
  const have = new Map(list.map((e) => [keyOf(e), e] as const));
  const spots = via === MEMORY_VIA || via === CLIPBOARD_VIA ? [] : spotsOf(spot ? [spot] : []);
  const fresh = items
    .map((i) => ({ value: carryable(i.value), origin: i.origin }))
    .filter((i): i is { value: string; origin: string } => !!i.value && ORIGIN.test(i.origin))
    .map((i): CarriedStain => (spots.length ? { ...i, via, workspace, at: now, spots } : { ...i, via, workspace, at: now }))
    .filter((e) => {
      const had = have.get(keyOf(e));
      const newSpot = spots.some((s) => !had?.spots?.some((h) => spotKey(h) === spotKey(s)));
      return !had || had.via !== via || newSpot || now - had.at > 24 * 60 * 60 * 1000;
    });
  return fresh.length ? cleanCarried([...list, ...fresh], now) : undefined;
}

/** Files' own rename action, whose answer is `{path, from}` (apps/files/src/worker.ts). */
export const FILES_RENAME_ACTION = "files.rename.v1";

/**
 * Round one hundred and ten: a file or folder a run of the agent renamed with Files' own `files.rename.v1`, read from the
 * call's answer (`{path, from}`, two workspace paths that differ), or undefined for any other call or answer.
 */
export function renameOf(actionId: string, output: unknown): { from: string; to: string } | undefined {
  if (actionId !== FILES_RENAME_ACTION || !isRecord(output)) return undefined;
  const from = typeof output.from === "string" ? workspacePath(output.from) : undefined;
  const to = typeof output.path === "string" ? workspacePath(output.path) : undefined;
  return from && to && from === output.from && to === output.path && from !== to ? { from, to } : undefined;
}

/** A path after `from` became `to`: the renamed file itself, or anything inside a renamed folder; else as it was. */
export const followRename = (path: string, from: string, to: string): string =>
  path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;

/**
 * Round one hundred and ten: the kept files of `workspace` follow a rename a run of the agent made (`from` became `to`), so the
 * memory sheet opens the file where it is now. Only the paths change: no entry gets a new time, app or value, and notes,
 * other workspaces and other paths stay as they were. Undefined when no kept file was at `from` or inside it.
 *
 * Round one hundred and twenty-two: safe to apply twice, since Mini's window may tell a view opened later a rename an earlier
 * view already followed. After it, nothing is left at `from` or inside it, so a second time changes nothing. A move of a folder
 * into itself (`to` inside `from`), which Files never makes, would move again each time, so it changes nothing at all.
 */
export function renameSpots(list: readonly CarriedStain[], workspace: string, from: string, to: string): CarriedStain[] | undefined {
  if (from === to || to.startsWith(`${from}/`)) return undefined;
  let changed = false;
  const next = list.map((e) => {
    if (e.workspace !== workspace || !e.spots?.length) return e;
    let moved = false;
    const spots = e.spots.map((s): CarriedSpot => {
      if (s.app === "notes") return s;
      const path = followRename(s.path, from, to);
      if (path === s.path) return s;
      moved = true;
      return { app: s.app, path };
    });
    if (!moved) return e;
    changed = true;
    return { ...e, spots: spotsOf(spots) };
  });
  return changed ? next : undefined;
}

/**
 * Round one hundred and thirteen: a file or folder the person renamed in Files, as Mini's window tells the Agent's frames
 * (`command labs.stain.moved {from, path, workspace}`, ui/stainMovedHeard.ts): the kept files of `workspace` at `from`, or
 * inside it, follow it in the Agent's own storage, by the same rule as a run's own rename (`renameSpots`). Only paths change.
 * Answers how many entries changed; throws when storage fails.
 */
export async function moveCarriedIn(kv: KvStore, workspace: string, from: string, to: string, now: number): Promise<number> {
  let changed = 0;
  await updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => {
    const list = cleanCarried(cur, now);
    const next = renameSpots(list, workspace, from, to);
    changed = next ? next.filter((e, i) => e !== list[i]).length : 0;
    return next;
  });
  return changed;
}

const WORD = /[\p{L}\p{N}]/u;
const ADDRESS_PART = /[\p{L}\p{N}._%+-]/u;

/** Whether normalised text holds a value as a whole word (an address case-blind; an amount by what it says). */
export function holdsValue(text: string, value: string): boolean {
  const money = amountOf(value);
  if (money?.cur && amountsIn(text).some((a) => sameAmount(a, money))) return true;
  const blind = value.includes("@");
  const hay = blind ? text.toLowerCase() : text;
  const want = blind ? value.toLowerCase() : value;
  // Lower-casing can change a string's length; then only an exact-case hit counts.
  const [h, w] = blind && hay.length !== text.length ? [text, value] : [hay, want];
  for (let at = h.indexOf(w); at >= 0; at = h.indexOf(w, at + 1)) {
    const before = h[at - 1] ?? "";
    const after = h[at + w.length] ?? "";
    const startsWord = WORD.test(w[0] ?? "");
    const endsWord = WORD.test(w[w.length - 1] ?? "");
    if (startsWord && (blind ? ADDRESS_PART.test(before) : WORD.test(before))) continue;
    if (endsWord && WORD.test(after)) continue;
    return true;
  }
  return false;
}

/** Every string in a value, bounded in depth, count and length (a tool's output, as the model reads it). */
function stringsOf(v: unknown, out: string[], depth = 0, budget = { chars: 400_000 }): void {
  if (out.length >= 2_000 || depth > 8 || budget.chars <= 0) return;
  if (typeof v === "string") {
    const s = v.length > budget.chars ? v.slice(0, budget.chars) : v;
    budget.chars -= s.length;
    out.push(normalizeStain(s));
  } else if (Array.isArray(v)) for (const x of v.slice(0, 500)) stringsOf(x, out, depth + 1, budget);
  else if (isRecord(v)) for (const x of Object.values(v)) stringsOf(x, out, depth + 1, budget);
}

/**
 * The carried values of a workspace that a tool's output holds. With `fromMemory` (what the agent's memory brings back: the
 * notes in a run's prompt, a recall's result), a value saved to memory in another workspace counts too.
 */
export function carriedIn(list: readonly CarriedStain[], workspace: string, content: unknown, fromMemory = false): CarriedStain[] {
  const mine = list.filter((e) => e.workspace === workspace || (fromMemory && e.via === MEMORY_VIA));
  if (!mine.length) return [];
  const texts: string[] = [];
  stringsOf(content, texts);
  const filled = texts.filter(Boolean);
  if (!filled.length) return [];
  return mine.filter((e) => filled.some((t) => holdsValue(t, e.value)));
}

/** What the model can still read of a chat's tool results, newest first up to the history bound. */
export function recentToolTexts(history: readonly ModelMessage[]): string[] {
  const texts = toolResultTexts(history);
  const picked: string[] = [];
  let chars = 0;
  for (let i = texts.length - 1; i >= 0 && chars < MAX_HISTORY_CHARS; i--) {
    const t = texts[i];
    if (t === undefined) continue;
    picked.push(t);
    chars += t.length;
  }
  return picked;
}

/** The person's own messages in a chat's history (their text, never a tool's result), newest first up to the history bound. */
export function personTexts(history: readonly ModelMessage[]): string[] {
  const picked: string[] = [];
  let chars = 0;
  for (let i = (history?.length ?? 0) - 1; i >= 0 && chars < MAX_HISTORY_CHARS; i--) {
    const msg = history[i];
    if (msg?.role !== "user") continue;
    const parts = typeof msg.content === "string" ? [msg.content] : Array.isArray(msg.content) ? msg.content.flatMap((b) => (b?.type === "text" && typeof b.text === "string" ? [b.text] : [])) : [];
    for (const t of parts) {
      picked.push(t);
      chars += t.length;
    }
  }
  return picked;
}

/**
 * One task's view of the carried values: read once when the task starts, written through when the task writes a stained
 * value into Mini. Shared by a task's sub-agents (they share its stain table). Storage trouble keeps what this task learned
 * in memory for the task.
 */
export class CarryBook {
  private list: CarriedStain[] = [];
  /** Round one hundred and fifty-five: who hears that this task's keep reached storage (the view's memory sheet, in-process). */
  private readonly keptTaps = new Set<(workspace: string) => void>();

  constructor(
    private readonly table: StainTable,
    private readonly kv: KvStore | undefined,
    private readonly workspace: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** The values kept now, newest last. */
  get entries(): readonly CarriedStain[] {
    return this.list;
  }

  /** Read the stored list. A failed read leaves it empty: values written in this task are still carried. */
  async load(): Promise<void> {
    if (!this.kv) return;
    try {
      this.list = cleanCarried(await this.kv.get(STAIN_CARRY_KEY), this.now());
    } catch {
      /* nothing kept can be read: carry on with what this task writes */
    }
  }

  /**
   * Mark again, in the task's table, every carried value a tool's output holds (`fromMemory`: the output is what the agent's
   * memory brought back, see `carriedIn`). Returns how many it found. A value kept from a paste is not read back here: it
   * marks only the person's own messages (`markPrompt`).
   */
  markIn(content: unknown, fromMemory = false): number {
    const found = carriedIn(this.list.filter((e) => e.via !== CLIPBOARD_VIA), this.workspace, content, fromMemory);
    for (const e of found) this.table.recordCarried(e.origin, e.value, e.via);
    return found.length;
  }

  /**
   * Mark again the carried values in what the model can still read of the chat (its tool results, newest first up to the
   * history bound), so a value an earlier turn read back from a note is marked in this turn too.
   */
  markHistory(history: readonly ModelMessage[]): number {
    const picked = recentToolTexts(history);
    return picked.length ? this.markIn(picked) : 0;
  }

  /**
   * Mark again the values the person pasted into the composer with the private clipboard flavour (round seventy-seven) that
   * the person's own messages hold: this run's prompt and the earlier messages of its chat (`personTexts`). Only those
   * values, only in this workspace, and only marks more. Returns how many it found.
   */
  markPrompt(texts: readonly string[]): number {
    const filled = texts.filter((t) => t.trim());
    if (!filled.length) return 0;
    const found = carriedIn(this.list.filter((e) => e.via === CLIPBOARD_VIA), this.workspace, filled);
    for (const e of found) this.table.recordCarried(e.origin, e.value, e.via);
    return found.length;
  }

  /**
   * Mark again the carried values in the notes the agent's memory puts in this run's prompt (the core block with its
   * one-pager, and the recall added to the turn's message): a page's value saved to memory in an earlier chat comes back
   * there, not in a tool result, so without this it would reach the model clean.
   */
  markRecalled(texts: readonly string[]): number {
    const filled = texts.filter((t) => t.trim());
    return filled.length ? this.markIn(filled, true) : 0;
  }

  /**
   * A call wrote into Mini: remember the stained values it carries, with the app it writes into and, when known, the note or
   * file it wrote (`spot`, round one hundred and four; the caller reads it from the call, `writtenSpotOf`).
   */
  noteWrite(actionId: string, input: unknown, risk: RiskClass | undefined, sideEffect: string | undefined, spot?: CarriedSpot): number {
    return this.keep(carriedBy(this.table, actionId, input, risk, sideEffect), appLabel(actionId), spot);
  }

  /**
   * Round one hundred and ten: a call of this task renamed a file or folder with Files' own `files.rename.v1` (`renameOf`
   * reads its answer): the kept files of this workspace at that path, or inside it, follow it. Returns how many entries
   * changed. Nothing else is kept, and a rename made outside the Agent (the person's, in Files) is not heard here.
   */
  noteMove(actionId: string, output: unknown): number {
    const move = renameOf(actionId, output);
    if (!move) return 0;
    const next = renameSpots(this.list, this.workspace, move.from, move.to);
    const changed = next ? next.filter((e, i) => e !== this.list[i]).length : 0;
    if (next) this.list = next;
    const kv = this.kv;
    if (kv) {
      // Storage is followed even when this task's copy had nothing there: another chat may have kept the file since it loaded.
      const now = this.now();
      void updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => renameSpots(cleanCarried(cur, now), this.workspace, move.from, move.to)).catch(() => {
        /* followed in memory for this task */
      });
    }
    return changed;
  }

  /**
   * The run is done and memory keeps it as an episode, with the agent's last words as its outcome, without a call: remember
   * the marked values those words carry as gone into memory, so a later chat that recalls the episode marks them again.
   */
  noteEpisode(outcome: string): number {
    return outcome.trim() ? this.keep(markedIn(this.table, { outcome }), MEMORY_VIA) : 0;
  }

  /**
   * Round one hundred and fifty-five: hear, with this task's workspace, each time a value or a place this task keeps (a new
   * value, or a new note or file for one) was written to storage, so a memory sheet open in the same view reads its list
   * again. Called only after the write went through and changed what is stored; never with storage that failed or with a keep
   * storage already had. In-process only: nothing is sent or stored for it. Returns the unsubscribe.
   */
  onKept(fn: (workspace: string) => void): () => void {
    this.keptTaps.add(fn);
    return () => { this.keptTaps.delete(fn); };
  }

  private keep(items: readonly { value: string; origin: string }[], via: string, spot?: CarriedSpot): number {
    if (!items.length) return 0;
    const now = this.now();
    const next = rememberCarried(this.list, items, via, this.workspace, now, spot);
    if (!next) return 0;
    this.list = next;
    const kv = this.kv;
    if (kv) {
      let wrote = false;
      void updateKv<unknown>(kv, STAIN_CARRY_KEY, (cur) => {
        const stored = rememberCarried(cleanCarried(cur, now), items, via, this.workspace, now, spot);
        wrote = stored !== undefined;
        return stored;
      }).then(() => {
        if (!wrote) return;
        for (const fn of [...this.keptTaps]) { try { fn(this.workspace); } catch { /* a closed view */ } }
      }, () => {
        /* kept in memory for this task; the next write tries again */
      });
    }
    return items.length;
  }
}

const BOOKS = new WeakMap<StainTable, Promise<CarryBook>>();

/** The task's carry book, read once per stain table (a sub-agent gets its lead run's). */
export function carryBookFor(table: StainTable, kv: KvStore | undefined, workspace: string | undefined, now?: () => number): Promise<CarryBook> {
  let book = BOOKS.get(table);
  if (!book) {
    const b = new CarryBook(table, kv, workspace ?? "", now);
    book = b.load().then(() => b);
    BOOKS.set(table, book);
  }
  return book;
}
