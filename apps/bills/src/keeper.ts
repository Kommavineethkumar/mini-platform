// "Find someone to look after it": whoever looks after a subscription can not any more, or left, and a teammate takes that over. Pure.
//
// One entry beside the subscription, `o:<subscription>`, so nobody's change to the subscription itself is written over. It says whom it
// is about: once somebody else looks after it, it counts no longer, also when nobody could clear it away.
import type { Entry, Me, Person, Row, Sub } from "./teamSubs";

/** `id` and `name`: who said so. `of`: who looks after it and wants to hand that over. */
export interface Offer extends Person { kind: "offer"; on: string; of: string }

export const offerKey = (key: string): string => `o:${key.slice(2)}`;
/** Only while it is paid for, and the one it is about still looks after it. */
export const offerOf = (sub: Sub, offer: Offer | undefined): Offer | undefined => (offer?.of === sub.owner.id && !sub.over ? offer : undefined);
export const mayOffer = (row: Row, me: Me): boolean => !row.offer && row.where !== "over" && (row.sub.owner.id === me.id || me.manages);
/** Whoever said it, whoever it is about, and whoever looks after the workspace. */
export const mayEndOffer = (row: Row, me: Me): boolean => !!row.offer && (row.offer.id === me.id || row.sub.owner.id === me.id || me.manages);
/** One that I could take over. */
export const wantsKeeper = (row: Row, me: Me): boolean => !!row.offer && !me.looks && row.sub.owner.id !== me.id;
/** This one, and what else the same person looks after and may be handed over with it. */
export const sameKeeper = (rows: readonly Row[], row: Row, me: Me): Row[] => [row, ...rows.filter((r) => r.key !== row.key && r.sub.owner.id === row.sub.owner.id && mayOffer(r, me)).sort((a, b) => a.sub.name.localeCompare(b.sub.name) || a.key.localeCompare(b.key))];

/** Nobody waits for it any more: the subscription is gone, or somebody else looks after it. */
export function offerIsOver(e: Entry, entries: readonly Entry[]): boolean {
  if (e.value.kind !== "offer") return false;
  const sub = entries.find((s) => s.id === `s:${e.id.slice(2)}`)?.value;
  return sub?.kind !== "sub" || sub.owner.id !== e.value.of;
}

// ---------------------------------------------------------------- in words

export const NEEDS = "needs someone to look after it";
/** "Ben can't look after it any more." or, said by somebody else, "Ben no longer looks after it." */
export function offerText({ offer, sub }: Row, me: Pick<Me, "id">): string {
  if (!offer) return "";
  if (offer.of === me.id) return offer.id === me.id ? "You asked for someone else to look after it. Until somebody does, you still do." : `${offer.name} asks for someone else to look after it. Until somebody does, you still do.`;
  return offer.id === offer.of ? `${sub.owner.name} can't look after it any more.` : `${sub.owner.name} no longer looks after it.`;
}
/** Who looks after it, for its line in the list. */
export const keeperText = ({ offer, sub }: Row, me: Pick<Me, "id">): string =>
  (sub.owner.id === me.id ? `you look after it${offer ? " until someone else does" : ""}` : offer ? NEEDS : `${sub.owner.name} looks after it`);
