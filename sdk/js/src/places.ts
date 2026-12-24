// This app's own shared room in the person's other workspaces and projects (CONTRACT § 5, `places.count` and `places.read`).
//
//   if (await mini.places.count()) showButton();                       // is there anywhere else to look
//   const r = await mini.places.read("sessions");                      // on the person's press, never before it
//   if (r.ok) for (const p of r.places) draw(p.label, p.entries);      // open one with openView({ context: p.context })
//
// The shell answers only the apps and rooms on its own short list, and only for a view on screen. The entries were written by
// teammates or by another version of the app: check each value as you would anything from outside. Keep none of it.
import type { Context } from "@mini/types";
import { PLACE_ENTRIES_MAX, PLACE_ENTRY_ID_MAX, PLACES_MAX, type OtherPlace, type PlacesAnswer, type TakeAnswer, type TakeAsk } from "@mini/types/places";
import { isRecord } from "./protocol";

export type { OtherPlace, PlacesAnswer, TakeAnswer, TakeAsk, TakeWhat } from "@mini/types/places";
export { PLACES_HIDE } from "@mini/types/places";

export interface MiniPlaces {
  /** How many other places the person has; 0 for an older shell, a slow answer or an app the shell does not answer. Never throws. */
  count(): Promise<number>;
  /** This app's own shared room `room` in the person's other places, read once, by the person's press. Never throws. */
  read(room: string): Promise<PlacesAnswer>;
  /**
   * Take something of this app to another place, by the person's press: they choose the place in the shell's own dialog, and `view`
   * opens there with `params`. Nothing is written by this; the view asks before it adds anything. Never throws, and may wait minutes:
   * an older shell never answers, which reads as `refused` after 15 of them.
   */
  take(ask: TakeAsk): Promise<TakeAnswer>;
}

const COUNT_TIMEOUT_MS = 3000;
/** Longer than the shell gives itself for the whole reading (20 s), so its own answer always comes first. */
const READ_TIMEOUT_MS = 25_000;
/** The person is choosing: as long as they may reasonably leave the dialog open. */
const TAKE_TIMEOUT_MS = 15 * 60_000;
const WORD_MAX = 200;

const word = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= WORD_MAX ? v : undefined);
const absentOrWord = (v: unknown): boolean => v === undefined || word(v) !== undefined;

function readContext(x: unknown): Context | null {
  if (!isRecord(x)) return null;
  const workspace = word(x.workspace), account = word(x.account), org = word(x.org), project = word(x.project);
  if (!workspace || !absentOrWord(x.account) || !absentOrWord(x.org) || !absentOrWord(x.project)) return null;
  return { workspace, ...(account ? { account } : {}), ...(org ? { org } : {}), ...(project ? { project } : {}) };
}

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
  const entries: OtherPlace["entries"] = [];
  for (const e of state === "ready" ? x.entries : []) {
    if (entries.length >= PLACE_ENTRIES_MAX) break;
    if (isRecord(e) && typeof e.id === "string" && e.id && e.id.length <= PLACE_ENTRY_ID_MAX && e.value !== undefined) entries.push({ id: e.id, value: e.value });
  }
  return { context, kind, label: { workspace, ...(project ? { project } : {}), ...(org ? { org } : {}) }, state, entries };
}

/** The `answer` of the shell's `places.read.result`, read strictly: a place that is not whole is dropped, and the lists are bounded. */
export function readPlacesAnswer(x: unknown): PlacesAnswer {
  if (!isRecord(x)) return { ok: false, reason: "failed" };
  if (x.ok !== true) return { ok: false, reason: x.reason === "hidden" || x.reason === "refused" ? x.reason : "failed" };
  if (!Array.isArray(x.places)) return { ok: false, reason: "failed" };
  const places = x.places.slice(0, PLACES_MAX).map(readPlace).filter((p) => p !== null);
  const more = Number.isSafeInteger(x.more) && (x.more as number) > 0 ? (x.more as number) : 0;
  return { ok: true, places, ...(more ? { more } : {}) };
}

const TAKE_REASONS = ["cancelled", "hidden", "refused", "nowhere", "failed"] as const;

/** The `answer` of the shell's `places.take.result`, read strictly. */
export function readTakeAnswer(x: unknown): TakeAnswer {
  if (isRecord(x) && x.ok === true) return { ok: true };
  return { ok: false, reason: TAKE_REASONS.find((r) => isRecord(x) && x.reason === r) ?? "failed" };
}

export function makePlaces(ask: (type: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<Record<string, unknown>>): MiniPlaces {
  return {
    async count() {
      try {
        const { count } = await ask("places.count", {}, COUNT_TIMEOUT_MS);
        return Number.isSafeInteger(count) && (count as number) > 0 ? (count as number) : 0;
      } catch { return 0; }
    },
    async read(room) {
      try { return readPlacesAnswer((await ask("places.read", { room }, READ_TIMEOUT_MS)).answer); } catch { return { ok: false, reason: "failed" }; }
    },
    async take({ view, params, carries, what }) {
      try { return readTakeAnswer((await ask("places.take", { view, params, carries, what }, TAKE_TIMEOUT_MS)).answer); } catch { return { ok: false, reason: "refused" }; }
    },
  };
}
