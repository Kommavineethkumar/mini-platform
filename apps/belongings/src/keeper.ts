// "Find someone else to look after it": whoever looks after a thing can not any more, or left, and a teammate takes that over. Pure.
//
// One entry for each such thing, `o:<thing>`, so nobody's change to the thing itself is written over. It says whom it is about: once
// somebody else looks after the thing it counts no longer, also when nobody could clear it away.
import type { Entry, Item, Me, Person, Row } from "./equipment";

/** `id` and `name`: who said so. `of`: who looks after it and wants to hand that over. */
export interface Offer extends Person { kind: "offer"; on: string; of: string }

export const offerKey = (item: string): string => `o:${item.slice(2)}`;
/** Only while the one it is about still looks after it. */
export const offerOf = (item: Item, offer: Offer | undefined): Offer | undefined => (offer?.of === item.owner.id ? offer : undefined);
export const mayLookAfter = (row: Row, me: Me): boolean => row.item.owner.id !== me.id && (!!row.offer || me.manages);
export const mayOffer = (row: Row, me: Me): boolean => !row.offer && (row.item.owner.id === me.id || me.manages);
/** Whoever said it, whoever it is about, and whoever looks after the workspace. */
export const mayEndOffer = (row: Row, me: Me): boolean => !!row.offer && (row.offer.id === me.id || row.item.owner.id === me.id || me.manages);

export interface Keeper extends Person { rows: Row[] }
/** Whose things may be handed over by this person, with those things: their own first. Who looks after nothing more is left out. */
export function keepers(rows: readonly Row[], me: Me): Keeper[] {
  const all = new Map<string, Keeper>();
  for (const r of rows) if (mayOffer(r, me)) {
    const { id, name } = r.item.owner, k = all.get(id) ?? { id, name, rows: [] };
    k.rows.push(r); all.set(id, k);
  }
  return [...all.values()].sort((a, b) => Number(b.id === me.id) - Number(a.id === me.id) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The entries of what somebody put up is theirs to clear once it is over. */
export const offerIsOver = (e: Entry, entries: readonly Entry[]): boolean => {
  if (e.value.kind !== "offer") return false;
  const thing = entries.find((i) => i.id === `i:${e.id.slice(2)}`)?.value;
  return thing?.kind !== "item" || thing.owner.id !== e.value.of;
};

// ---------------------------------------------------------------- in words

export const NEEDS = "needs someone to look after it";
/** "Ben can not look after it any more." or, said by somebody else, "Priya no longer looks after it." */
export function offerText(row: Row, me: Pick<Me, "id">): string {
  const { offer, item } = row;
  if (!offer) return "";
  if (offer.of === me.id) return offer.id === me.id ? "You asked for someone else to look after it. Until somebody does, you still do." : `${offer.name} asks for someone else to look after it. Until somebody does, you still do.`;
  return offer.id === offer.of ? `${item.owner.name} can't look after it any more.` : `${item.owner.name} no longer looks after it.`;
}
