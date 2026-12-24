// What one person brings for everyone on a shared trip, like the first-aid kit: adding to that list, saying who brings a thing, and
// ticking it off. These run in the view alone, over the trip's room (teamRooms.ts); what a team shares is not changed from outside the app.
import type { WorkerCtx } from "@mini/sdk/worker";
import { full, parsePackLine, problem, noteChanged, setAside, withBring, withPack, type Bring, type Contents, type Trip, type TripTeam } from "./core";
import { localDay } from "./days";
import { missing } from "./packs";
import { peopleOf } from "./people";
import { change, newId } from "./store";
import type { Undo } from "./worker";

export interface BringFields {
  name?: string; amount?: number;
  /** The id of who brings it, or "" for nobody yet. */
  who?: string;
  /** Also when somebody else said that they bring it. */
  instead?: boolean;
}

const teamOf = ({ name, team }: Trip): TripTeam => { if (!team) throw problem(`“${name}” is not shared any more.`, "conflict"); return team; };
const find = (c: Contents, id: string): Bring => { const b = c.bring.find((x) => x.id === id); if (!b) throw problem("That is not on the list any more.", "not_found"); return b; };
const refuseTwice = (c: Contents, name: string): void => { if (missing(c.bring, [{ name, group: "", amount: 1 }]).there.length) throw problem(`“${name}” is on the list already.`, "conflict"); };
const back = (trip: string, key: string, title: string): Undo => ({ action: "trips.putback.v1", input: { trip, key }, title });

export async function addBring(ctx: WorkerCtx, trip: string, typed: string): Promise<{ name: string; undo: Undo }> {
  const { name, amount } = withPack({ id: "", name: "", group: "", amount: 1, packed: false }, parsePackLine(typed)), id = newId();
  await change(ctx, trip, (t, c) => {
    const { self } = teamOf(t);
    refuseTwice(c, name);
    return { contents: full({ ...c, bring: [...c.bring, { id, name, amount, packed: false, by: self }] }), out: null };
  });
  return { name, undo: { action: "trips.remove.v1", input: { trip, items: [id] }, title: `Take “${name}” off the list again` } };
}

export async function updateBring(ctx: WorkerCtx, trip: string, id: string, f: BringFields): Promise<{ item: Bring; undo: Undo }> {
  const key = newId(), day = localDay(Date.now());
  const item = await change(ctx, trip, (t, c) => {
    const { self } = teamOf(t), old = find(c, id), next = withBring(old, f);
    if (next.name !== old.name) refuseTwice({ ...c, bring: c.bring.filter((b) => b !== old) }, next.name);
    if (f.who !== undefined && f.who !== (old.who?.id ?? "")) {
      if (old.who && old.who.id !== self.id && !f.instead) throw problem(`${old.who.name} brings it already.`, "conflict");
      const who = peopleOf(t, c).find((p) => p.id === f.who);
      if (f.who && !who) throw problem("Say who brings it: someone who is going.");
      next.packed = false;
      if (who) next.who = { id: who.id, name: who.name }; else delete next.who;
    }
    return { contents: noteChanged({ ...setAside(c, [id], key, day), bring: c.bring.map((b) => (b === old ? next : b)) }, key), out: next };
  });
  return { item, undo: back(trip, key, "Change the list back") };
}

/** Only who brings a thing packs it. */
export const tickBring = (ctx: WorkerCtx, trip: string, id: string, packed: boolean): Promise<null> => change(ctx, trip, (t, c) => {
  const old = find(c, id);
  if (old.who?.id !== teamOf(t).self.id) throw problem(old.who ? `${old.who.name} brings it now.` : "Nobody brings it now.", "conflict");
  return { ...(old.packed === packed ? {} : { contents: { ...c, bring: c.bring.map((b) => (b === old ? { ...b, packed } : b)) } }), out: null };
});

/** Moves a thing from the person's own packing list to the one for everyone. They bring it. */
export async function giveBring(ctx: WorkerCtx, trip: string, id: string): Promise<{ undo: Undo }> {
  const key = newId(), day = localDay(Date.now());
  await change(ctx, trip, (t, c) => {
    const { self } = teamOf(t), own = c.packing.find((p) => p.id === id);
    if (!own) throw problem("That is not on your packing list any more.", "not_found");
    refuseTwice(c, own.name);
    const { name, amount, packed } = own;
    return { contents: full({ ...setAside(c, [id], key, day), packing: c.packing.filter((p) => p !== own), bring: [...c.bring, { id, name, amount, packed, who: self, by: self }] }), out: null };
  });
  return { undo: back(trip, key, "Put it on your own list again") };
}
