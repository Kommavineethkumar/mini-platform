// Keeping the session in step (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "Keeping the board and session in step").
// A Builder app sent for feedback ("Send to… › Get feedback in a session") keeps changing in Builder, while the people in the
// review session judge it as it was. When the person in Builder presses Update, Builder sends the app as it is now
// (`work.feedback.creative`, call `update`, @mini/sdk workFeedback.ts) and Creative tells the newest session started from that
// app what changed, in one card written by no person:
//
//     What changed in Launch tracker
//     New: Sign up, Email
//     Not in the app now: Old button
//
// - What the session was last told of the app is kept in the session's own room (`o:builder`, model.ts `AppOutline`): text
//   only, the outline Builder last sent (the hand-off's, then each update's), the outline the card is measured from, the card's
//   id and the words Creative wrote on it. Never a person.
// - The card names the app, never a person (`fromApp: { app, at }`). While nobody has voted on it, reacted to it, stacked it,
//   labelled it, moved it or written over it, a later update replaces its words; once people took it up, a later update adds a
//   new card. People's cards are never touched. What newer versions let people put on the card (a task, a drawing, a sticker, a
//   link) counts too, and older versions are told of it (`letCardGo`).
// - Nothing changed since the session was last told: nothing is written, and the answer is 0 new, 0 gone. A session that was
//   never told (started before this, or with the lab off) is told now, quietly, as where it starts.
// - A view-only session, or one whose live session has ended, is not changed: the answer is "not done".
// - The person who has the session open here sees "Builder added what changed in Launch tracker" with Undo (one step, undo.tsx);
//   everyone else just sees the card arrive (Session.tsx, the `told` fade).
// - The screen in the session (1.4, feature `screen`): the hand-off and each update may also carry the app's parts in page order
//   (`screen`). It is kept beside the outline in the same entry, so the session can show a small sketch of the app
//   (ScreenPeek.tsx); an update without one drops it, so the sketch never shows an older screen than the outline. A change of
//   page order alone is kept quietly, like a change of name: no card.
//
// Pure but for `updateSession` and `keepArrivalOutline`, which are handed the rooms.
import {
  LIVE_KEY, livePhase, parseLiveState, parseWorkOutline, parseWorkScreenStrict, type CollabRoom, type Kv, type MiniCollab, type WorkOutline, type WorkScreen,
  type WorkUpdateCounts,
} from "@mini/sdk";
import type { TrailEntry } from "@mini/kit";
import {
  appOutlineId, CARD_APP_NAME, isAppOutline, LANES, LIMITS, OUTLINE_LIMITS, oneLine, roomOf, SESSION_ID, validItem, type AppOutline, type Card, type CardApp,
  type Item, type OutlineWords, type ScreenWords, type SessionInfo,
} from "./model";
import { HANDOFF_KEY } from "./handoff";
import { roomSettled } from "./trail";
import { readLinkedBook } from "./reviewFollows";

/** The app whose changes a session hears about. */
export const IN_STEP_APP: CardApp = "builder";
/** How many parts the card names in each list before it says how many more; each part is cut to this many characters. */
export const TOLD_LIMITS = { items: 6, item: 48 } as const;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The newest session started here from that Builder project that is listed in this workspace; undefined when there is none. */
export function newestSessionFrom(book: readonly TrailEntry[], project: string, listed: (session: string) => SessionInfo | undefined): string | undefined {
  return book.filter((e) => {
    const last = e.trail.at(-1);
    return SESSION_ID.test(e.key) && last?.from === "builder" && last.back?.project === project && listed(e.key) !== undefined;
  }).at(-1)?.key;
}

/** What is new in `now` and what is no longer there since `before`, by group and words, in the order the app has them. */
export function outlineChanges(before: OutlineWords, now: OutlineWords): { added: string[]; gone: string[] } {
  const keys = (o: OutlineWords) => o.groups.flatMap((g) => g.items.map((i) => ({ key: `${g.title}\u0001${i}`, words: i })));
  const had = keys(before), has = keys(now);
  const hadKeys = new Set(had.map((k) => k.key)), hasKeys = new Set(has.map((k) => k.key));
  const once = (list: { key: string; words: string }[], keep: (k: string) => boolean) => {
    const seen = new Set<string>();
    return list.filter((k) => keep(k.key) && !seen.has(k.key) && seen.add(k.key)).map((k) => k.words);
  };
  return { added: once(has, (k) => !hadKeys.has(k)), gone: once(had, (k) => !hasKeys.has(k)) };
}

/** Whether two outlines say the same thing. */
export const sameOutline = (a: OutlineWords, b: OutlineWords): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Whether two screens (or no screen) show the same parts in the same order. */
export const sameScreen = (a: ScreenWords | null | undefined, b: ScreenWords | null | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What is kept of the app: the entry, with the screen beside it when there is one and the whole entry still fits a room's. */
function keptEntry(e: Omit<AppOutline, "screen">, screen: ScreenWords | null | undefined): AppOutline {
  if (!screen?.length) return e;
  const withScreen: AppOutline = { ...e, screen };
  return JSON.stringify(withScreen).length <= OUTLINE_LIMITS.entryChars ? withScreen : e;
}

const listed = (items: readonly string[]): string => {
  const shown = items.slice(0, TOLD_LIMITS.items).map((i) => oneLine(i, TOLD_LIMITS.item));
  const more = items.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
};

/** The card's words: "What changed in <app>", then "New: …" and "Not in the app now: …", within a card's length. */
export function toldText(app: string, changes: { added: readonly string[]; gone: readonly string[] }): string {
  const lines = [`What changed in ${oneLine(app, 80)}`];
  if (changes.added.length) lines.push(`New: ${listed(changes.added)}`);
  if (changes.gone.length) lines.push(`Not in the app now: ${listed(changes.gone)}`);
  const text = lines.join("\n");
  return text.length > LIMITS.text ? `${text.slice(0, LIMITS.text - 1).trimEnd()}…` : text;
}

/** The entries that make a card people's, whichever version reads them: a vote, a reaction, a place in a stack or a stack's name. */
const TAKES_UP: ReadonlySet<unknown> = new Set(["vote", "react", "stack", "stackname"]);
/** The same, but unknown to versions from before them: an answer, a task, a planned event, a place in the parking lot, an agreement,
 *  an action item, a drawing, a sticker, an ask to look, a link to another card and its dates on the timeline. */
const TAKES_UP_SINCE: ReadonlySet<unknown> = new Set(["answer", "task", "planned", "park", "call", "agree", "sealed", "todo", "ink", "sticker", "asklook", "link", "when"]);
const isOn = (v: Record<string, unknown>, card: string): boolean => v.card === card || v.onto === card || (v.t === "link" && (v.from === card || v.to === card));
/** The entries that make a card people's. */
export function takenUp(entries: Iterable<{ id: string; value: unknown }>, card: string): boolean {
  for (const e of entries) {
    const v = rec(e.value);
    if (v && (TAKES_UP.has(v.t) || TAKES_UP_SINCE.has(v.t)) && isOn(v, card)) return true;
  }
  return false;
}

/**
 * The app's kept outline once `me` has taken up Creative's own card in a way an older version cannot see: it no longer names the
 * card. An older version that hears of the next change would take the card as untouched, and write over it or take it away with
 * the task or drawing on it; with no card named it adds a new one, as this version does for one taken up. Null: nothing to say.
 */
export function letCardGo(entries: ReturnType<TellRoom["entries"]>, me: string): { id: string; value: AppOutline; ifSeq: number } | null {
  const id = appOutlineId(IN_STEP_APP), entry = entries.find((e) => e.id === id);
  if (!entry || entry.pending || !isAppOutline(entry.value) || !entry.value.card) return null;
  const { card, said: _said, ...value } = entry.value;
  const mine = entries.some((e) => { const v = rec(e.value); return !!v && TAKES_UP_SINCE.has(v.t) && isOn(v, card) && rec(v.by)?.id === me; });
  return mine ? { id, value, ifSeq: entry.seq } : null;
}

/** Whether `v` is still exactly the card Creative last wrote for the app: no person has written over it, labelled or moved it. */
export function stillOurs(v: unknown, kept: AppOutline, lane: string): v is Card {
  const c = rec(v);
  return !!c && c.t === "card" && c.by === undefined && rec(c.fromApp)?.app === kept.app && c.text === kept.said && c.lane === lane
    && (c.label === undefined || c.label === null) && (c.changed === undefined || c.changed === null);
}

/** The first lane of a session of this kind: where Creative's card goes, as every new card does. */
const firstLane = (kind: SessionInfo["kind"]): string => LANES[kind][0]?.id ?? "";

type Op = { op: "set"; id: string; value: Item; ifSeq: number } | { op: "del"; id: string; ifSeq: number };
/** What `tell` will write, and how to take it back. */
export interface Telling {
  ops: Op[];
  /** The values the ids had before (undefined: there was nothing), to take the step back. */
  before: Map<string, Item | undefined>;
  /** What the person with the session open is told: "Builder added what changed in Launch tracker". */
  said: string;
  counts: WorkUpdateCounts;
}

/**
 * What telling a session about `now` writes, from what the room holds: nothing when the session already knows (counts 0/0), else
 * the ops (one step) with the values they replace. Pure; `get` and `entries` read the room, `id` makes a new card id. `screen`,
 * the app's parts in page order when the update carried them, is kept beside the outline; a new screen alone is written quietly.
 */
export function telling(
  now: OutlineWords, kind: SessionInfo["kind"], room: { get(id: string): { value: unknown; seq: number } | undefined; entries(): Iterable<{ id: string; value: unknown }> },
  at: number, id: () => string, screen?: ScreenWords | null,
): Telling | null {
  const key = appOutlineId(IN_STEP_APP);
  const entry = room.get(key);
  const kept = entry && isAppOutline(entry.value) ? entry.value : null;
  const seqOf = (x: string) => room.get(x)?.seq ?? 0;
  const before = new Map<string, Item | undefined>();
  const zero = { added: 0, gone: 0 };
  const shot = screen?.length ? screen : null;
  const toldEntry = (rest: Pick<AppOutline, "base" | "card" | "said"> = {}): AppOutline => keptEntry({ t: "outline", app: IN_STEP_APP, outline: now, at, ...rest }, shot);
  if (kept && sameOutline(kept.outline, now) && sameScreen(kept.screen, toldEntry().screen)) return null;
  if (!kept) {
    // Never told: this is where the session starts. Nothing to say yet.
    before.set(key, undefined);
    return { ops: [{ op: "set", id: key, value: toldEntry(), ifSeq: seqOf(key) }], before, said: "", counts: zero };
  }
  const told = outlineChanges(kept.outline, now);
  const keepRest = { ...(kept.base ? { base: kept.base } : {}), ...(kept.card ? { card: kept.card } : {}), ...(kept.said ? { said: kept.said } : {}) };
  before.set(key, kept);
  if (!told.added.length && !told.gone.length) {
    // The name, the order or only the screen changed, not the parts: remember it, say nothing.
    return { ops: [{ op: "set", id: key, value: toldEntry(keepRest), ifSeq: seqOf(key) }], before, said: "", counts: zero };
  }
  const lane = firstLane(kind);
  const mine = kept.card ? room.get(kept.card) : undefined;
  const untouched = !!mine && !!kept.card && stillOurs(mine.value, kept, lane) && !takenUp(room.entries(), kept.card);
  const base = untouched && kept.base ? kept.base : kept.outline;
  const shown = outlineChanges(base, now);
  const counts = { added: told.added.length, gone: told.gone.length };
  const name = CARD_APP_NAME[IN_STEP_APP], app = oneLine(now.title, 80);
  if (untouched && kept.card && !shown.added.length && !shown.gone.length) {
    // Back as it was before Creative's card, which nobody took up: the card goes, and the session is as it was.
    before.set(kept.card, mine?.value as Item);
    return {
      ops: [{ op: "del", id: kept.card, ifSeq: mine?.seq ?? 0 }, { op: "set", id: key, value: toldEntry(), ifSeq: seqOf(key) }],
      before, said: `${name} took back what changed in ${app}.`, counts,
    };
  }
  const text = toldText(now.title, shown);
  const cardId = untouched && kept.card ? kept.card : id();
  const card: Card = { t: "card", text, lane, at, fromApp: { app: IN_STEP_APP, at } };
  before.set(cardId, untouched ? (mine?.value as Item) : undefined);
  return {
    ops: [
      { op: "set", id: cardId, value: card, ifSeq: untouched ? mine?.seq ?? 0 : 0 },
      { op: "set", id: key, value: toldEntry({ base, card: cardId, said: text }), ifSeq: seqOf(key) },
    ],
    before, said: `${name} ${untouched ? "updated" : "added"} what changed in ${app}.`, counts,
  };
}

// ------------------------------------------------------------------ the rooms

/** What a room must offer to be told: read, write in one batch, and say whether this person may write. */
export type TellRoom = Pick<CollabRoom<Item, unknown>, "get" | "entries" | "batch" | "readOnly" | "status" | "arrangement">;
export const isTellRoom = (r: unknown): r is TellRoom =>
  typeof r === "object" && r !== null && ["get", "entries", "batch", "arrangement"].every((k) => typeof (r as Record<string, unknown>)[k] === "function");

/** Whether the session's live session has ended: an ended session is not changed. */
export function sessionEnded(room: Pick<TellRoom, "arrangement">): boolean {
  try { return livePhase(parseLiveState(room.arrangement()[LIVE_KEY])) === "ended"; } catch { return false; }
}

/** The person with this session open here hears what was told, and can take it back in one step. */
export interface Told { session: string; room: unknown; said: string; undo: () => Promise<boolean> }
const hearing = new Set<(t: Told) => void>();
/** Session.tsx listens while a session is on screen; the function it gets back stops listening. */
export function onSessionTold(cb: (t: Told) => void): () => void {
  hearing.add(cb);
  return () => { hearing.delete(cb); };
}
/** Say to whoever listens that a session was told. */
export function sayTold(t: Told): void {
  for (const cb of [...hearing]) { try { cb(t); } catch { /* one listener's trouble is its own */ } }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Write what `telling` said into `room`, refusing a view-only, closed or ended session, and never once `until` has passed. */
export async function tellRoom(
  room: TellRoom, session: string, now: OutlineWords, kind: SessionInfo["kind"], until: number, clock: () => number, heard: boolean, screen?: ScreenWords | null,
): Promise<WorkUpdateCounts | null> {
  if (room.readOnly || room.status === "loading" || room.status === "closed" || room.status === "access-removed" || sessionEnded(room)) return null;
  const t = telling(now, kind, room as never, clock(), () => crypto.randomUUID(), screen);
  if (!t) return { added: 0, gone: 0 };
  if (clock() > until) return null;
  const confirmed = new Map<string, number>();
  try {
    await room.batch(t.ops, { onApplied: (i, seq) => {
      const op = t.ops[i];
      if (op?.op === "set") confirmed.set(op.id, seq);
    } });
  } catch { return null; }
  if (heard && t.said && t.ops.every((op) => op.op === "del" || confirmed.has(op.id))) {
    const wrote = new Map(t.ops.map((o) => [o.id, o.op === "set" ? o.value : undefined]));
    const undo = async (): Promise<boolean> => {
      // Matching words aren't enough: a reviewer may have edited a card and returned it to the same text.
      for (const [id, v] of wrote) {
        const current = room.get(id);
        if (!same(current?.value, v)) return false;
        if (v !== undefined && (current?.pending || current?.seq !== confirmed.get(id))) return false;
      }
      const card = t.ops.find((o) => o.id !== appOutlineId(IN_STEP_APP))?.id;
      if (card && takenUp(room.entries(), card)) return false;
      if (room.readOnly || room.status === "closed" || room.status === "access-removed") return false;
      await room.batch([...t.before].map(([id, v]): Op => {
        const ifSeq = confirmed.get(id) ?? 0;
        return v === undefined ? { op: "del", id, ifSeq } : { op: "set", id, value: v, ifSeq };
      }));
      return true;
    };
    sayTold({ session, room, said: t.said, undo });
  }
  return t.counts;
}

/** What the provider reads of Creative at the moment it is asked. */
export interface InStepPane {
  collab: MiniCollab | undefined;
  kv: Kv | undefined;
  /** A session as the list of sessions has it in this workspace, or undefined when it is not listed here. */
  listed: (session: string) => SessionInfo | undefined;
  /** The room of a session a session screen has open; else undefined. */
  openRoom?: (session: string) => unknown;
}

/**
 * Tell the newest session started from `project` what changed in the app (`work.feedback.creative`, call `update`). Counts when
 * it did, or when there was nothing to tell; null when there is no such session here, it is view only or ended, the write was
 * refused, or `until` passed. A session not open here is opened with presence off, so nobody is shown in it, and closed after.
 * 1.4: `screen`, when the update carries it, is kept beside the outline (the screen in the session).
 */
export async function updateSession(
  u: { project: string; outline: WorkOutline; screen?: WorkScreen }, until: number, pane: InStepPane, clock: () => number = Date.now,
): Promise<WorkUpdateCounts | null> {
  const { collab, kv } = pane;
  if (!collab || !kv) return null;
  const session = newestSessionFrom(await readLinkedBook(kv), u.project, pane.listed);
  const info = session ? pane.listed(session) : undefined;
  if (!session || !info) return null;
  const open = pane.openRoom?.(session);
  if (isTellRoom(open)) return tellRoom(open, session, u.outline, info.kind, until, clock, true, u.screen);
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    return await tellRoom(room as unknown as TellRoom, session, u.outline, info.kind, until, clock, false, u.screen);
  } catch {
    return null;
  } finally {
    room?.close();
  }
}

// ------------------------------------------------------------------ where a session starts

/** The outline a "Get feedback in a session" from Builder carried (Trail, Labs), read strictly; null otherwise. */
export function arrivalOutline(params: unknown): WorkOutline | null {
  const h = rec(rec(params)?.[HANDOFF_KEY]);
  return h && h.from === "builder" && h.outline !== undefined ? parseWorkOutline(h.outline) : null;
}

/**
 * The screen a "Get feedback in a session" from Builder carried (the screen in the session, Labs): the app's parts in page order,
 * read strictly (`parseWorkScreenStrict`: a part with any other key, an unknown kind or no words, and the whole screen is left
 * out), only from Builder and only for a review session. Null otherwise.
 */
export function arrivalScreen(params: unknown): WorkScreen | null {
  const h = rec(rec(params)?.[HANDOFF_KEY]);
  return h && h.from === "builder" && h.kind === "review" && h.screen !== undefined ? parseWorkScreenStrict(h.screen) : null;
}

/**
 * A session just started from Builder's hand-off is told what the app was then, so a later update can say what changed, and
 * (with `screen`) what its screen looked like. The room is opened with presence off and closed; a session that cannot be written
 * simply starts untold.
 */
export async function keepArrivalOutline(
  collab: MiniCollab | undefined, session: string, outline: WorkOutline, at: number = Date.now(), screen?: ScreenWords | null,
): Promise<void> {
  if (!collab || !SESSION_ID.test(session)) return;
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    const key = appOutlineId(IN_STEP_APP);
    if (room.readOnly || room.get(key) !== undefined) return;
    await room.update(key, keptEntry({ t: "outline", app: IN_STEP_APP, outline, at }, screen));
  } catch {
    /* the session starts untold */
  } finally {
    room?.close();
  }
}

// ------------------------------------------------------------------ the arrival on screen

/** Each app card on a board and when the app last wrote it, to tell a card whose words were just replaced. */
export function appCardTimes(cards: Iterable<{ id: string; card: Card }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of cards) if (c.card.fromApp) out.set(c.id, c.card.fromApp.at);
  return out;
}

/** App cards seen before whose words the app has written again since: they arrive again. Updates `seen`. */
export function refreshedAppCards(seen: Map<string, number>, cards: Iterable<{ id: string; card: Card }>): string[] {
  const out: string[] = [];
  for (const [id, at] of appCardTimes(cards)) {
    const was = seen.get(id);
    if (was !== undefined && was !== at) out.push(id);
    seen.set(id, at);
  }
  return out;
}
