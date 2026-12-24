// The team's subscriptions in this window: the open room, what it holds, and each change made to it. The rules are in teamSubs.ts.
//
// Changes are made only while the Portal answers. A decision to cancel is one other people act on: made offline it could reach them
// after the day it was about.
import { mini, type CollabOp, type CollabRoom, type CollabScope } from "@mini/sdk";
import { COLLAB_LIMITS } from "@mini/types";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { problem } from "./core";
import { clean, ended, entryProblem, leftOver, type Me, newId, pastAfter, planned, pricesKey, questionKey, ROOM, type Row, rowsOf, runsOn, sameValue, sameWords, type Sub, subKey, tell, type Past, type Told, useKey, type Value, type Wish } from "./teamSubs";
import { explain } from "./useBills";
import { ask, askedAgain, oldNos, refused, type WishRow, wishesOf } from "./wishes";
import { useNews } from "./useNews";
import { placeName, useTeam, useTeamRoom } from "./useTeamRoom";

/** After this long without an answer the page says so. */
const SLOW_MS = 10_000;
const MANAGES: readonly CollabScope["role"][] = ["owner", "admin", "manager"];
const VIEW_ONLY = "Your access to this workspace is view only, so you can't change this.";

/** Why a change did not reach the team, as a sentence. */
function why(e: unknown): Error {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  return problem(code === "collab_conflict" ? "Someone changed this first. Look at it again, then try once more."
    : code === "collab_forbidden" ? VIEW_ONLY
    : code === "collab_too_large" ? "The team's list is full. Take away what is no longer needed to make room."
    : code === "collab_offline" ? "The Portal did not answer. Try again when you are back online."
    : explain(e), "conflict");
}

/** Takes a change back, as long as nobody has changed the subscription since. */
export type Back = () => Promise<void>;
export interface TeamSubs {
  /** "Studio", or the project's name. Undefined in a personal workspace: then there is nothing to share with. */
  team?: string;
  me: Me; rows: Row[];
  /** What somebody asks the team to pay for. */
  wishes: WishRow[];
  /** What the list is doing instead of showing. */
  state: "ready" | "opening" | "slow" | "offline" | "removed";
  /** Shown as it was last read here; the Portal does not answer. */
  stale: boolean;
  /** This person may only look. */
  viewOnly: boolean;
  /** A change can be made now. */
  can: boolean;
  rowOf: (key: string) => Row | undefined;
  share: (told: Told, bill?: string) => Promise<{ key: string; back: Back }>;
  change: (row: Row, told: Told) => Promise<Back>;
  keep: (row: Row) => Promise<Back>;
  planCancel: (row: Row) => Promise<Back>;
  cancelled: (row: Row) => Promise<Back>;
  resume: (row: Row) => Promise<Back>;
  lookAfter: (row: Row) => Promise<Back>;
  stop: (row: Row) => Promise<Back>;
  wish: (told: Told) => Promise<{ key: string; back: Back }>;
  rewish: (row: WishRow, told: Told) => Promise<Back>;
  /** Not now. */
  refuse: (row: WishRow) => Promise<Back>;
  wishAgain: (row: WishRow) => Promise<Back>;
  withdraw: (row: WishRow) => Promise<Back>;
  /** The team pays for it now, and I look after it. */
  start: (row: WishRow, told: Told) => Promise<Back>;
  /** Asks everyone whether they use it, or no longer. */
  question: (row: Row, on: boolean) => Promise<Back>;
  /** Undefined: I say nothing about it any more. */
  use: (row: Pick<Row, "key">, uses: boolean | undefined) => Promise<void>;
}

type Room = CollabRoom<Value, never>;
/** Writes the subscription and what it cost before together. Answers with the subscription's new number. */
async function both(r: Room, key: string, value: Sub, ifSeq: number, past: Past[]): Promise<number> {
  const id = pricesKey(key), ops: CollabOp<Value, never>[] = [{ op: "set", id: key, value, ifSeq }];
  if (past.length) ops.push({ op: "set", id, value: { kind: "prices", past } }); else if (r.get(id)) ops.push({ op: "del", id });
  let seq = 0;
  await r.batch(ops, { onApplied: (i, n) => { if (i === 0) seq = n; } });
  return seq;
}

/** Puts a change in the team's "What changed" list, under the name of the subscription. Everybody there reads it: what was done, never an amount or a note. */
const did = (key: string, sub: Sub | Wish, words: string): void => { mini.shared?.did?.(words, { key, title: sub.name }); };
const UNDID = "undid that";

/** `onLost`: a change that was on its way when the connection dropped, and was then refused. */
export function useTeamSubs(workspace: string | undefined, today: string, onLost: () => void): TeamSubs {
  const scope = useTeam(workspace);
  const { room, rs, unopened } = useTeamRoom<Value>(ROOM, scope?.key, entryProblem);
  const here = !!room && rs.room === room;
  const self = scope?.self, name = clean(self?.name ?? "", 120) || "A teammate";
  const me = useMemo<Me>(() => ({ id: self?.id ?? "", name, manages: !!scope && MANAGES.includes(scope.role), ...(scope && !scope.capabilities.canWrite ? { looks: true } : {}) }), [self?.id, name, scope?.role, scope?.capabilities.canWrite]);
  const entries = here ? rs.entries : [];
  const rows = useMemo(() => rowsOf(entries, today), [entries, today]), wishes = useMemo(() => wishesOf(entries), [entries]);

  const waits = !!scope && !unopened && (!here || rs.status === "loading" || rs.status === "closed");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waits) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waits, scope?.key]);

  const viewOnly = here && rs.status !== "access-removed" && rs.readOnly, live = here && rs.status === "live", can = live && !viewOnly;
  useNews(here ? scope?.key : undefined, live, entries, me, today, scope ? placeName(scope) : "");
  // Once, as the room is opened: while it is open, a subscription that was taken away may still come back with Undo.
  useEffect(() => { if (room && can) for (const id of [...leftOver(room.entries(), me.id), ...oldNos(room.entries(), me.id, today)]) void room.remove(id).catch(() => { /* the next time it is opened */ }); }, [room, can]);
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
    if (!room || !can) throw problem(viewOnly ? VIEW_ONLY : "The team's list can't be changed just now. Try again when you are back online.", "conflict");
    awaited.current++;
    // One after the other: what is on the page may still wait for its own answer, and the next change goes over that one.
    const mine = turn.current.then(() => work(room));
    turn.current = mine.catch(() => {});
    try { return await mine; } catch (e) { throw why(e); } finally { awaited.current--; }
  }
  /** One entry as the page showed it. */
  interface Seen<V extends Value = Sub | Wish> { key: string; seq: number; is: V }
  const seen = (row: Row): Seen<Sub> => ({ key: row.key, seq: row.seq, is: row.sub }), asked = (row: WishRow): Seen<Wish> => ({ key: row.key, seq: row.seq, is: row.wish });
  /** The number of the version the person saw: a change of their own that has been answered since has another one than the page was drawn with. */
  const seqOf = (r: NonNullable<typeof room>, was: Seen): number => { const e = r.get(was.key); return e && sameValue(e.value, was.is) ? e.seq : was.seq; };
  /** Writes it over the version the person saw, and says how to put that one back. */
  const put = (was: Seen, next: Sub | Wish, words: string): Promise<Back> => run(async (r) => {
    if (sameValue(was.is, next)) return async () => {};
    const { seq } = await r.update(was.key, next, { ifSeq: seqOf(r, was) });
    did(was.key, next, words);
    return () => run(async (q) => { await q.update(was.key, was.is, { ifSeq: seq }); did(was.key, was.is, UNDID); });
  });

  return {
    ...(scope ? { team: placeName(scope) } : {}),
    me, rows, wishes, viewOnly, can, stale: here && rs.status === "offline",
    state: unopened ? "offline" : here && rs.status === "access-removed" ? "removed" : waits ? (slow ? "slow" : "opening") : "ready",
    rowOf: (key) => rows.find((r) => r.key === key),
    share: (told, bill) => run(async (r) => {
      if (entries.length >= COLLAB_LIMITS.roomEntries) throw Object.assign(new Error(), { collabCode: "collab_too_large" });
      const key = subKey(bill ?? newId()), value = tell({ owner: { id: me.id, name: me.name } }, told, today), { seq } = await r.update(key, value, { ifSeq: r.get(key)?.seq ?? 0 });
      did(key, value, "shared it");
      return { key, back: () => run(async (q) => { await q.remove(key, { ifSeq: seq }); did(key, value, UNDID); }) };
    }),
    // Someone may have decided about it while its words were being typed: that is no reason to type them again.
    change: (row, told) => {
      const now = room?.get(row.key), on = now?.value.kind === "sub" && sameWords(now.value, row.sub) ? { key: row.key, seq: now.seq, sub: now.value } : row;
      const next = tell(on.sub, told, today), past = pastAfter(row, told, today);
      if (past === row.past) return put({ key: on.key, seq: on.seq, is: on.sub }, next, "changed what it says");
      return run(async (r) => {
        const seq = await both(r, row.key, next, seqOf(r, { key: on.key, seq: on.seq, is: on.sub }), past);
        did(row.key, next, "changed the price");
        return () => run(async (q) => { await both(q, row.key, on.sub, seq, row.past); did(row.key, on.sub, UNDID); });
      });
    },
    keep: (row) => put(seen(row), planned(row, "keep", me), "decided to keep it"),
    planCancel: (row) => put(seen(row), planned(row, "cancel", me), "plans to cancel it"),
    cancelled: (row) => put(seen(row), ended(row.sub, today), "said it is cancelled"),
    resume: (row) => put(seen(row), runsOn(row.sub), "said it is in use again"),
    lookAfter: (row) => put(seen(row), { ...row.sub, owner: { id: me.id, name: me.name } }, "looks after it now"),
    stop: (row) => run(async (r) => {
      await r.remove(row.key, { ifSeq: seqOf(r, seen(row)) });
      if (r.get(pricesKey(row.key))) await r.remove(pricesKey(row.key)).catch(() => { /* whoever wrote it clears it away */ });
      if (r.get(questionKey(row.key))) await r.remove(questionKey(row.key)).catch(() => { /* whoever asked clears it away */ });
      did(row.key, row.sub, "took it off the list");
      return () => run(async (q) => { await both(q, row.key, row.sub, q.get(row.key)?.seq ?? 0, row.past); did(row.key, row.sub, UNDID); });
    }),
    // Whoever asks for it would use it: that is said with it, and can be taken back like any other answer.
    wish: (told) => run(async (r) => {
      if (entries.length + 1 >= COLLAB_LIMITS.roomEntries) throw Object.assign(new Error(), { collabCode: "collab_too_large" });
      const key = subKey(newId()), value = ask({ by: { id: me.id, name: me.name }, on: today }, told), uses = useKey(key, me.id);
      let seq = 0;
      await r.batch([{ op: "set", id: key, value, ifSeq: 0 }, { op: "set", id: uses, value: { kind: "use", name: me.name, uses: true } }], { onApplied: (i, n) => { if (i === 0) seq = n; } });
      did(key, value, "asked for it");
      return { key, back: () => run(async (q) => { await q.remove(key, { ifSeq: seq }); did(key, value, UNDID); await q.remove(uses).catch(() => { /* cleared away the next time */ }); }) };
    }),
    rewish: (row, told) => put(asked(row), ask(row.wish, told), "changed what it says"),
    refuse: (row) => put(asked(row), refused(row.wish, me, today), "said not now"),
    wishAgain: (row) => put(asked(row), askedAgain(row.wish, today), "asked for it again"),
    withdraw: (row) => run(async (r) => {
      await r.remove(row.key, { ifSeq: seqOf(r, asked(row)) });
      did(row.key, row.wish, "took it off the list");
      return () => run(async (q) => { await q.update(row.key, row.wish, { ifSeq: q.get(row.key)?.seq ?? 0 }); did(row.key, row.wish, UNDID); });
    }),
    start: (row, told) => put(asked(row), tell({ owner: { id: me.id, name: me.name } }, told, today), "said the team pays for it now"),
    question: (row, on) => run(async (r) => {
      const id = questionKey(row.key), was = r.get(id), { question: q } = row;
      if (on) await r.update(id, { kind: "question", by: { id: me.id, name: me.name }, on: today }, { ifSeq: was?.seq ?? 0 }); else await r.remove(id);
      if (on) did(row.key, row.sub, "asked who uses it");
      return () => run(async (p) => { if (on) await p.remove(id); else if (q) await p.update(id, { kind: "question", by: q.by, on: q.on }); });
    }),
    // Not told in "What changed": twelve people answering is no news, and whoever decides sees the count on the row.
    use: (row, uses) => run(async (r) => { const id = useKey(row.key, me.id); if (uses === undefined) await r.remove(id); else await r.update(id, { kind: "use", name: me.name, uses }); }),
  };
}
