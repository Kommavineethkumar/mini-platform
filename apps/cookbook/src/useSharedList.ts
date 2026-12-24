// The shopping list of the team workspace or project in front (shared.ts has the rules), and every change to it. In a personal
// workspace nothing is opened.
import type { CollabScope } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import type { Done, ShopList } from "./api";
import type { BuyAgain } from "./BuyAgainDialog";
import { type Bought, keepOf, needAgain, toOffer } from "./buyAgain";
import { oneLine } from "./dish";
import { typedText, counted } from "./sentences";
import { backTo, entryProblem, getsKey, gotKey, keyOf, lineKey, myName, opsBetween, type Person, readShared, PARTS_MAX, readBought, ROOM, SHARED_MAX, type SharedEntry, sharedOut, type SharedOp, type SharedValue, signed } from "./shared";
import { capital, changeLine, isLeft, type Line, lineText, linesOf, type Need, type Put, put, takeOut, type Shopping, THING_MAX, typedNeeds } from "./shopping";
import { foodKey, groupName } from "./food";
import { told } from "./told";
import { codeOf, placeName, problem, roomError, useTeamRoom } from "./useTeamRoom";

export interface SharedShopping {
  /** The workspace's or project's name. */
  place: string;
  /** Null until the Portal, or what this device kept, has answered. */
  shop: ShopList | null;
  /** The room can take things that are about to leave a person's own list. */
  live: boolean;
  /** What was bought before, to put back on the list. */
  again?: BuyAgain;
  offline: boolean;
  unreachable: boolean;
  /** Puts lines of the person's own list on this one, and answers with the way back. */
  take(lines: readonly Line[]): Promise<() => Promise<void>>;
  /** Puts what shared dinners need on it. What it holds for the dinners in `again` (their `src`) is replaced. */
  bring(needs: readonly Need[], again: readonly string[]): Promise<{ put: Put; back: () => Promise<void> }>;
}

const plain = (e: unknown): Error => roomError(e, "list");
const GONE = "That is not on the shopping list any more.";
const TRIES = 3;
const newId = (): string => crypto.randomUUID().replaceAll("-", "").slice(0, 14);

/** Undefined in a personal workspace. */
export function useSharedList(team: CollabScope | undefined, today: string): SharedShopping | undefined {
  const { room, rs, unopened } = useTeamRoom<SharedValue>(ROOM, team?.key, entryProblem);
  const entries = rs.entries as readonly SharedEntry[], meId = team?.self?.id ?? "";
  const list = useMemo(() => (room && rs.status !== "loading" ? sharedOut(readShared(entries), meId, today) : null), [room, entries, meId, today, rs.status]);
  const things = useMemo(() => toOffer(readBought(entries), readShared(entries).shopping), [entries]);
  if (!team?.self) return undefined;
  const me: Person = { id: meId, name: myName(team.self.name) };

  const now = (): Shopping => {
    if (!room) throw problem("The shared list is still opening. Try again in a moment.");
    return readShared(room.entries() as readonly SharedEntry[]).shopping;
  };
  const send = async (ops: SharedOp[]): Promise<void> => {
    if (!room || !ops.length) return;
    // A tick, or word of who gets a thing, can arrive for one that someone took off in the same moment. It goes with the next change, and
    // who would get a thing goes with the thing.
    const have = room.entries().map((e) => e.id), done = new Set(ops.map((o) => o.id)), off = new Set(ops.flatMap((o) => (o.op === "del" ? [o.id] : [])));
    const lost = have.filter((id) => { const k = keyOf(id); return k && k.kind !== "l" && !done.has(id) && (off.has(lineKey(k.line)) || !have.includes(lineKey(k.line))); });
    await room.batch([
      // The base is the entry as it stands, so the Portal keeps what someone else changes beside this.
      ...ops.map((o) => (o.op === "set" && o.base ? { ...o, base: room.get(o.id)?.value ?? o.base } : o)),
      ...lost.map((id): SharedOp => ({ op: "del", id })),
    ]);
  };
  /** Works on the list as it is, writes what differs, and gives the way back. `work` may run again. */
  const change = async <T,>(work: (s: Shopping) => T, also: (out: T) => SharedOp[] = () => []): Promise<{ out: T; back: () => Promise<void> }> => {
    for (let i = 1; ; i++) {
      const was = now(), next = structuredClone(was), out = work(next), count = linesOf(next).length;
      if (count > SHARED_MAX && count > linesOf(was).length) throw problem(`The shared list holds up to ${SHARED_MAX} things. Clear what is ticked first.`, "conflict");
      const long = linesOf(next).find((l) => l.parts.length > PARTS_MAX);
      if (long) throw problem(`${long.name} was added too many times to add more. Change its amount instead.`, "conflict");
      try { await send([...opsBetween(was, next, me.name), ...also(out)]); } catch (e) {
        // Two people added to the same thing: once more, on what the list says now.
        if (codeOf(e) === "collab_conflict" && i < TRIES) continue;
        throw plain(e);
      }
      return { out, back: async () => { const cur = now(); try { await send(opsBetween(cur, backTo(was, next, cur), "")); } catch (e) { throw plain(e); } } };
    }
  };
  const kept = (): Bought[] => readBought((room?.entries() ?? []) as readonly SharedEntry[]);
  const keep = ({ id, ...value }: Bought): SharedOp => ({ op: "set", id, value });
  /** What was bought stays on offer when it leaves the list. */
  const keepBought = (gone: readonly Line[]): SharedOp[] => { const { set, drop } = keepOf(gone, kept(), today); return [...set.map(keep), ...drop.map((id): SharedOp => ({ op: "del", id }))]; };
  const offered = (ids: readonly string[]): Bought[] => { const all = kept().filter((b) => ids.includes(b.id)); if (!all.length) throw problem("Someone took that out of what is offered. Pick something else.", "not_found"); return all; };
  const lineIn = (s: Shopping, id: string): Line => { const l = s.lines[id]; if (!l) throw problem(GONE, "not_found"); return l; };

  return {
    place: placeName(team), live: rs.status === "live", offline: rs.status === "offline", unreachable: unopened,
    async take(lines) {
      const { back } = await change((s) => {
        // Each part goes along with its dish and day. An amount set by hand stays one part.
        for (const l of lines) put(s, l.parts.map((p) => ({ ...signed(p, me), name: l.name, key: foodKey(l.name), group: l.group })), newId, l.at);
      });
      return back;
    },
    async bring(needs, again) {
      const { out, back } = await change((s) => {
        for (const src of again) takeOut(s, src);
        // The dinner is the team's, not this person's: its id stays, so that it is never put on the list twice.
        return put(s, needs.map((n) => ({ ...n, ...signed(n, me), src: n.src })), newId, Date.now());
      });
      return { put: out, back };
    },
    again: {
      things,
      async put(ids) {
        const back = offered(ids), needs = back.map(needAgain).map((n) => ({ ...n, ...signed(n, me) }));
        const { out, back: undo } = await change((s) => put(s, needs, newId, Date.now()));
        told({ shopping: needs.length === 1 ? "added a thing" : `added ${needs.length} things` });
        return { message: typedText(out, "the list"), ...(out.lines.length ? { undo } : {}) };
      },
      async forget(ids): Promise<Done> {
        const gone = offered(ids), say = async (ops: SharedOp[]): Promise<void> => { try { await send(ops); } catch (e) { throw plain(e); } };
        await say(gone.map(({ id }) => ({ op: "del", id })));
        return { message: `${gone.length === 1 ? gone[0]?.name : counted(gone.length, "thing")} ${gone.length === 1 ? "is" : "are"} not offered any more.`, undo: () => say(gone.map(keep)) };
      },
    },
    shop: list && {
      list,
      mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
      async add(text) {
        const needs = typedNeeds(text, {}).map((n) => ({ ...n, ...signed(n, me) }));
        if (!needs.length) throw problem("Say what to buy, like “2 onions” or “milk”.");
        const { out, back } = await change((s) => put(s, needs, newId, Date.now()));
        told({ shopping: needs.length === 1 ? "added a thing" : `added ${needs.length} things` });
        return { message: typedText(out, "the list"), ...(out.lines.length ? { undo: back } : {}) };
      },
      async tick(id, ticked) {
        const s = now(), l = lineIn(s, id);
        try { await send([ticked ? { op: "set", id: gotKey(id), value: { name: me.name } } : { op: "del", id: gotKey(id) }]); } catch (e) { throw plain(e); }
        if (ticked) told({ shopping: "got something" });
        const left = linesOf(s).filter((x) => x.id !== id && isLeft(x)).length;
        return ticked ? `Ticked ${l.name}. ${left ? `${counted(left, "thing")} left.` : "That was the last one."}` : `${l.name} is back on the list.`;
      },
      async get(ids, on) {
        if (!room) throw problem("The shared list is still opening. Try again in a moment.");
        const { shopping, gets } = readShared(room.entries() as readonly SharedEntry[]), lines = ids.map((id) => lineIn(shopping, id)), say = (to: boolean, which = lines): Promise<void> =>
          send(which.map((l): SharedOp => (to ? { op: "set", id: getsKey(l.id), value: { name: me.name } } : { op: "del", id: getsKey(l.id) })));
        if (on && lines.some((l) => !isLeft(l))) throw problem("Someone got that already.", "conflict");
        // What someone else had said is theirs, so there is no way back to it.
        const theirs = lines.some((l) => gets[l.id] && gets[l.id]?.id !== me.id), what = lines.length === 1 ? (lines[0]?.name ?? "") : counted(lines.length, "thing");
        try { await say(on); } catch (e) { throw plain(e); }
        told({ shopping: on ? "said what they get" : "left something to others" });
        return { message: on ? `Everyone in ${placeName(team)} sees that you get ${what}.` : `${what} ${lines.length === 1 ? "is" : "are"} left to others.`, ...(theirs ? {} : { undo: async () => {
          // Whoever said since that they get it, does; and what was got or taken off needs nobody.
          const cur = readShared(room.entries() as readonly SharedEntry[]), still = lines.filter((l) => (on ? cur.gets[l.id]?.id === me.id : cur.shopping.lines[l.id] && !cur.got[l.id] && !cur.gets[l.id]));
          if (!still.length) throw problem("It was changed again since, so it was left as it is.", "conflict");
          try { await say(!on, still); } catch (e) { throw plain(e); }
        } }) };
      },
      async change(id, to) {
        const name = to.name === undefined ? undefined : capital(oneLine(to.name)).slice(0, THING_MAX), amount = to.amount === undefined ? undefined : oneLine(to.amount);
        if (name === "") throw problem("Give it a name.");
        const { out, back } = await change((s) => {
          const l = lineIn(s, id), next = changeLine(s, l, { name, amount, group: to.group });
          s.lines[next.id] = { ...next, parts: next.parts.map((p) => (p.who ? p : signed(p, me))) };
          return { line: next, moved: next.group !== l.group };
        });
        told({ shopping: "changed something" });
        return { message: `${lineText(out.line)}${out.moved ? ` is now under ${groupName(out.line.group)}` : " is saved"}.`, undo: back };
      },
      async remove(what) {
        const read = () => readShared((room?.entries() ?? []) as readonly SharedEntry[]), was = read().gets;
        const { out, back } = await change((s) => {
          const gone = linesOf(s).filter((l) => ("ids" in what ? what.ids.includes(l.id) : "ticked" in what ? !isLeft(l) : true));
          if (!gone.length) throw problem("ids" in what ? GONE : "ticked" in what ? "Nothing is ticked." : "The shopping list is empty.", "not_found");
          for (const l of gone) delete s.lines[l.id];
          return gone;
        }, keepBought);
        told({ shopping: "everything" in what ? "emptied it" : "ticked" in what ? "cleared what was bought" : out.length === 1 ? "took a thing off" : `took ${out.length} things off` });
        return { message: "everything" in what ? "Emptied the shared list." : out.length === 1 ? `Took ${out[0]?.name} off the list.` : `Took ${counted(out.length, "ticked thing")} off the list.`, undo: async () => {
          await back();
          // Back on the list, it is mine to get again. What someone else had said is theirs to say.
          const cur = read(), again = out.filter((l) => was[l.id]?.id === me.id && !cur.gets[l.id] && cur.shopping.lines[l.id] && !cur.got[l.id]);
          try { await send(again.map((l) => ({ op: "set", id: getsKey(l.id), value: { name: me.name } }))); } catch (e) { throw plain(e); }
        } };
      },
    },
  };
}
