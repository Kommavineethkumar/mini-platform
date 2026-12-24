// The team's shared equipment in this window: the open room, what it holds, and each change made to it. The rules are in equipment.ts.
//
// Changes are made only while the Portal answers. Who has the drill is a promise to other people: one made offline could reach them
// hours later, over what they agreed in the meantime.
import type { CollabOp, CollabRoom, CollabScope } from "@mini/sdk";
import { COLLAB_LIMITS } from "@mini/types";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { askKey, askOf, type AskRow, backBy, book, bookProblem, type Booking, broken, clean, entryProblem, handTo, itemKey, leftOver, type Me, type Person, pictureKey, ROOM, type Row, rowsOf, sameItem, sameWords, setDown, tell, type Told, type Item, type Value, newId, unbook, works } from "./equipment";
import { problem } from "./thing";
import { placeName, useTeam, useTeamRoom } from "./useTeamRoom";

/** After this long without an answer the page says so. */
const SLOW_MS = 10_000;
const MANAGES: readonly CollabScope["role"][] = ["owner", "admin", "manager"];
export const CHANGED = "Someone changed this first. Look at it again, then try once more.";

const codeOf = (e: unknown) => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
/** Why a change did not reach the team, as a sentence. */
function why(e: unknown): Error {
  const code = codeOf(e);
  return problem(code === "collab_conflict" ? CHANGED
    : code === "collab_forbidden" ? "Your access to this workspace is view only, so you can't change this."
    : code === "collab_too_large" ? "The team's list is full. Take away what is no longer shared to make room."
    : code === "collab_offline" ? "The Portal did not answer. Try again when you are back online."
    : explain(e), "conflict");
}

/** Takes a change back, as long as nobody has changed the thing since. */
export type Back = () => Promise<void>;
export interface Equipment {
  /** "Studio", or the project's name. Undefined in a personal workspace: then there is nothing to share with. */
  team?: string;
  me: Me; rows: Row[];
  /** What the list is doing instead of showing: nothing to say once it can be read. */
  state: "ready" | "opening" | "slow" | "offline" | "removed";
  /** Shown as it was last read here; the Portal does not answer. */
  stale: boolean;
  /** This person may only look. */
  viewOnly: boolean;
  /** A change can be made now. */
  can: boolean;
  rowOf: (key: string) => Row | undefined;
  share: (told: Told, thing?: string) => Promise<{ key: string; back: Back }>;
  change: (row: Row, told: Told) => Promise<Back>;
  take: (row: Row) => Promise<Back>;
  hand: (row: Row, to: Person) => Promise<Back>;
  returned: (row: Row) => Promise<Back>;
  dueBack: (row: Row, day: string) => Promise<Back>;
  /** Refused, as a sentence, when somebody booked one of the days while they were being picked. */
  book: (row: Row, from: string, to: string) => Promise<Back>;
  unbook: (row: Row, b: Booking) => Promise<Back>;
  broken: (row: Row, note: string) => Promise<Back>;
  works: (row: Row) => Promise<Back>;
  stop: (row: Row) => Promise<Back>;
  ask: (row: Row, note: string) => Promise<Back>;
  unask: (row: Row) => Promise<Back>;
  /** Said to the one who asks. They may ask again. */
  notNow: (who: AskRow) => Promise<void>;
}

type Room = CollabRoom<Value, never>;
type Op = Exclude<CollabOp<Value, never>, { op: "arr" }>;
/** What puts the picture beside its thing, or takes it away. */
function showing(r: Room, item: string, url: string): Op[] {
  const id = pictureKey(item), had = r.get(id)?.value;
  if ((had?.kind === "picture" ? had.url : "") === url) return [];
  return [url ? { op: "set", id, value: { kind: "picture", url } } : { op: "del", id }];
}
/** Sends the thing and its picture together. Answers with the thing's new number. */
async function both(r: Room, item: Op, picture: Op[]): Promise<number> {
  let seq = 0;
  await r.batch([item, ...picture], { onApplied: (i, n) => { if (i === 0) seq = n; } });
  return seq;
}
/** The thing first: when somebody changed it meanwhile it stays, with its picture. */
async function gone(r: Room, key: string, ifSeq: number): Promise<void> {
  await r.remove(key, { ifSeq });
  if (r.get(pictureKey(key))) await r.remove(pictureKey(key)).catch(() => { /* whoever put it there clears it away */ });
}

/** `onLost`: a change that was on its way when the connection dropped, and was then refused. */
export function useEquipment(workspace: string | undefined, today: string, onLost: () => void): Equipment {
  const scope = useTeam(workspace);
  const { room, rs, unopened } = useTeamRoom<Value>(ROOM, scope?.key, entryProblem);
  const here = !!room && rs.room === room;
  const self = scope?.self, name = clean(self?.name ?? "", 120) || "A teammate";
  const me = useMemo<Me>(() => ({ id: self?.id ?? "", name, manages: !!scope && MANAGES.includes(scope.role) }), [self?.id, name, scope?.role]);
  const entries = here ? rs.entries : [];
  const rows = useMemo(() => rowsOf(entries, me.id), [entries, me.id]);

  const waits = !!scope && !unopened && (!here || rs.status === "loading" || rs.status === "closed");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waits) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waits, scope?.key]);

  const viewOnly = here && rs.status !== "access-removed" && rs.readOnly, live = here && rs.status === "live", can = live && !viewOnly;
  // My asks that are over go away by themselves: only I may say that I no longer ask.
  const over = can ? leftOver(entries, me.id).map((e) => e.id).join("\n") : "";
  useEffect(() => { if (room) for (const id of over.split("\n").filter(Boolean)) void room.remove(id).catch(() => { /* the next time it is read */ }); }, [room, over]);
  /** Changes whose own answer is still awaited: they say themselves what went wrong. */
  const awaited = useRef(0), lost = useRef(onLost);
  lost.current = onLost;
  useEffect(() => {
    if (!room) return;
    const offs = [
      room.subscribe("conflict", () => { if (!awaited.current) lost.current(); }),
      room.subscribe("unsent", (e) => { if (!e.writes.length) return; if (!awaited.current) lost.current(); void room.discardUnsent(e.writes).catch(() => {}); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);

  const turn = useRef<Promise<unknown>>(Promise.resolve());
  async function run<R>(work: (r: NonNullable<typeof room>) => Promise<R>): Promise<R> {
    if (!room || !can) throw problem(viewOnly ? "Your access to this workspace is view only, so you can't change this." : "The team's list can't be changed just now. Try again when you are back online.", "conflict");
    awaited.current++;
    // One after the other: what is on the page may still wait for its own answer, and the next change goes over that one.
    const mine = turn.current.then(() => work(room));
    turn.current = mine.catch(() => {});
    try { return await mine; } catch (e) { throw why(e); } finally { awaited.current--; }
  }
  /** The number of the version the person saw: a change of their own that has been answered since has another one than the page was drawn with. */
  const seqOf = (r: NonNullable<typeof room>, row: Row): number => { const e = r.get(row.key); return e?.value.kind === "item" && sameItem(e.value, row.item) ? e.seq : row.seq; };
  /** Writes the thing over the version the person saw, and says how to put that one back. */
  const put = (row: Row, change: (item: Item) => Item): Promise<Back> => run(async (r) => {
    const next = change(row.item);
    if (sameItem(row.item, next)) return async () => {};
    const { seq } = await r.update(row.key, next, { ifSeq: seqOf(r, row) });
    return () => run(async (q) => { await q.update(row.key, row.item, { ifSeq: seq }); });
  });
  /** The thing as it is by now. What is being typed about it does not have to be typed again because it changed hands meanwhile. */
  const now = (row: Row): Row => { const e = room?.get(row.key); return e?.value.kind === "item" ? { ...row, item: e.value, seq: e.seq } : row; };
  const mine = (row: Row) => row.mine ?? row.asks.find((a) => a.id === me.id);

  return {
    ...(scope ? { team: placeName(scope) } : {}),
    me, rows, viewOnly, can, stale: here && rs.status === "offline",
    state: unopened ? "offline" : here && rs.status === "access-removed" ? "removed" : waits ? (slow ? "slow" : "opening") : "ready",
    rowOf: (key) => rows.find((r) => r.key === key),
    share: (told, thing) => run(async (r) => {
      if (entries.length >= COLLAB_LIMITS.roomEntries) throw Object.assign(new Error(), { collabCode: "collab_too_large" });
      const key = itemKey(thing ?? newId()), value = tell({ owner: { id: me.id, name: me.name } }, told);
      const seq = await both(r, { op: "set", id: key, value, ifSeq: r.get(key)?.seq ?? 0 }, showing(r, key, told.picture));
      return { key, back: () => run((q) => gone(q, key, seq)) };
    }),
    // Someone may have taken the thing while its words were being typed: that is no reason to type them again.
    change: (row, told) => {
      const n = now(row), from = sameWords(n.item, row.item) ? n : row;
      if (told.picture === (row.picture ?? "")) return put(from, (item) => tell(item, told));
      return run(async (r) => {
        const seq = await both(r, { op: "set", id: row.key, value: tell(from.item, told), ifSeq: seqOf(r, from) }, showing(r, row.key, told.picture));
        return () => run(async (q) => { await both(q, { op: "set", id: row.key, value: from.item, ifSeq: seq }, showing(q, row.key, row.picture ?? "")); });
      });
    },
    take: (row) => put(row, (item) => handTo(item, me, today)),
    hand: (row, to) => put(row, (item) => handTo(item, to, today)),
    returned: async (row) => {
      const holder = row.item.holder?.id, back = await put(row, (item) => setDown(item, today));
      // An ask its writer had no chance to clear would come up again now that they no longer have it.
      const old = holder ? room?.get(askKey(row.key, holder)) : undefined;
      if (old) await room?.remove(old.id).catch(() => {});
      return back;
    },
    dueBack: (row, day) => { const n = now(row); return put(n.item.holder?.id === row.item.holder?.id ? n : row, (item) => backBy(item, day)); },
    book: async (row, from, to) => {
      const n = now(row), wrong = bookProblem(n.item, from, to, me, today);
      if (wrong) throw problem(wrong, "conflict");
      return put(n, (item) => book(item, me, from, to, today));
    },
    unbook: (row, b) => put(now(row), (item) => unbook(item, b, today)),
    // Whoever has it by now, it is the same thing that is broken.
    broken: (row, note) => put(now(row), (item) => broken(item, me, note, today)),
    works: (row) => put(now(row), works),
    stop: (row) => run(async (r) => {
      await gone(r, row.key, seqOf(r, row));
      return () => run(async (q) => { await both(q, { op: "set", id: row.key, value: row.item, ifSeq: q.get(row.key)?.seq ?? 0 }, showing(q, row.key, row.picture ?? "")); });
    }),
    ask: (row, note) => run(async (r) => {
      const { id, value } = askOf(row, me, note);
      await r.update(id, value);
      return () => run((q) => q.remove(id));
    }),
    unask: (row) => run(async (r) => {
      const a = mine(row);
      if (!a) return async () => {};
      await r.remove(a.key);
      return () => run(async (q) => { await q.update(a.key, askOf(row, me, a.note ?? "").value); });
    }),
    notNow: (who) => run(async (r) => { await r.update(who.key, { kind: "ask", name: who.name, ...(who.note ? { note: who.note } : {}), no: me.name }, { ifSeq: who.seq }); }),
  };
}
