// The team's shared equipment in this window: the open room, what it holds, and each change made to it. The rules are in equipment.ts.
//
// Changes are made only while the Portal answers. Who has the drill is a promise to other people: one made offline could reach them
// hours later, over what they agreed in the meantime.
import { mini, type CollabOp, type CollabRoom, type CollabScope } from "@mini/sdk";
import { COLLAB_LIMITS } from "@mini/types";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { CARE_MAX, type Care, careDone, careKey, careOf, type CareTold } from "./care";
import { CHECK_KEY, type Check, checkOf, type Seen, seenKey } from "./check";
import { type Offer, offerKey } from "./keeper";
import { askKey, askOf, type AskRow, backBy, book, bookProblem, type Booking, broken, clean, entryProblem, handTo, inOrder, itemKey, leftOver, lookedAfterBy, type Me, type Person, pictureKey, ROOM, type Row, rowsOf, sameItem, sameWords, setDown, tell, type Told, type Item, type Value, newId, unbook, works } from "./equipment";
import { type Recall, recallKey, recallOf } from "./recall";
import { NAME_MAX, problem } from "./thing";
import { bookAllProblem, type Group, groupKey, groupsOf } from "./together";
import { useNews } from "./useNews";
import { placeName, useTeam, useTeamRoom } from "./useTeamRoom";
import { type Want, wantKey, type WantRow, wantsOf } from "./wanted";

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
  /** Whose list it is, for what is typed about it. */
  key: string;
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
  /** Everyone is asked to look for what they have. */
  check?: Check;
  startCheck: () => Promise<Back>;
  endCheck: () => Promise<Back>;
  /** I looked for it, and it is there or it is not. */
  looked: (row: Row, found: boolean) => Promise<Back>;
  /** Somebody else is wanted to look after these. */
  offer: (rows: readonly Row[]) => Promise<Back>;
  endOffer: (row: Row) => Promise<Back>;
  lookAfter: (row: Row) => Promise<Back>;
  /** Whoever has these is asked to bring them back by that day. */
  recall: (rows: readonly Row[], by: string) => Promise<Back>;
  endRecall: (row: Row) => Promise<Back>;
  /** What goes with it, by key; none: it goes on its own. */
  goWith: (row: Row, others: readonly string[]) => Promise<Back>;
  /** The same for each of these. What a teammate was quicker with is left out; `done` says which were changed. */
  takeAll: (rows: readonly Row[]) => Promise<{ done: Row[]; back: Back }>;
  returnedAll: (rows: readonly Row[]) => Promise<{ done: Row[]; back: Back }>;
  bookAll: (rows: readonly Row[], from: string, to: string) => Promise<{ done: Row[]; back: Back }>;
  /** What somebody looks for, and nobody shared before. */
  wants: WantRow[];
  want: (what: string, by: string) => Promise<Back>;
  endWant: (row: WantRow) => Promise<Back>;
  /** I have one: it is shared, and whoever looks for it is told. */
  answer: (row: WantRow, told: Told) => Promise<{ key: string; back: Back }>;
  /** What it needs every so often; null: nothing more. */
  setCare: (row: Row, told: CareTold | null) => Promise<Back>;
  /** It was done today, by me. */
  caredFor: (row: Row) => Promise<Back>;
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
/** Sends the thing, and then its picture: when somebody was quicker, neither is changed. Answers with the thing's new number. */
async function both(r: Room, item: Op, picture: Op[]): Promise<number> {
  let seq = 0;
  await r.batch([item], { onApplied: (_, n) => { seq = n; } });
  if (picture.length) await r.batch(picture);
  return seq;
}
/** The thing first: when somebody changed it meanwhile it stays, with its picture. */
async function gone(r: Room, key: string, ifSeq: number): Promise<void> {
  await r.remove(key, { ifSeq });
  for (const id of [pictureKey(key), seenKey(key), offerKey(key), careKey(key), recallKey(key)]) if (r.get(id)) await r.remove(id).catch(() => { /* whoever put it there clears it away */ });
}

/** Puts a change in the team's "What changed" list, under the name of the thing. Everybody there reads it: what was done, never who has it or a note. */
const did = (key: string, item: Item, words: string): void => { mini.shared?.did?.(words, { key, title: item.name }); };
/** It is no longer shared: Mini lets go of its name in what it keeps for the team. */
const tookBack = (key: string): void => { mini.shared?.gone?.(key); };
const UNDID = "undid that", RETOLD = "changed what it says";

/** `onLost`: a change that was on its way when the connection dropped, and was then refused. */
export function useEquipment(workspace: string | undefined, today: string, onLost: () => void): Equipment {
  const scope = useTeam(workspace);
  const { room, rs, unopened } = useTeamRoom<Value>(ROOM, scope?.key, entryProblem);
  const here = !!room && rs.room === room;
  const self = scope?.self, name = clean(self?.name ?? "", 120) || "A teammate";
  const me = useMemo<Me>(() => ({ id: self?.id ?? "", name, manages: !!scope && MANAGES.includes(scope.role) }), [self?.id, name, scope?.role]);
  const entries = here ? rs.entries : [];
  const rows = useMemo(() => rowsOf(entries, me.id, today), [entries, me.id, today]), check = checkOf(entries, today), wants = useMemo(() => wantsOf(entries, rows, me.id, today), [entries, rows, me.id, today]);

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
  // My asks that are over go away by themselves: only I may say that I no longer ask.
  const over = can ? leftOver(entries, me.id, today).map((e) => e.id).join("\n") : "";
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
  const put = (row: Row, change: (item: Item) => Item, words: string): Promise<Back> => run(async (r) => {
    const next = change(row.item);
    if (sameItem(row.item, next)) return async () => {};
    const { seq } = await r.update(row.key, next, { ifSeq: seqOf(r, row) });
    did(row.key, next, words);
    return () => run(async (q) => { await q.update(row.key, row.item, { ifSeq: seq }); did(row.key, row.item, UNDID); });
  });
  /** The thing as it is by now. What is being typed about it does not have to be typed again because it changed hands meanwhile. */
  const now = (row: Row): Row => { const e = room?.get(row.key); return e?.value.kind === "item" ? { ...row, item: e.value, seq: e.seq } : row; };
  /** It is in somebody's hands, so an earlier "not found" is over; taken back, it is said again, unless somebody looked since. */
  const found = async (back: Back, row: Row): Promise<Back> => {
    const id = seenKey(row.key), was = row.last?.not ? room?.get(id)?.value : undefined;
    if (!was) return back;
    await room?.remove(id).catch(() => { /* the later day counts */ });
    return async () => { await back(); if (!room?.get(id)) await room?.update(id, was, { ifSeq: 0 }).catch(() => { /* somebody just looked */ }); };
  };
  /** It has left the hands it was asked back from. Whoever asked has their answer; taken back, they still wait for it. */
  const answered = async (back: Back, row: Row): Promise<Back> => {
    const { recall: was } = row, id = recallKey(row.key);
    if (!was) return back;
    await room?.remove(id).catch(() => { /* it counts no longer */ });
    return async () => { await back(); if (!room?.get(id)) await room?.update(id, was, { ifSeq: 0 }).catch(() => { /* somebody just asked */ }); };
  };
  const care = (row: Row, change: (was: Care | undefined) => Care | null, words: string): Promise<Back> => run(async (r) => {
    const id = careKey(row.key), e = r.get(id), was = e?.value.kind === "care" ? e.value : undefined, ifSeq = e?.seq ?? 0;
    if (JSON.stringify(inOrder(was)) !== JSON.stringify(inOrder(row.care))) throw Object.assign(new Error(), { collabCode: "collab_conflict" });
    const next = change(was);
    let seq = 0;
    if (next) seq = (await r.update(id, next, { ifSeq })).seq; else if (was) await r.remove(id, { ifSeq });
    did(row.key, row.item, words);
    return () => run(async (q) => { if (was) await q.update(id, was, { ifSeq: seq }); else await q.remove(id, { ifSeq: seq }); did(row.key, row.item, UNDID); });
  });
  const take = async (row: Row): Promise<Back> => found(await put(row, (item) => handTo(item, me, today), "took it"), row);
  const returned = async (row: Row): Promise<Back> => {
    const holder = row.item.holder?.id, back = await put(row, (item) => setDown(item, today), holder === me.id ? "brought it back" : "said it is back");
    // An ask its writer had no chance to clear would come up again now that they no longer have it.
    const old = holder ? room?.get(askKey(row.key, holder)) : undefined;
    if (old) await room?.remove(old.id).catch(() => {});
    return answered(await found(back, row), row);
  };
  const bookIt = async (row: Row, from: string, to: string): Promise<Back> => {
    const n = now(row), wrong = bookProblem(n.item, from, to, me, today);
    if (wrong) throw problem(wrong, "conflict");
    return put(n, (item) => book(item, me, from, to, today), "booked it");
  };
  /** One after the other. Only when none of them could be changed is it a problem; Undo takes back each that was. */
  const each = async (all: readonly Row[], work: (row: Row) => Promise<Back>): Promise<{ done: Row[]; back: Back }> => {
    const done: Row[] = [], backs: Back[] = [];
    let wrong: unknown;
    for (const row of all) try { backs.unshift(await work(row)); done.push(row); } catch (e) { wrong ??= e; }
    if (!done.length) throw wrong;
    return { done, back: async () => { let failed: unknown; for (const b of backs) try { await b(); } catch (e) { failed ??= e; } if (failed) throw failed; } };
  };
  const share = (told: Told, thing?: string): Promise<{ key: string; back: Back }> => run(async (r) => {
    if (entries.length >= COLLAB_LIMITS.roomEntries) throw Object.assign(new Error(), { collabCode: "collab_too_large" });
    const key = itemKey(thing ?? newId()), value = tell({ owner: { id: me.id, name: me.name } }, told);
    const seq = await both(r, { op: "set", id: key, value, ifSeq: r.get(key)?.seq ?? 0 }, showing(r, key, told.picture));
    did(key, value, "shared it");
    return { key, back: () => run(async (q) => { await gone(q, key, seq); tookBack(key); }) };
  });
  const mine = (row: Row) => row.mine ?? row.asks.find((a) => a.id === me.id);

  return {
    ...(scope ? { team: placeName(scope) } : {}),
    key: scope?.key ?? "", me, rows, viewOnly, can, stale: here && rs.status === "offline",
    state: unopened ? "offline" : here && rs.status === "access-removed" ? "removed" : waits ? (slow ? "slow" : "opening") : "ready",
    rowOf: (key) => rows.find((r) => r.key === key),
    share,
    wants,
    want: (what, by) => run(async (r) => {
      if (entries.length >= COLLAB_LIMITS.roomEntries) throw Object.assign(new Error(), { collabCode: "collab_too_large" });
      const id = wantKey(newId()), value: Want = { kind: "want", id: me.id, name: me.name, what: clean(what, NAME_MAX), on: today, by };
      const { seq } = await r.update(id, value, { ifSeq: 0 });
      mini.shared?.did?.(`asked who has this: ${value.what}`);
      return () => run(async (q) => { await q.remove(id, { ifSeq: seq }); });
    }),
    endWant: ({ key }) => run(async (r) => {
      const was = r.get(key)?.value;
      if (was) await r.remove(key);
      return async () => { if (was) await run((q) => q.update(key, was, { ifSeq: 0 })); };
    }),
    // The thing is shared either way. An ask that was taken back or answered meanwhile stays as it is.
    answer: async (row, told) => {
      const { key, back } = await share(told), id = row.key;
      await run(async (r) => {
        const e = r.get(id), v = e?.value;
        if (v?.kind !== "want" || (v.have && r.get(itemKey(v.have.thing)))) return;
        await r.update(id, { ...v, have: { id: me.id, name: me.name, thing: key.slice(2) } }, { ifSeq: e?.seq ?? 0 });
      }).catch(() => { /* the thing is on the list */ });
      // Once it is no longer shared the ask is open again by itself.
      return { key, back };
    },
    // Someone may have taken the thing while its words were being typed: that is no reason to type them again.
    change: (row, told) => {
      const n = now(row), from = sameWords(n.item, row.item) ? n : row;
      if (told.picture === (row.picture ?? "")) return put(from, (item) => tell(item, told), RETOLD);
      return run(async (r) => {
        const value = tell(from.item, told), seq = await both(r, { op: "set", id: row.key, value, ifSeq: seqOf(r, from) }, showing(r, row.key, told.picture));
        did(row.key, value, RETOLD);
        return () => run(async (q) => { await both(q, { op: "set", id: row.key, value: from.item, ifSeq: seq }, showing(q, row.key, row.picture ?? "")); did(row.key, from.item, UNDID); });
      });
    },
    take, returned, book: bookIt,
    takeAll: (all) => each(all, take), returnedAll: (all) => each(all, returned),
    bookAll: async (all, from, to) => {
      const wrong = bookAllProblem(all.map(now), from, to, me, today);
      if (wrong) throw problem(wrong, "conflict");
      return each(all, (row) => bookIt(row, from, to));
    },
    hand: async (row, to) => answered(await found(await put(row, (item) => handTo(item, to, today), "handed it on"), row), row),
    dueBack: (row, day) => { const n = now(row); return put(n.item.holder?.id === row.item.holder?.id ? n : row, (item) => backBy(item, day), "changed when it is due back"); },
    unbook: (row, b) => put(now(row), (item) => unbook(item, b, today), "took back a booking"),
    // Whoever has it by now, it is the same thing that is broken.
    broken: (row, note) => put(now(row), (item) => broken(item, me, note, today), "said it does not work"),
    works: (row) => put(now(row), works, "said it works again"),
    stop: (row) => run(async (r) => {
      const beside = [careKey(row.key), recallKey(row.key)].flatMap((id): Op[] => { const value = r.get(id)?.value; return value ? [{ op: "set", id, value }] : []; });
      await gone(r, row.key, seqOf(r, row));
      tookBack(row.key);
      // Somebody may have shared it again since: theirs stays, and the person is told.
      return () => run(async (q) => { await both(q, { op: "set", id: row.key, value: row.item, ifSeq: 0 }, [...showing(q, row.key, row.picture ?? ""), ...beside]); did(row.key, row.item, UNDID); });
    }),
    ask: (row, note) => run(async (r) => {
      const { id, value } = askOf(row, me, note);
      await r.update(id, value);
      did(row.key, row.item, "asked for it");
      return () => run(async (q) => { await q.remove(id); did(row.key, row.item, UNDID); });
    }),
    unask: (row) => run(async (r) => {
      const a = mine(row);
      if (!a) return async () => {};
      await r.remove(a.key);
      did(row.key, row.item, "no longer asks for it");
      return () => run(async (q) => { await q.update(a.key, askOf(row, me, a.note ?? "").value); did(row.key, row.item, UNDID); });
    }),
    ...(check ? { check } : {}),
    startCheck: () => run(async (r) => {
      const { seq } = await r.update(CHECK_KEY, { kind: "check", id: me.id, name: me.name, on: today });
      mini.shared?.did?.("asked everyone to look for what they have");
      return () => run(async (q) => { await q.remove(CHECK_KEY, { ifSeq: seq }); });
    }),
    endCheck: () => run(async (r) => {
      const was = r.get(CHECK_KEY)?.value;
      if (was) await r.remove(CHECK_KEY);
      return async () => { if (was) await run((q) => q.update(CHECK_KEY, was, { ifSeq: 0 })); };
    }),
    // That a thing is where it should be is no news, and thirty of them would hide what is.
    looked: (row, there) => run(async (r) => {
      // Where it is still the day before, looking now answers whoever asked where it is tomorrow already.
      const id = seenKey(row.key), was = r.get(id)?.value, value: Seen = { kind: "seen", id: me.id, name: me.name, on: check && check.on > today ? check.on : today, ...(there ? {} : { not: true }) };
      const { seq } = await r.update(id, value);
      if (!there) did(row.key, row.item, "did not find it");
      return () => run(async (q) => { if (was) await q.update(id, was, { ifSeq: seq }); else await q.remove(id, { ifSeq: seq }); });
    }),
    offer: (all) => run(async (r) => {
      const { id, name } = me, ops = all.map((row): Op => ({ op: "set", id: offerKey(row.key), value: { kind: "offer", id, name, on: today, of: row.item.owner.id } }));
      await r.batch(ops);
      const [one] = all, words = "asked for someone else to look after";
      if (all.length === 1 && one) did(one.key, one.item, `${words} it`); else mini.shared?.did?.(`${words} ${all.length} things`);
      const put = new Map(ops.map((op) => [op.id, r.get(op.id)?.seq]));
      // Whoever asked for one of them since asks for themselves.
      return () => run(async (q) => { for (const [at, seq] of put) if (seq && q.get(at)?.seq === seq) await q.remove(at, { ifSeq: seq }); if (all.length === 1 && one) did(one.key, one.item, UNDID); });
    }),
    endOffer: (row) => run(async (r) => {
      const id = offerKey(row.key), was = r.get(id)?.value;
      if (was) await r.remove(id);
      return async () => { if (was) await run((q) => q.update(id, was, { ifSeq: 0 })); };
    }),
    // The thing first: when a teammate was quicker, the ask that they answered is theirs to have cleared away.
    lookAfter: async (row) => {
      const n = now(row), was: Offer | undefined = row.offer;
      const back = await put(n.item.owner.id === row.item.owner.id ? n : row, (item) => lookedAfterBy(item, me), "looks after it now");
      await room?.remove(offerKey(row.key)).catch(() => { /* it counts no longer */ });
      return async () => { await back(); if (was) await run((q) => q.update(offerKey(row.key), was)); };
    },
    // What came back while the day was picked, or a teammate asked for by then, is not asked for any more.
    recall: (all, by) => run(async (r) => {
      const rest = all.filter((row) => { const v = r.get(row.key)?.value; const asked = r.get(recallKey(row.key))?.value; return v?.kind === "item" && v.holder && v.holder.id === row.item.holder?.id && !(asked?.kind === "recall" && recallOf(v, asked)); }), [one] = rest, seqs: number[] = [];
      if (!one) throw Object.assign(new Error(), { collabCode: "collab_conflict" });
      const ops = rest.map((row) => ({ op: "set" as const, id: recallKey(row.key), value: { kind: "recall", id: me.id, name: me.name, on: today, by, of: row.item.holder?.id ?? "" } satisfies Recall, ifSeq: r.get(recallKey(row.key))?.seq ?? 0 }));
      // Of several, the ones that a teammate asked for in the same moment are asked for as well.
      await r.batch(ops, { onApplied: (i, seq) => { seqs[i] = seq; } }).catch((e) => { if (codeOf(e) !== "collab_conflict" || !seqs.some(Boolean)) throw e; });
      if (rest.length === 1) did(one.key, one.item, "asked for it back"); else mini.shared?.did?.(`asked for ${rest.length} things back`);
      return () => run(async (q) => { for (const [i, { id }] of ops.entries()) if (seqs[i] && q.get(id)?.seq === seqs[i]) await q.remove(id, { ifSeq: seqs[i] }); if (rest.length === 1) did(one.key, one.item, UNDID); });
    }),
    endRecall: (row) => run(async (r) => {
      const id = recallKey(row.key), was = r.get(id)?.value;
      if (was) { await r.remove(id); did(row.key, row.item, "no longer asks for it back"); }
      return async () => { if (was) await run(async (q) => { await q.update(id, was, { ifSeq: 0 }); did(row.key, row.item, UNDID); }); };
    }),
    // A teammate may have chosen meanwhile: theirs stays, and the person is told.
    goWith: (row, others) => run(async (r) => {
      const id = row.goes?.key ?? groupKey(newId()), e = r.get(id), was = e?.value.kind === "group" ? e.value : undefined, all = [row.key, ...others], by = groupsOf(r.entries());
      if (JSON.stringify(by.get(row.key)?.of) !== JSON.stringify(row.goes?.of) || all.some((k) => (by.get(k)?.key ?? id) !== id)) throw Object.assign(new Error(), { collabCode: "collab_conflict" });
      let seq = 0;
      if (others.length) seq = (await r.update(id, { kind: "group", id: me.id, name: me.name, of: all.map((k) => k.slice(2)) } satisfies Group, { ifSeq: e?.seq ?? 0 })).seq; else if (e) await r.remove(id, { ifSeq: e.seq });
      did(row.key, row.item, others.length ? "chose what goes with it" : "said it goes on its own");
      return () => run(async (q) => { if (was) await q.update(id, was, { ifSeq: seq }); else if (seq) await q.remove(id, { ifSeq: seq }); did(row.key, row.item, UNDID); });
    }),
    // Somebody may have changed it while it was typed over: theirs stays, and the person is told.
    setCare: (row, told) => care(row, (was) => (told ? careOf({ ...told, what: clean(told.what, CARE_MAX) }, me, was) : null), told ? (row.care ? "changed its regular care" : "wrote down its regular care") : "ended its regular care"),
    caredFor: (row) => care(row, (was) => (was ? careDone(was, me, today) : null), "did its regular care"),
    // Not told in "What changed": a no is between the two of them.
    notNow: (who) => run(async (r) => { await r.update(who.key, { kind: "ask", name: who.name, ...(who.note ? { note: who.note } : {}), no: me.name }, { ifSeq: who.seq }); }),
  };
}
