// Passing paper: lend, give or copy a pane to someone (design hub top ten #6; docs/design/mini-vision/frontier.html#passing-paper,
// screen 92). Behind the Labs switch `labs.paper` (state/labs.ts). This is the first PR-sized step from BUILD.md's queue (row 4):
// a pure model of a pane-share record and the "What crossed" log, kept on this device. NOTHING IS SENT: there is no network here
// yet, and the UI says so. Lend, give and copy are three different promises:
//
//  - lend: the holder sees your live pane until you end the lend or its end time passes; they may edit only if `canEdit`. You keep it.
//  - give: ownership moves to the holder. You keep nothing, unless you asked for a copy as you gave it. It cannot be taken back,
//          only asked back (the holder's decision, once there is a network).
//  - copy: the holder gets a snapshot as it is now. Nothing stays linked, so ending or revoking never touches a copy.
//
// On this device (round two): a pane can also be passed to another Room. Then it really moves, with no network: the record
// carries `place` (the room's pane it went to) and `from` (the room it came from), and state/paperRooms*.ts do the moving.
// Passes to a person stay a preview.
//
// Round three, still on this device: a lend can also go to another window that is in no Room (`window`, holder `win:<id>`),
// and the side that passed a pane can ask for it back (`askedAt`). Only the holder's own press answers an ask: they give it
// back (a lend ends as given back; a give goes back to the room it came from, `givenBackAt` and `back`) or keep it for now
// (`keptAt`). Nothing is taken back without that press, except End lend by the owner, which ends a lend at once.
//
// Round four, still on this device: a give or a copy can go to such a window too (`window.params` carries the view as it was;
// `window.landedAt` says that window opened it, and only then does a give leave the window it came from). A browser tab takes a
// new window id on each reload, so `window.tab` names the tab in a way that lasts across its reloads, and the tab finds its
// lend again by it (`rebindWindow`). A give or a copy that has not opened there yet can be called off (`undoneAt`).
//
// Round eighteen, still on this device: a give with "Keep a copy for me" asks the app behind the pane for a real duplicate, as a
// Copy does. The holder gets the pane as it was; the giver's pane shows the duplicate (`keptAs` names it). That kept duplicate is
// the giver's own pane again, so it can be passed on; a kept copy that opens the same item cannot.
//
// Round thirty, still on this device: where the pane was being read goes with it (`reading`, fractions of how far its main
// scroller can move; @mini/types/viewPosition). The first time a window shows the passed pane it opens there
// (frame/paperPosition.ts). Only that position crosses, and only when the person left "Open it where I am reading" on.
//
// Everything above the "store" line is pure and tested in passingPaper.test.ts.
import { computed, signal } from "@preact/signals";
import { parseReadingSpot, type ReadingSpot } from "@mini/types/viewPosition";

export type PassMode = "lend" | "give" | "copy";
export const PASS_MODES: readonly PassMode[] = ["lend", "give", "copy"];

/**
 * Someone a pane can be passed to. `userId` is the organisation's id (state/sharedLayouts.ts `findPeople`), `local:<name>` for a
 * name typed in this preview, or `room:<roomId>` for a Room on this device.
 */
export interface Holder { userId: string; name: string }

export const ROOM_PREFIX = "room:";
/** A Room on this device as a holder. */
export const roomHolder = (room: { id: string; name: string }): Holder => ({ userId: ROOM_PREFIX + room.id, name: room.name });
export const isRoomHolder = (h: Pick<Holder, "userId">) => h.userId.startsWith(ROOM_PREFIX);
export const holderRoomId = (h: Pick<Holder, "userId">) => (isRoomHolder(h) ? h.userId.slice(ROOM_PREFIX.length) : null);
export const WINDOW_PREFIX = "win:";
/** Another window of this Mini, on this device, as a holder. */
export const windowHolder = (w: { windowId: string; name: string }): Holder => ({ userId: WINDOW_PREFIX + w.windowId, name: w.name });
export const isWindowHolder = (h: Pick<Holder, "userId">) => h.userId.startsWith(WINDOW_PREFIX);
export const holderWindowId = (h: Pick<Holder, "userId">) => (isWindowHolder(h) ? h.userId.slice(WINDOW_PREFIX.length) : null);

/**
 * On this device: the room's pane the pass put the pane in. `grew`: the room gained a column for it; `newDock`: the room had no
 * dock before. Both let taking it back leave the room as it was. `cleared`: it has been taken out of the room again.
 */
/**
 * `grew`: the room grew a column (or `newDock`, a dock) for it. `inserted`: that column went in beside a pane, inside the room,
 * so the panes after it moved one column along (round twenty-eight); taking it out moves them back.
 */
export interface PanePlace { roomId: string; key: string; appId: string; viewId: string; grew?: true; inserted?: true; newDock?: true; cleared?: true }
/**
 * On this device: the window a pass went to (a window in no Room). `tab`: that browser tab's own name, the same across its
 * reloads (its `windowId` is not). `from`, `fromTab`: the window that passed it, so a give leaves that window once it opens.
 * `params`: a give's or a copy's view as it was when it crossed (a lend follows its owner instead). `landedAt`: when that
 * window opened a give or a copy; from then on it is that window's own pane and is never opened there again.
 */
export interface WindowPlace { windowId: string; appId: string; viewId: string; tab?: string; from?: string; fromTab?: string; params?: unknown; landedAt?: number }
/** On this device: where the pane came from. `roomId` and `key` only when it was in a room (a lend then follows that pane). */
export interface PaneFrom { name: string; roomId?: string; key?: string }

/** The pane as it was when it crossed: enough to name it in the log. `params` is kept only for a copy (its snapshot). */
export interface PaneRef { key: string; appId: string; viewId: string; title: string }

export interface PaneSnapshot { title: string; params?: unknown; at: number }

/** One pane-share record. */
export interface PanePass {
  id: string;
  mode: PassMode;
  pane: PaneRef;
  holder: Holder;
  /** Lend: whether the holder may edit. Give and copy: always true (it is theirs). */
  canEdit: boolean;
  at: number;
  /** Lend only: when the lend ends by itself. Absent: until you end it. */
  until?: number;
  /** Lend only: when you ended it. Never set on a give or a copy. */
  revokedAt?: number;
  /** Give only: you asked to keep a copy for yourself. */
  keptCopy?: boolean;
  /** Give only, with `keptCopy`: the name of the duplicate the app made for you to keep. Absent: your copy opens the same item. */
  keptAs?: string;
  /** Copy only (and a give's kept copy): the pane as it was. Revoking never touches it. */
  snapshot?: PaneSnapshot;
  /** Lend only: the holder gave it back (with `revokedAt`), rather than you ending it. */
  returned?: true;
  /**
   * Give: undone at once from its notice, on this device. A give that is undone never happened for the holder. Copy: called off
   * before the window it went to opened it.
   */
  undoneAt?: number;
  /** On this device: where it went, and where it came from. */
  place?: PanePlace;
  from?: PaneFrom;
  /** On this device: the window it went to, in place of a room. */
  window?: WindowPlace;
  /** On this device: when the side that passed it asked for it back (a lend or a give). */
  askedAt?: number;
  /** When the holder answered the last ask with "Keep it for now". */
  keptAt?: number;
  /** Give only: when the holder gave it back on an ask, and where in the room it came from it went. */
  givenBackAt?: number;
  back?: PanePlace;
  /** On this device only: where the pane was being read when it crossed, so it opens there. Absent: it opens at its top. */
  reading?: ReadingSpot;
}

export type EndReason = "ended" | "expired" | "returned" | "undone";
const END_REASONS: readonly EndReason[] = ["ended", "expired", "returned", "undone"];

/** One line of "What crossed": what, to whom, how, when, and when it ended. */
export interface CrossedEntry {
  id: string;
  passId: string;
  what: string;
  to: string;
  mode: PassMode;
  canEdit: boolean;
  at: number;
  endedAt?: number;
  ended?: EndReason;
}

export interface PaperState { passes: PanePass[]; log: CrossedEntry[] }

export const emptyPaper = (): PaperState => ({ passes: [], log: [] });

// ---------------------------------------------------------------- caps
export const MAX_PASSES = 200;
export const MAX_LOG = 500;
export const MAX_TEXT = 200;
/** A copy's snapshot keeps the pane's view params only while they are small; otherwise only its title. */
export const MAX_SNAPSHOT_BYTES = 8 * 1024;

const clip = (s: string, n = MAX_TEXT) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------------------------------------------------------------- reading a record
/** Whether the holder can still see it at `now`. A lend ends when revoked or at its end time; a give or a copy does not end. */
export function holderSees(p: PanePass, now: number): boolean {
  if (p.mode === "copy") return p.undoneAt === undefined || p.undoneAt > now;
  if (p.mode === "give") return (p.undoneAt === undefined || p.undoneAt > now) && (p.givenBackAt === undefined || p.givenBackAt > now);
  if (p.mode !== "lend") return true;
  if (p.revokedAt !== undefined && p.revokedAt <= now) return false;
  return p.until === undefined || now < p.until;
}

/** Whether the holder may edit at `now`: a lend only while it lasts and only with `canEdit`; a give or a copy is theirs. */
export function holderMayEdit(p: PanePass, now: number): boolean {
  if (p.mode !== "lend") return holderSees(p, now);
  return p.canEdit && holderSees(p, now);
}

/** What the giver keeps: the pane (lend, copy), a copy (a give with `keptCopy`), or nothing (a give). */
export function giverKeeps(p: PanePass): "pane" | "copy" | "nothing" {
  if (p.mode !== "give") return "pane";
  return p.keptCopy ? "copy" : "nothing";
}

/** An active lend: one that "End lend" can end. */
export const isActiveLend = (p: PanePass, now: number) => p.mode === "lend" && holderSees(p, now);

/** When a lend ended, and why. Undefined while it lasts, and always for a give or a copy. */
export function lendEnd(p: PanePass, now: number): { at: number; why: EndReason } | undefined {
  if (p.mode !== "lend") return undefined;
  const r = p.revokedAt, u = p.until;
  if (r !== undefined && (u === undefined || r <= u) && r <= now) return { at: r, why: p.returned ? "returned" : "ended" };
  if (u !== undefined && u <= now) return { at: u, why: "expired" };
  return undefined;
}

/** On this device: the pass still puts the pane in its room (a lend that lasts, a give not undone, a copy). */
export function placedLive(p: PanePass, now: number): boolean {
  return !!p.place && holderSees(p, now);
}

/** A give or a copy to another window that the window has not opened yet (it waits for room there, or for the window). */
export function onItsWay(p: PanePass, now: number): boolean {
  return p.mode !== "lend" && !!p.window && p.window.landedAt === undefined && holderSees(p, now);
}

/** Whether the pass went somewhere on this device (a room or a window), so an ask for it back can reach the holder. */
export const onDevice = (p: PanePass) => !!(p.place || p.window);

/** An ask for it back that the holder has not answered yet, while they still have it. */
export function askPending(p: PanePass, now: number): boolean {
  return p.askedAt !== undefined && (p.keptAt === undefined || p.keptAt < p.askedAt) && holderSees(p, now);
}

/**
 * Whether "Ask for it back" can be offered: a pass on this device that the holder still has, with no ask waiting. A copy is
 * theirs and never asked back; a give only when it came from a room, so it has somewhere to go back to.
 */
export function canAskBack(p: PanePass, now: number): boolean {
  if (!onDevice(p) || p.mode === "copy" || !holderSees(p, now) || askPending(p, now)) return false;
  return p.mode === "lend" || !!p.from?.roomId;
}

// ---------------------------------------------------------------- passing
export interface PassInput {
  pane: PaneRef;
  mode: PassMode;
  holder: Holder;
  /** Lend only; ignored for give and copy. */
  canEdit?: boolean;
  /** Lend only: an end time, after `now`. */
  until?: number;
  /** Give only: keep a copy for yourself. */
  keepCopy?: boolean;
  /** Give only, with `keepCopy`: the duplicate the app made for the giver (its name and the view params that open it). */
  keptAs?: { title: string; params?: unknown };
  /** The pane's view params, for a copy's snapshot (and a give's kept copy). */
  params?: unknown;
  /** On this device: the room's pane it goes to (state/paperRooms.ts `placeInRoom`), and the room it comes from. */
  place?: PanePlace;
  from?: PaneFrom;
  /** On this device: the window it goes to (a give's or a copy's view as it is now goes with it, from `params`). */
  window?: WindowPlace;
  /** On this device: where the pane was being read (`view.position`'s answer). Kept only for a pass to a room or a window. */
  reading?: unknown;
}

export type PassResult = { ok: true; state: PaperState; pass: PanePass } | { ok: false; state: PaperState; message: string };

/** Plain JSON of view params up to `MAX_SNAPSHOT_BYTES`, else undefined. */
function smallParams(params: unknown): unknown {
  if (params === undefined || params === null) return undefined;
  let text: string | undefined;
  try { text = JSON.stringify(params); } catch { text = undefined; }
  if (text === undefined || text.length > MAX_SNAPSHOT_BYTES) return undefined;
  return JSON.parse(text) as unknown;
}

function snapshotOf(title: string, params: unknown, at: number): PaneSnapshot {
  const kept = smallParams(params);
  return kept === undefined ? { title, at } : { title, params: kept, at };
}

/**
 * The pane's current standing: an active lend of it, or a give that took it away. A give that left you a real duplicate
 * (`keptAs`) took nothing from the pane: it shows your own copy now.
 */
export function paneStanding(s: PaperState, key: string, now: number): { lend?: PanePass; given?: PanePass } {
  const mine = s.passes.filter((p) => p.pane.key === key);
  return { lend: mine.find((p) => isActiveLend(p, now)), given: mine.find((p) => p.mode === "give" && !p.keptAs && holderSees(p, now)) };
}

/** Pass a pane. A pane that is lent must be taken back before it is lent or given again; a pane you gave away is no longer yours to pass. */
export function passPane(s: PaperState, input: PassInput, now: number, newId: () => string): PassResult {
  const fail = (message: string): PassResult => ({ ok: false, state: s, message });
  if (!PASS_MODES.includes(input.mode)) return fail("Pick Lend, Give or Copy.");
  const name = input.holder?.name?.trim();
  if (!input.holder?.userId || !name) return fail("Pick someone to pass it to.");
  if (!input.pane?.key) return fail("There is no pane to pass.");
  const { lend, given } = paneStanding(s, input.pane.key, now);
  if (given) return fail(`You gave this pane to ${given.holder.name}. It is theirs now.`);
  if (lend && input.mode !== "copy") return fail(`Already lent to ${lend.holder.name}. End the lend first.`);
  if (input.mode === "lend" && input.until !== undefined && !(input.until > now)) return fail("The end time has to be later than now.");
  const win = cleanWindow(input.window);
  if (input.window && !win) return fail("That window is no longer open.");
  if (win) {
    delete win.landedAt;
    delete win.params;
    const kept = input.mode === "lend" ? undefined : smallParams(input.params);
    if (kept !== undefined) win.params = kept;
  }

  const title = clip(input.pane.title.trim() || "Untitled pane");
  const pass: PanePass = {
    id: newId(),
    mode: input.mode,
    pane: { key: clip(input.pane.key), appId: clip(input.pane.appId), viewId: clip(input.pane.viewId), title },
    holder: { userId: clip(input.holder.userId), name: clip(name, 120) },
    canEdit: input.mode === "lend" ? input.canEdit === true : true,
    at: now,
  };
  if (input.mode === "lend" && input.until !== undefined) pass.until = input.until;
  if (input.mode === "give" && input.keepCopy) {
    pass.keptCopy = true;
    const keptAs = input.keptAs?.title?.trim();
    if (keptAs) { pass.keptAs = clip(keptAs); pass.snapshot = snapshotOf(pass.keptAs, input.keptAs?.params, now); }
    else pass.snapshot = snapshotOf(title, input.params, now);
  }
  if (input.mode === "copy") pass.snapshot = snapshotOf(title, input.params, now);
  const place = cleanPlace(input.place), from = cleanFrom(input.from);
  if (place) pass.place = place;
  if (from) pass.from = from;
  if (win) pass.window = win;
  const reading = pass.place || pass.window ? parseReadingSpot(input.reading) : null;
  if (reading) pass.reading = reading;
  const entry: CrossedEntry = { id: newId(), passId: pass.id, what: title, to: pass.holder.name, mode: pass.mode, canEdit: pass.canEdit, at: now };
  return { ok: true, pass, state: capped({ passes: [...s.passes, pass], log: [entry, ...s.log] }, now) };
}

function cleanPlace(v: unknown): PanePlace | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (!str(o.roomId) || !str(o.key) || !str(o.appId) || !str(o.viewId)) return undefined;
  const p: PanePlace = { roomId: clip(o.roomId), key: clip(o.key), appId: clip(o.appId), viewId: clip(o.viewId) };
  if (o.grew === true) p.grew = true;
  if (o.inserted === true && p.grew) p.inserted = true;
  if (o.newDock === true) p.newDock = true;
  if (o.cleared === true) p.cleared = true;
  return p;
}
function cleanWindow(v: unknown): WindowPlace | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (!str(o.windowId) || !str(o.appId) || !str(o.viewId)) return undefined;
  const w: WindowPlace = { windowId: clip(o.windowId, 80), appId: clip(o.appId), viewId: clip(o.viewId) };
  if (str(o.tab)) w.tab = clip(o.tab, 80);
  if (str(o.from)) w.from = clip(o.from, 80);
  if (str(o.fromTab)) w.fromTab = clip(o.fromTab, 80);
  const params = smallParams(o.params);
  if (params !== undefined) w.params = params;
  if (num(o.landedAt)) w.landedAt = o.landedAt;
  return w;
}
function cleanFrom(v: unknown): PaneFrom | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (!str(o.name)) return undefined;
  const f: PaneFrom = { name: clip(o.name, 120) };
  if (str(o.roomId) && str(o.key)) { f.roomId = clip(o.roomId); f.key = clip(o.key); }
  return f;
}

export type RevokeResult = { changed: true; state: PaperState } | { changed: false; state: PaperState; message: string };

/**
 * End a lend: you end it (`by` "owner"), or the holder gives it back ("holder", on this device). A give or a copy cannot be
 * revoked: the state comes back untouched (the same object).
 */
export function revoke(s: PaperState, passId: string, now: number, by: "owner" | "holder" = "owner"): RevokeResult {
  const p = s.passes.find((x) => x.id === passId);
  if (!p) return { changed: false, state: s, message: "That pass is no longer on record." };
  if (p.mode === "copy") return { changed: false, state: s, message: `A copy is ${p.holder.name}'s own. Nothing stays linked, so it cannot be taken back.` };
  if (p.mode === "give") return { changed: false, state: s, message: `You gave it to ${p.holder.name}. Only they can hand it back.` };
  if (!holderSees(p, now)) return { changed: false, state: s, message: "That lend has already ended." };
  const why: EndReason = by === "holder" ? "returned" : "ended";
  const passes = s.passes.map((x) => (x.id === passId ? { ...x, revokedAt: now, ...(by === "holder" ? { returned: true as const } : {}) } : x));
  const log = s.log.map((e) => (e.passId === passId && e.endedAt === undefined ? { ...e, endedAt: now, ended: why } : e));
  return { changed: true, state: { passes, log } };
}

/**
 * Undo a give on this device (its notice's Undo, or "Call it off" while it is on its way to a window). Only once. A copy can be
 * called off only while it is on its way to a window; once it opened there it is theirs.
 */
export function undoGive(s: PaperState, passId: string, now: number): RevokeResult {
  const p = s.passes.find((x) => x.id === passId);
  if (!p || p.mode === "lend") return { changed: false, state: s, message: "There is no give to undo." };
  if (p.undoneAt !== undefined) return { changed: false, state: s, message: p.mode === "copy" ? "That copy was already called off." : "That give was already undone." };
  if (p.mode === "copy" && !onItsWay(p, now)) return { changed: false, state: s, message: p.window ? `It already opened in ${p.holder.name}. It is theirs now.` : "A copy is theirs. It cannot be undone." };
  const passes = s.passes.map((x) => (x.id === passId ? { ...x, undoneAt: now } : x));
  const log = s.log.map((e) => (e.passId === passId && e.endedAt === undefined ? { ...e, endedAt: now, ended: "undone" as const } : e));
  return { changed: true, state: { passes, log } };
}

/**
 * Undo a copy on this device, from its notice (round fourteen: a copy the app duplicated has Undo there). The copy's pane leaves
 * the room or window it went to; what the app made stays (deleting it is a second press, `frame/paperDuplicate.ts`). Only once.
 */
export function undoCopy(s: PaperState, passId: string, now: number): RevokeResult {
  const p = s.passes.find((x) => x.id === passId);
  if (p?.mode !== "copy") return { changed: false, state: s, message: "There is no copy to undo." };
  if (p.undoneAt !== undefined) return { changed: false, state: s, message: "That copy was already taken back." };
  if (!onDevice(p)) return { changed: false, state: s, message: "Nothing of that copy is on this device." };
  const passes = s.passes.map((x) => (x.id === passId ? { ...x, undoneAt: now } : x));
  const log = s.log.map((e) => (e.passId === passId && e.endedAt === undefined ? { ...e, endedAt: now, ended: "undone" as const } : e));
  return { changed: true, state: { passes, log } };
}

/** Ask for it back (the side that passed it, on this device). Changes nothing for the holder until they answer. */
export function askBack(s: PaperState, passId: string, now: number): RevokeResult {
  const p = s.passes.find((x) => x.id === passId);
  if (!p) return { changed: false, state: s, message: "That pass is no longer on record." };
  if (p.mode === "copy") return { changed: false, state: s, message: `A copy is ${p.holder.name}'s own. Nothing stays linked, so it cannot be asked back.` };
  if (!onDevice(p)) return { changed: false, state: s, message: "Asking a person for it back needs a network. Nothing was sent." };
  if (!holderSees(p, now)) return { changed: false, state: s, message: `${p.holder.name} no longer has it.` };
  if (askPending(p, now)) return { changed: false, state: s, message: `You already asked ${p.holder.name}. It is their answer now.` };
  if (p.mode === "give" && !p.from?.roomId) return { changed: false, state: s, message: "It came from no room, so there is nowhere for it to go back to." };
  return { changed: true, state: { ...s, passes: s.passes.map((x) => (x.id === passId ? { ...x, askedAt: now } : x)) } };
}

/** The holder keeps it for now: the ask is answered, and nothing moves. The owner can still end a lend, or ask again. */
export function keepIt(s: PaperState, passId: string, now: number): RevokeResult {
  const p = s.passes.find((x) => x.id === passId);
  if (!p || !askPending(p, now)) return { changed: false, state: s, message: "Nobody is asking for it back." };
  return { changed: true, state: { ...s, passes: s.passes.map((x) => (x.id === passId ? { ...x, keptAt: now } : x)) } };
}

/** The holder of a give gives it back (on this device), to `back` in the room it came from. Only a give they still have. */
export function returnGive(s: PaperState, passId: string, now: number, back: PanePlace): RevokeResult {
  const p = s.passes.find((x) => x.id === passId);
  if (p?.mode !== "give") return { changed: false, state: s, message: "There is no give to hand back." };
  if (!holderSees(p, now)) return { changed: false, state: s, message: "That pane has already gone back." };
  const place = cleanPlace(back);
  if (!place) return { changed: false, state: s, message: "There is nowhere for it to go back to." };
  const passes = s.passes.map((x) => (x.id === passId ? { ...x, givenBackAt: now, back: place } : x));
  const log = s.log.map((e) => (e.passId === passId && e.endedAt === undefined ? { ...e, endedAt: now, ended: "returned" as const } : e));
  return { changed: true, state: { passes, log } };
}

/** The window a pass went to opened it (a give or a copy). The same object when there is nothing to mark. */
export function markLanded(s: PaperState, passId: string, now: number): PaperState {
  const p = s.passes.find((x) => x.id === passId);
  if (!p?.window || p.mode === "lend" || p.window.landedAt !== undefined || !holderSees(p, now)) return s;
  return { ...s, passes: s.passes.map((x) => (x.id === passId ? { ...x, window: { ...p.window!, landedAt: now } } : x)) };
}

/**
 * A browser tab found its pass again after a reload under a new window id: the record now names that id (and the holder with
 * it), so the owner's side and later checks see the tab as it is now. The same object when nothing changes.
 */
export function rebindWindow(s: PaperState, passId: string, windowId: string): PaperState {
  const p = s.passes.find((x) => x.id === passId);
  if (!p?.window || !windowId || p.window.windowId === windowId) return s;
  const id = clip(windowId, 80);
  const holder = isWindowHolder(p.holder) ? { ...p.holder, userId: clip(WINDOW_PREFIX + id) } : p.holder;
  return { ...s, passes: s.passes.map((x) => (x.id === passId ? { ...x, holder, window: { ...p.window!, windowId: id } } : x)) };
}

/**
 * A column went into (`delta` 1) or out of (-1) a room inside it: every column key the record keeps for that room at or after
 * column `from` moves by `delta`, so each pass still names the pane it means (where it went, where a give went back to, and
 * where a lend from that room is followed). `except`: the pass that made the change. The same object when nothing moves.
 */
export function shiftRoomKeys(s: PaperState, roomId: string, from: number, delta: 1 | -1, except?: string): PaperState {
  const move = (key: string): string => {
    const m = /^c(\d)$/.exec(key);
    if (!m) return key;
    const n = Number(m[1]);
    return n >= from ? `c${Math.max(0, n + delta)}` : key;
  };
  let changed = false;
  const passes = s.passes.map((p) => {
    if (p.id === except) return p;
    let q = p;
    if (p.place?.roomId === roomId && move(p.place.key) !== p.place.key) q = { ...q, place: { ...p.place, key: move(p.place.key) } };
    if (p.back?.roomId === roomId && move(p.back.key) !== p.back.key) q = { ...q, back: { ...p.back, key: move(p.back.key) } };
    if (p.from?.roomId === roomId && p.from.key && move(p.from.key) !== p.from.key) q = { ...q, from: { ...p.from, key: move(p.from.key) } };
    if (q !== p) changed = true;
    return q;
  });
  return changed ? { ...s, passes } : s;
}

/** Mark a pass's pane as taken out of its room again. The same object when there is nothing to mark. */
export function markCleared(s: PaperState, passId: string): PaperState {
  const p = s.passes.find((x) => x.id === passId);
  if (!p?.place || p.place.cleared) return s;
  return { ...s, passes: s.passes.map((x) => (x.id === passId ? { ...x, place: { ...p.place!, cleared: true as const } } : x)) };
}

/** Close the log lines of lends whose end time has passed. Returns the same object when nothing changed. */
export function sweep(s: PaperState, now: number): PaperState {
  let changed = false;
  const byId = new Map(s.passes.map((p) => [p.id, p]));
  const log = s.log.map((e) => {
    if (e.endedAt !== undefined || e.mode !== "lend") return e;
    const p = byId.get(e.passId);
    const end = p && lendEnd(p, now);
    if (!end) return e;
    changed = true;
    return { ...e, endedAt: end.at, ended: end.why };
  });
  return changed ? { ...s, log } : s;
}

/**
 * Keep within the caps. Records that still matter (an active lend, any give, any copy) are kept before ended lends; the log drops
 * its oldest ended lines first. A record and its log line go together where they can.
 */
export function capped(s: PaperState, now: number): PaperState {
  let passes = s.passes;
  if (passes.length > MAX_PASSES) {
    const over = passes.length - MAX_PASSES;
    const ended = passes.filter((p) => p.mode !== "copy" && !holderSees(p, now)).sort((a, b) => a.at - b.at).slice(0, over).map((p) => p.id);
    const drop = new Set(ended);
    if (drop.size < over) for (const p of [...passes].sort((a, b) => a.at - b.at)) { if (drop.size >= over) break; if (!isActiveLend(p, now)) drop.add(p.id); }
    passes = passes.filter((p) => !drop.has(p.id));
  }
  let log = s.log;
  if (log.length > MAX_LOG) {
    const over = log.length - MAX_LOG;
    const oldestEnded = log.map((e, i) => ({ e, i })).filter(({ e }) => e.endedAt !== undefined || e.mode !== "lend").sort((a, b) => a.e.at - b.e.at).slice(0, over).map(({ i }) => i);
    const drop = new Set(oldestEnded);
    log = log.filter((_, i) => !drop.has(i));
    if (log.length > MAX_LOG) log = log.slice(0, MAX_LOG);
  }
  return passes === s.passes && log === s.log ? s : { passes, log };
}

// ---------------------------------------------------------------- the words
export const MODE_WORDS: Record<PassMode, { label: string; verb: string; means: string }> = {
  lend: { label: "Lend", verb: "Lent", means: "They see your live pane. You keep it and can end the lend at any time." },
  give: { label: "Give", verb: "Gave", means: "The pane becomes theirs. You keep nothing unless you keep a copy." },
  copy: { label: "Copy", verb: "Sent a copy of", means: "They get their own copy as it is now. Nothing stays linked. In a room or window here, an app that can makes a duplicate; others open the same item." },
};

/** One log line as a sentence, e.g. "Lent Venue shortlist to Priya Nair, may edit". */
export function entryText(e: CrossedEntry): string {
  const tail = e.mode === "lend" ? (e.canEdit ? ", may edit" : ", view only") : "";
  return `${MODE_WORDS[e.mode].verb} ${e.what} to ${e.to}${tail}`;
}

// ---------------------------------------------------------------- serialisation
export const PAPER_VERSION = 1;

export function serialisePaper(s: PaperState): string {
  return JSON.stringify({ v: PAPER_VERSION, passes: s.passes, log: s.log });
}

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const mode = (v: unknown): v is PassMode => typeof v === "string" && (PASS_MODES as readonly string[]).includes(v);

function readPass(v: unknown): PanePass | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const pane = o.pane as Record<string, unknown> | undefined, holder = o.holder as Record<string, unknown> | undefined;
  if (!str(o.id) || !mode(o.mode) || !num(o.at) || !pane || !holder) return null;
  if (!str(pane.key) || !str(pane.appId) || !str(pane.viewId) || typeof pane.title !== "string" || !str(holder.userId) || !str(holder.name)) return null;
  const p: PanePass = {
    id: o.id, mode: o.mode, at: o.at,
    pane: { key: clip(pane.key), appId: clip(pane.appId), viewId: clip(pane.viewId), title: clip(pane.title) },
    holder: { userId: clip(holder.userId), name: clip(holder.name, 120) },
    canEdit: o.mode === "lend" ? o.canEdit === true : true,
  };
  if (o.mode === "lend") { if (num(o.until)) p.until = o.until; if (num(o.revokedAt)) { p.revokedAt = o.revokedAt; if (o.returned === true) p.returned = true; } }
  if (o.mode === "give" && o.keptCopy === true) { p.keptCopy = true; if (str(o.keptAs)) p.keptAs = clip(o.keptAs); }
  if (o.mode !== "lend" && num(o.undoneAt)) p.undoneAt = o.undoneAt;
  const place = cleanPlace(o.place), from = cleanFrom(o.from);
  if (place) p.place = place;
  if (from) p.from = from;
  const w = cleanWindow(o.window);
  if (w) { if (o.mode === "lend") { delete w.params; delete w.landedAt; } p.window = w; }
  if (o.mode !== "copy" && num(o.askedAt)) { p.askedAt = o.askedAt; if (num(o.keptAt)) p.keptAt = o.keptAt; }
  if (o.mode === "give" && num(o.givenBackAt)) { const b = cleanPlace(o.back); if (b) { p.givenBackAt = o.givenBackAt; p.back = b; } }
  if ((o.mode === "copy" || p.keptCopy) && o.snapshot && typeof o.snapshot === "object") {
    const sn = o.snapshot as Record<string, unknown>;
    p.snapshot = snapshotOf(typeof sn.title === "string" ? clip(sn.title) : p.pane.title, sn.params, num(sn.at) ? sn.at : p.at);
  }
  const reading = p.place || p.window ? parseReadingSpot(o.reading) : null;
  if (reading) p.reading = reading;
  return p;
}

function readEntry(v: unknown): CrossedEntry | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!str(o.id) || !str(o.passId) || typeof o.what !== "string" || !str(o.to) || !mode(o.mode) || !num(o.at)) return null;
  const e: CrossedEntry = { id: o.id, passId: o.passId, what: clip(o.what), to: clip(o.to, 120), mode: o.mode, canEdit: o.mode === "lend" ? o.canEdit === true : true, at: o.at };
  if (num(o.endedAt) && (END_REASONS as readonly unknown[]).includes(o.ended)) { e.endedAt = o.endedAt; e.ended = o.ended as EndReason; }
  return e;
}

/** Read stored state. Anything malformed is dropped line by line; an unreadable or newer value reads as empty. */
export function parsePaper(raw: string | null | undefined, now = Date.now()): PaperState {
  if (!raw) return emptyPaper();
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return emptyPaper(); }
  if (!v || typeof v !== "object" || (v as { v?: unknown }).v !== PAPER_VERSION) return emptyPaper();
  const o = v as { passes?: unknown; log?: unknown };
  const passes = (Array.isArray(o.passes) ? o.passes : []).map(readPass).filter((p): p is PanePass => !!p);
  const log = (Array.isArray(o.log) ? o.log : []).map(readEntry).filter((e): e is CrossedEntry => !!e);
  const seen = new Set<string>();
  const uniq = passes.filter((p) => { if (seen.has(p.id)) return false; seen.add(p.id); return true; });
  return capped({ passes: uniq, log }, now);
}

// ================================================================ store (signals, on this device only)
export const PAPER_KEY = "mini.passingPaper.v1";

function load(): PaperState {
  try { return parsePaper(globalThis.localStorage?.getItem(PAPER_KEY)); } catch { return emptyPaper(); }
}
function persist(s: PaperState): void {
  try { globalThis.localStorage?.setItem(PAPER_KEY, serialisePaper(s)); } catch { /* storage full or blocked: the record stays in memory */ }
}

export const paper = signal<PaperState>(load());
// Another window of this Mini recorded a pass (or ended one): follow it, so a lend ended there ends here at once.
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === PAPER_KEY) paper.value = load(); });
/** The pane the "Pass this pane…" dialog is about, or null. */
/** `to`: a Room picked before the dialog opened (a pane dropped on that Room in the sidebar, frame/paperDrop.ts); still only picked. */
export const passDialogFor = signal<{ pane: PaneRef; params?: unknown; to?: { roomId: string } } | null>(null);
/** Whether the "What crossed" panel is open. */
export const crossedOpen = signal(false);
/** Ticks while "What crossed" is open, so a lend's end time shows as it passes. */
export const paperNow = signal(Date.now());

/** The record as of `paperNow`: lends past their end time closed in the log. The log is newest first. */
export const paperView = computed(() => sweep(paper.value, paperNow.value));

let seq = 0;
const newId = () => `pp_${Date.now().toString(36)}_${(++seq).toString(36)}`;

function commit(s: PaperState): void {
  if (s === paper.peek()) return;
  paper.value = s;
  persist(s);
}

/** Record a pass on this device. Nothing is sent. */
export function recordPass(input: PassInput, now = Date.now()): PassResult {
  const r = passPane(sweep(paper.peek(), now), input, now, newId);
  if (r.ok) commit(r.state);
  return r;
}

/** "End lend". A give or a copy is left as it is. */
export function endLend(passId: string, now = Date.now()): RevokeResult {
  const r = revoke(sweep(paper.peek(), now), passId, now);
  if (r.changed) commit(r.state);
  return r;
}

/** The holder gives a lend back (on this device: the band's "Give it back"). */
export function giveBack(passId: string, now = Date.now()): RevokeResult {
  const r = revoke(sweep(paper.peek(), now), passId, now, "holder");
  if (r.changed) commit(r.state);
  return r;
}

/** Undo a give (its notice's Undo, on this device). */
export function undoGiven(passId: string, now = Date.now()): RevokeResult {
  const r = undoGive(paper.peek(), passId, now);
  if (r.changed) commit(r.state);
  return r;
}

/** A copy's notice's Undo, on this device: the copy's pane leaves where it went. */
export function undoCopied(passId: string, now = Date.now()): RevokeResult {
  const r = undoCopy(paper.peek(), passId, now);
  if (r.changed) commit(r.state);
  return r;
}

/** Write lends that reached their end time as ended (the log keeps why). Nothing is written when none did. */
export function settlePaper(now = Date.now()): void { commit(sweep(paper.peek(), now)); }

/** The window a give or a copy went to opened it. */
export function landPass(passId: string, now = Date.now()): void { commit(markLanded(paper.peek(), passId, now)); }

/** A browser tab found its pass again after a reload: the record follows its new window id. */
export function rebindPass(passId: string, windowId: string): void { commit(rebindWindow(paper.peek(), passId, windowId)); }

/** Record that a pass's pane is out of its room again. */
export function clearPlace(passId: string): void { commit(markCleared(paper.peek(), passId)); }

/** A column went into or out of a room inside it: the record's keys for that room follow their panes (`shiftRoomKeys`). */
export function shiftPlaces(roomId: string, from: number, delta: 1 | -1, except?: string): void { commit(shiftRoomKeys(paper.peek(), roomId, from, delta, except)); }

/** "Ask for it back", on this device. Nothing moves until the holder answers. */
export function askForBack(passId: string, now = Date.now()): RevokeResult {
  const r = askBack(sweep(paper.peek(), now), passId, now);
  if (r.changed) commit(r.state);
  return r;
}

/** The holder's "Keep it for now". */
export function keepForNow(passId: string, now = Date.now()): RevokeResult {
  const r = keepIt(sweep(paper.peek(), now), passId, now);
  if (r.changed) commit(r.state);
  return r;
}

/** The holder hands a give back (state/paperRoomsStore.ts places it in the room it came from first). */
export function recordGiveBack(passId: string, back: PanePlace, now = Date.now()): RevokeResult {
  const r = returnGive(sweep(paper.peek(), now), passId, now, back);
  if (r.changed) commit(r.state);
  return r;
}

/** The record behind a log line. */
export const passById = (id: string): PanePass | undefined => paper.peek().passes.find((p) => p.id === id);

/** Test hook: forget everything, in memory and on disk. */
export function resetPaperForTest(): void {
  paper.value = emptyPaper();
  passDialogFor.value = null;
  crossedOpen.value = false;
  paperNow.value = Date.now();
  try { globalThis.localStorage?.removeItem(PAPER_KEY); } catch { /* none */ }
}
