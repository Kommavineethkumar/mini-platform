// Puts the parts of "Sort into your apps" where they belong, and moves one or takes it back on a press. Everything runs as the
// person, through the apps' own actions, one after the other: two to-dos at once would write the same note. What an app answers with
// under `undo` is how one is taken back, as for any action of the launcher.
//
// Nothing is lost on the way: a part an app refuses is kept in Notes with the reason, and one that is moved is put in its new
// place only after it was taken out of the old one, or put back when the new one refuses. What goes to Notes is one note for the
// whole message, and each part of it can still be moved out by itself.
import * as MINI from "@mini/types/appIds";
import type { ActionInfo, InvokeResponse } from "@mini/types";
import { signal, type Signal } from "@preact/signals";
import { api, explain } from "../../api/client";
import { madeParams } from "../../state/madeThing";
import { undoOf } from "./barUndo";
import { askSort, ASK_WAIT_MS, type SortAnswer } from "./sortAsk";
import { NOTE_CREATE, PLACES, READ_KINDS, movesOf, offers, packed, placeFor, putOf, type SortKind, type SortPart } from "./sortRead";

export type SortState =
  /** The model is reading it. */
  | "reading"
  /** On its way to an app. */
  | "going"
  | "there"
  /** Taken back on a press. */
  | "back"
  /** An app needs the person's approval first. */
  | "waiting"
  /** Nowhere: not even Notes took it. */
  | "failed";
export interface SortRow {
  part: SortPart;
  /** Where it is, or where it was before it was taken back. */
  kind: SortKind;
  state: SortState;
  /** A short line about it in its place: "Tomorrow, 3:00 to 4:00 PM". */
  says: string;
  /** Why it is not where it was read to belong, or why a press did nothing. */
  why?: string;
  /** What opens it: its app, and the thing itself where the app can show one. */
  open?: { appId: string; params?: Record<string, unknown> };
  /** Its app gave no way to take it out again (it was there already, or others share it): that is done over there. */
  fixed?: true;
}
export interface SortSession {
  id: number;
  rows: Signal<SortRow[]>;
  /** Reading or putting; the presses of a row wait their turn. */
  busy: Signal<boolean>;
  /** About the whole of it: who read it, or that nobody could. */
  note: Signal<string>;
  undo(id: number): Promise<void>;
  /** Puts one back where it was. */
  redo(id: number): Promise<void>;
  /** `changed`: with a day and a time the person gave for it. */
  move(id: number, to: SortKind, changed?: SortPart): Promise<void>;
  undoAll(): Promise<void>;
  /** Stops waiting for the model: what it was reading goes to Notes. */
  skip(): void;
  /** Resolves once every part has its place. */
  done: Promise<void>;
}
/** The part of the host this needs; tests hand in their own. */
export interface SortHost { invoke: (r: { action: string; input: Record<string, unknown> }) => Promise<InvokeResponse> }
export interface SortDeps {
  find: (id: string) => ActionInfo | undefined;
  /** The Agent's app id when a model may read what is not clear; without it that goes to Notes unread. */
  agentId?: string;
  now?: () => number;
  host?: SortHost;
  ask?: typeof askSort;
}

const REMINDER_REMOVE = "platform.reminder.remove.v1", NOTE_UPDATE = "notes.update.v1", NOTE_DELETE = "notes.delete.v1";
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
type Back = { action: string; input: Record<string, unknown> };
type Ran = { ok: true; output: Record<string, unknown> } | { ok: false; why: string; waiting?: true };

/** The one note that holds what stays in Notes, part by part. */
interface Kept { id: string; updatedAt?: number; ids: number[] }

let seq = 0;
export function startSort(parts: readonly SortPart[], deps: SortDeps): SortSession {
  const { find, agentId } = deps, now = deps.now ?? Date.now, host: SortHost = deps.host ?? api, ask = deps.ask ?? askSort;
  const rows = signal<SortRow[]>([]), busy = signal(true), note = signal("");
  /** How to take each part back out of its app, by its id. */
  const backs = new Map<number, Back>();
  let kept: Kept | null = null;
  const rowOf = (id: number): SortRow | undefined => rows.peek().find((r) => r.part.id === id);
  const set = (id: number, change: Partial<SortRow>): void => { rows.value = rows.peek().map((r) => (r.part.id === id ? { ...r, ...change } : r)); };

  // One thing at a time, in the order it was pressed.
  let last: Promise<unknown> = Promise.resolve(), left = 0;
  const inTurn = <T>(does: () => Promise<T>): Promise<T> => {
    left++; busy.value = true;
    const p = last.then(does).finally(() => { if (--left === 0) busy.value = false; });
    last = p.catch(() => {});
    return p;
  };

  const run = async (action: string, input: Record<string, unknown>): Promise<Ran> => {
    try {
      const r = await host.invoke({ action, input });
      if (r.status === "ok") return { ok: true, output: isObj(r.output) ? r.output : {} };
      return r.status === "denied" ? { ok: false, why: r.error?.message ?? "It was not allowed." } : { ok: false, waiting: true, why: "It waits for your approval." };
    } catch (e) { return { ok: false, why: explain(e) }; }
  };

  // ------------------------------------------------ the note
  const textOf = (ids: readonly number[]): string => ids.map((id) => rowOf(id)?.part.text ?? "").filter(Boolean).join("\n\n");
  /** Writes the note as it is to be with these parts. The note is left alone once somebody else changed it. */
  const writeNote = async (ids: readonly number[]): Promise<Ran> => {
    const order = rows.peek().map((r) => r.part.id).filter((id) => ids.includes(id)), guard = kept?.updatedAt === undefined ? {} : { expectedUpdatedAt: kept.updatedAt };
    if (!kept) {
      if (!order.length) return { ok: true, output: {} };
      if (!offers("note", find)) return { ok: false, why: "Notes is not here to keep it." };
      const r = await run(NOTE_CREATE, { text: textOf(order) }), made = r.ok && isObj(r.output.note) ? r.output.note : null, id = r.ok ? str(r.output.id) || str(made?.id) : "";
      if (id) kept = { id, ids: order, ...(typeof made?.updatedAt === "number" ? { updatedAt: made.updatedAt } : {}) };
      return r;
    }
    const r = order.length ? await run(NOTE_UPDATE, { id: kept.id, text: textOf(order), ...guard }) : await run(NOTE_DELETE, { id: kept.id, ...guard });
    if (!r.ok) return r;
    if (!order.length) { kept = null; return r; }
    const saved = isObj(r.output.note) ? r.output.note : null;
    kept = { id: kept.id, ids: order, ...(typeof saved?.updatedAt === "number" ? { updatedAt: saved.updatedAt } : {}) };
    return r;
  };
  const toNotes = async (list: readonly { id: number; why?: string }[]): Promise<void> => {
    if (!list.length) return;
    for (const { id } of list) set(id, { kind: "note", state: "going", says: "", open: undefined, fixed: undefined });
    let r = await writeNote([...(kept?.ids ?? []), ...list.map((x) => x.id)]);
    // The note was changed or thrown away in the meantime: it stays as it is, and this starts another.
    if (!r.ok && !r.waiting && kept) { kept = null; r = await writeNote(list.map((x) => x.id)); }
    const notes = find(NOTE_CREATE)?.appId ?? "", open = kept ? { appId: notes, params: { noteId: kept.id } } : undefined;
    for (const { id, why } of list) set(id, r.ok ? { state: "there", why, open } : { state: r.waiting ? "waiting" : "failed", why: r.why });
  };

  // ------------------------------------------------ one part
  /** Puts it in a place other than Notes. Answers why not, or null once it is there. */
  const put = async (id: number, kind: SortKind): Promise<{ why: string; waiting?: true } | null> => {
    const row = rowOf(id), to = row && putOf(row.part, kind, find, now());
    if (!row) return { why: "" };
    if (!to) return { why: `${PLACES[kind].name} needs more than this says.` };
    set(id, { kind, state: "going", says: to.says, why: undefined, open: undefined, fixed: undefined });
    const r = await run(to.action.id, to.input);
    if (!r.ok) return r;
    const out = r.output;
    // Schedule answers in words when it added nothing. One that is there already is where it belongs, and is not this one's to take out.
    if (out.created === false) {
      const why = str(out.message) || "Nothing was added.";
      if (!/already/i.test(why)) return { why };
      backs.delete(id);
      set(id, { state: "there", why, fixed: true, open: openOf(to.action.appId, out) });
      return null;
    }
    const undo = undoOf(out);
    if (undo) backs.set(id, undo);
    else if (kind === "reminder" && str(out.id)) backs.set(id, { action: REMINDER_REMOVE, input: { id: str(out.id) } });
    else backs.delete(id);
    set(id, { state: "there", says: saysAfter(kind, out) || to.says, open: openOf(to.action.appId, out), ...(backs.has(id) ? {} : { fixed: true as const }) });
    return null;
  };
  /** Takes it out of where it is. Answers why it could not, or null. */
  const take = async (id: number): Promise<string | null> => {
    const row = rowOf(id);
    if (!row) return "";
    if (row.kind === "note") {
      if (!kept?.ids.includes(id)) return "That note is not here any more.";
      const r = await writeNote(kept.ids.filter((x) => x !== id));
      return r.ok ? null : r.why;
    }
    const back = backs.get(id), owner = find(PLACES[row.kind].action)?.appId, action = back && find(back.action);
    // Only the app that took it in takes it out, as for the launcher's own undo.
    if (!back || !action || action.appId !== owner || action.sideEffect === "external") return `Open ${PLACES[row.kind].name} to take it out there.`;
    const r = await run(back.action, back.input);
    if (!r.ok) return r.why;
    if (r.output.removed === false || r.output.deleted === false) return str(r.output.message) || "It was changed since, so it was left alone.";
    backs.delete(id);
    return null;
  };
  /** Where it goes, or Notes with the reason. */
  const place = async (id: number, kind: SortKind): Promise<void> => {
    if (kind === "note") { await toNotes([{ id }]); return; }
    const no = await put(id, kind);
    if (no?.waiting) set(id, { state: "waiting", why: no.why });
    else if (no) await toNotes([{ id, why: `Kept in Notes. ${no.why}` }]);
  };

  // ------------------------------------------------ the whole of it
  const stop = new AbortController();
  const fresh = (list: readonly SortPart[]): SortRow[] => list.map((part) => ({ part, kind: part.sure ? placeFor(part, find) : "note", state: part.sure ? "going" : "reading", says: "" }));
  const all = async (list: readonly SortPart[]): Promise<void> => {
    // Notes last and at once, so the note is written one time; a part that an app refuses joins it.
    const notes: { id: number; why?: string }[] = [];
    for (const p of list) {
      const kind = p.sure ? placeFor(p, find) : "note";
      if (kind === "note") { notes.push({ id: p.id }); continue; }
      const no = await put(p.id, kind);
      if (no?.waiting) set(p.id, { state: "waiting", why: no.why });
      else if (no) { set(p.id, { kind: "note", says: "" }); notes.push({ id: p.id, why: `Kept in Notes. ${no.why}` }); }
    }
    await toNotes(notes);
  };
  const unsure = parts.some((p) => !p.sure) && !!agentId;
  const start = unsure ? [...parts] : packed(parts);
  rows.value = fresh(start);
  const done = inTurn(async () => {
    if (!unsure || !agentId) { await all(start); return; }
    const kinds = READ_KINDS.filter((k) => offers(k, find));
    const wait = setTimeout(() => stop.abort(), ASK_WAIT_MS);
    const asked = ask(agentId, parts, kinds, now(), stop.signal).catch((): SortAnswer => ({ parts: [...parts], problem: "" }));
    // What was clear goes at once, while the model reads the rest.
    const sure = start.filter((p) => p.sure), first = all(sure);
    const gone = new Promise<SortAnswer>((ok) => { const no = () => ok({ parts: [...parts], problem: "" }); if (stop.signal.aborted) no(); else stop.signal.addEventListener("abort", no, { once: true }); });
    const answer = await Promise.race([asked, gone]);
    clearTimeout(wait);
    await first;
    // The parts that are in their app already keep their row; what was read takes the place of what it was read from.
    const old = new Map(rows.peek().map((x) => [x.part.id, x])), settled = new Set(sure.map((p) => p.id)), next = packed(answer.parts);
    rows.value = next.map((part) => old.get(part.id) && settled.has(part.id) ? (old.get(part.id) as SortRow) : { ...(fresh([part])[0] as SortRow), state: "going" as const });
    if ("problem" in answer) note.value = `What was not clear is in Notes. ${answer.problem}`.trim();
    else if (next.some((p) => p.sure && !settled.has(p.id))) note.value = `Read with AI (${answer.model}). Check what matters.`;
    await all(next.filter((p) => !settled.has(p.id)));
  });

  return {
    id: ++seq, rows, busy, note, done,
    skip: () => stop.abort(),
    undo: (id) => inTurn(async () => {
      if (rowOf(id)?.state !== "there") return;
      set(id, { why: undefined });
      const why = await take(id);
      set(id, why === null ? { state: "back", why: undefined } : { why });
    }),
    redo: (id) => inTurn(async () => { const row = rowOf(id); if (row && (row.state === "back" || row.state === "failed")) await place(id, row.kind); }),
    move: (id, to, changed) => inTurn(async () => {
      const row = rowOf(id);
      if (!row || (row.kind === to && row.state === "there") || !["there", "back", "failed"].includes(row.state)) return;
      const part = changed ?? row.part, was = row.kind;
      if (to !== "note" && !putOf(part, to, find, now())) { set(id, { why: `${PLACES[to].name} needs more than this says.` }); return; }
      if (row.state === "there") {
        const why = await take(id);
        if (why !== null) { set(id, { why: `It stays where it is. ${why}` }); return; }
      }
      set(id, { part, state: "back", why: undefined });
      if (to === "note") { await toNotes([{ id }]); return; }
      const no = await put(id, to);
      if (!no) return;
      if (no.waiting) { set(id, { state: "waiting", why: no.why }); return; }
      set(id, { part: row.part });
      await place(id, row.state === "there" ? was : "note");
      set(id, { why: `It stays where it was. ${no.why}` });
    }),
    undoAll: () => inTurn(async () => {
      for (const { part, state } of [...rows.peek()].reverse()) {
        if (state !== "there" || rowOf(part.id)?.kind === "note") continue;
        const why = await take(part.id);
        set(part.id, why === null ? { state: "back", why: undefined } : { why });
      }
      const inNote = rows.peek().filter((r) => r.kind === "note" && r.state === "there").map((r) => r.part.id);
      if (!inNote.length) return;
      const r = await writeNote([]);
      for (const id of inNote) set(id, r.ok ? { state: "back", why: undefined } : { why: r.why });
    }),
  };
}

/** Reminders and the like have no page of their own to show one on. */
const openOf = (appId: string, out: Record<string, unknown>): SortRow["open"] => {
  const params = madeParams(appId, out);
  return appId === MINI.platform ? undefined : { appId, ...(params ? { params } : {}) };
};

/** What the app itself says of it, where that is more than Mini knew: the amount in the app's currency and the day it counted. */
function saysAfter(kind: SortKind, out: Record<string, unknown>): string {
  if (kind === "spending" && isObj(out.entry)) {
    const { amount, currency, category } = out.entry;
    if (typeof amount !== "number" || typeof currency !== "string") return "";
    let money = `${amount} ${currency}`;
    try { money = new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount); } catch { /* the code as it is */ }
    return [money, str(category)].filter(Boolean).join(", ");
  }
  return "";
}

/** The places a row can go to now, the likeliest first. */
export const movesFor = (row: SortRow, find: SortDeps["find"], now = Date.now()): SortKind[] => movesOf(row.part, row.kind, find, now);

/** What was sorted last in this window, so it can still be moved or taken back after the launcher closed. In memory only. */
export const lastSort = signal<{ session: SortSession; at: number; workspace: string | null } | null>(null);
export const LAST_SORT_MS = 10 * 60_000;
