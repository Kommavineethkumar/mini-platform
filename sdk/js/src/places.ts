// This app's own shared room in the person's other workspaces and projects (CONTRACT § 5, `places.count` and `places.read`).
//
//   if (await mini.places.count()) showButton();                       // is there anywhere else to look
//   const r = await mini.places.read("sessions");                      // on the person's press, never before it
//   if (r.ok) for (const p of r.places) draw(p.label, p.entries);      // open one with openView({ context: p.context })
//
// The shell answers only the apps and rooms on its own short list, and only for a view on screen. The entries were written by
// teammates or by another version of the app: check each value as you would anything from outside. Keep none of it.
import type { Context } from "@mini/types";
import { LOOK_ENTRIES_MAX, LOOK_ENTRY_ID_MAX, PLACE_ENTRIES_MAX, PLACE_ENTRY_ID_MAX, PLACES_MAX, type LookAnswer, type OtherPlace, type PlacesAnswer, type TakeAnswer, type TakeAsk } from "@mini/types/places";
import type { WorkAsk } from "@mini/types/moveWork";
import { isRecord } from "./protocol";

export type { LookAnswer, OtherPlace, PlacesAnswer, TakeAnswer, TakeAsk, TakeWhat } from "@mini/types/places";
export { PLACES_HIDE } from "@mini/types/places";

export interface MiniPlaces {
  /** How many other places the person has; 0 for an older shell, a slow answer or an app the shell does not answer. Never throws. */
  count(): Promise<number>;
  /** This app's own shared room `room` in the person's other places, read once, by the person's press. Never throws. */
  read(room: string): Promise<PlacesAnswer>;
  /**
   * One of this app's shared rooms in ONE other place (a `context` that `read` gave), by the person's press. Never throws; an older
   * shell never answers, which reads as `failed`. What is there may be hidden from the person by the app's own rules: honour them.
   */
  look(context: Context, room: string): Promise<LookAnswer>;
  /**
   * Take something of this app to another place, by the person's press: they choose the place in the shell's own dialog, and `view`
   * opens there with `params` (or `withWords`, for a shape that may keep its names there). Nothing is written by this; the view asks before it adds anything. Never throws, and may wait minutes:
   * an older shell never answers, which reads as `refused` after 15 of them.
   */
  take(ask: TakeAsk): Promise<TakeAnswer>;
  /** Whether one thing of this app can go to another workspace of the person's (docs/design/move-work.md): false in an older shell. Never throws. */
  canMove(): Promise<boolean>;
  /** Open "Move or copy to another workspace" for the item `key`, by the person's press. The shell and this app's worker do the rest. False when it did not open. */
  move(item: { key: string; title?: string }): Promise<boolean>;
  /** An item this app does not find here any more: when the person moved it, Mini opens it where it is now. Ask only on their press. */
  follow(item: { key?: string; title?: string; /** The key of what it was a part of, when only that was moved: a task's board. */ within?: string }): Promise<boolean>;
}

const COUNT_TIMEOUT_MS = 3000;
/** Longer than the shell gives itself for the whole reading (20 s), so its own answer always comes first. */
const READ_TIMEOUT_MS = 25_000;
/** Longer than the shell gives itself for one place (8 s). */
const LOOK_TIMEOUT_MS = 12_000;
/** The person is choosing: as long as they may reasonably leave the dialog open. */
const TAKE_TIMEOUT_MS = 15 * 60_000;
/** The shell answers these from what it knows, or after it read one policy. */
const WORK_TIMEOUT_MS = 12_000;
const WORD_MAX = 200;

const word = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= WORD_MAX ? v : undefined);
const absentOrWord = (v: unknown): boolean => v === undefined || word(v) !== undefined;

function readContext(x: unknown): Context | null {
  if (!isRecord(x)) return null;
  const workspace = word(x.workspace), account = word(x.account), org = word(x.org), project = word(x.project);
  if (!workspace || !absentOrWord(x.account) || !absentOrWord(x.org) || !absentOrWord(x.project)) return null;
  return { workspace, ...(account ? { account } : {}), ...(org ? { org } : {}), ...(project ? { project } : {}) };
}

const isId = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
function readEntries(list: readonly unknown[], most: number, idMax: number): OtherPlace["entries"] {
  const entries: OtherPlace["entries"] = [];
  for (const e of list) {
    if (entries.length >= most) break;
    if (isRecord(e) && isId(e.id, idMax) && e.value !== undefined) entries.push({ id: e.id, value: e.value });
  }
  return entries;
}
const wholeCount = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 0);

function readPlace(x: unknown): OtherPlace | null {
  if (!isRecord(x) || !isRecord(x.label) || !Array.isArray(x.entries)) return null;
  const { kind, state } = x;
  if ((kind !== "personal" && kind !== "workspace" && kind !== "project") || (state !== "ready" && state !== "failed")) return null;
  const context = readContext(x.context);
  // The kind says how the place is drawn and opened, so it has to be the kind the context is.
  if (!context || kind !== (context.project ? "project" : context.account ? "workspace" : "personal")) return null;
  const cut = (v: unknown) => (typeof v === "string" && v.trim() ? v.slice(0, WORD_MAX) : undefined);
  const workspace = cut(x.label.workspace), project = cut(x.label.project), org = cut(x.label.org);
  if (!workspace) return null;
  const entries = state === "ready" ? readEntries(x.entries, PLACE_ENTRIES_MAX, PLACE_ENTRY_ID_MAX) : [];
  return { context, kind, label: { workspace, ...(project ? { project } : {}), ...(org ? { org } : {}) }, state, entries };
}

/** The `answer` of the shell's `places.read.result`, read strictly: a place that is not whole is dropped, and the lists are bounded. */
export function readPlacesAnswer(x: unknown): PlacesAnswer {
  if (!isRecord(x)) return { ok: false, reason: "failed" };
  if (x.ok !== true) return { ok: false, reason: x.reason === "hidden" || x.reason === "refused" ? x.reason : "failed" };
  if (!Array.isArray(x.places)) return { ok: false, reason: "failed" };
  const places = x.places.slice(0, PLACES_MAX).map(readPlace).filter((p) => p !== null);
  const more = wholeCount(x.more);
  return { ok: true, places, ...(more ? { more } : {}) };
}

const LOOK_REASONS = ["hidden", "refused", "gone", "failed"] as const;

/** The `answer` of the shell's `places.look.result`, read strictly and bounded. */
export function readLookAnswer(x: unknown): LookAnswer {
  if (!isRecord(x) || x.ok !== true) return { ok: false, reason: LOOK_REASONS.find((r) => isRecord(x) && x.reason === r) ?? "failed" };
  if (!Array.isArray(x.entries)) return { ok: false, reason: "failed" };
  const more = wholeCount(x.more);
  const large = (Array.isArray(x.large) ? x.large : []).filter((id): id is string => isId(id, LOOK_ENTRY_ID_MAX)).slice(0, LOOK_ENTRIES_MAX);
  return { ok: true, entries: readEntries(x.entries, LOOK_ENTRIES_MAX, LOOK_ENTRY_ID_MAX), ...(more ? { more } : {}), ...(large.length ? { large } : {}) };
}

const TAKE_REASONS = ["cancelled", "hidden", "refused", "nowhere", "failed"] as const;

/** The `answer` of the shell's `places.take.result`, read strictly. */
export function readTakeAnswer(x: unknown): TakeAnswer {
  if (isRecord(x) && x.ok === true) return { ok: true };
  return { ok: false, reason: TAKE_REASONS.find((r) => isRecord(x) && x.reason === r) ?? "failed" };
}

export function makePlaces(ask: (type: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<Record<string, unknown>>): MiniPlaces {
  const work = async (what: WorkAsk): Promise<boolean> => {
    try { return (await ask("work.move", { ...what }, WORK_TIMEOUT_MS)).ok === true; } catch { return false; }
  };
  return {
    canMove: () => work({ act: "may" }),
    move: ({ key, title }) => work({ act: "open", key, ...(title ? { title } : {}) }),
    follow: ({ key, title, within }) => work({ act: "follow", ...(key ? { key } : {}), ...(title ? { title } : {}), ...(within ? { within } : {}) }),
    async count() {
      try {
        const { count } = await ask("places.count", {}, COUNT_TIMEOUT_MS);
        return Number.isSafeInteger(count) && (count as number) > 0 ? (count as number) : 0;
      } catch { return 0; }
    },
    async read(room) {
      try { return readPlacesAnswer((await ask("places.read", { room }, READ_TIMEOUT_MS)).answer); } catch { return { ok: false, reason: "failed" }; }
    },
    async look(context, room) {
      try { return readLookAnswer((await ask("places.look", { context, room }, LOOK_TIMEOUT_MS)).answer); } catch { return { ok: false, reason: "failed" }; }
    },
    async take({ view, params, carries, withWords, what }) {
      try { return readTakeAnswer((await ask("places.take", { view, params, carries, ...(withWords ? { withWords } : {}), what }, TAKE_TIMEOUT_MS)).answer); } catch { return { ok: false, reason: "refused" }; }
    },
  };
}
