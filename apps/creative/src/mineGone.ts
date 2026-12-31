// A card you wrote that somebody else deleted: said once, to you alone, with who did it, and a way to put it back with its votes and
// answers. Before, it was simply not there any more, and only who deleted it had an Undo.
import { useEffect, useRef } from "preact/hooks";
import { hangsOn, oneLine, type Entry, type Item, type Person } from "./model";
import type { Room } from "./rooms";

/** Cards of `mine` among what was removed, each with all that hung on it, as the board had them before. */
export function goneOf(before: readonly Entry<Item>[], removed: readonly string[], mine: (id: string, card: Item & { t: "card" }) => boolean): Entry<Item>[][] {
  const ids = new Set(removed);
  return before.flatMap((e) => (ids.has(e.id) && e.value.t === "card" && mine(e.id, e.value) ? [[e, ...before.filter((h) => hangsOn(h.value, e.id))]] : []));
}

/** "Asha deleted your card “Paper boxes”.", "Asha deleted 3 of your cards." `who` is empty where the session does not say. */
export function goneText(cards: readonly string[], who: string): string {
  const [only] = cards, one = cards.length === 1 && only !== undefined ? `“${oneLine(only, 48)}”` : null;
  if (!who) return one ? `Your card ${one} was deleted.` : `${cards.length} of your cards were deleted.`;
  return one ? `${who} deleted your card ${one}.` : `${who} deleted ${cards.length} of your cards.`;
}

/**
 * Writes entries that went with their cards back in one step. The Portal takes back everything but the own votes of whoever deleted the
 * card, which are theirs alone to give again: those stay away, and the cards are back all the same. Fails only when a card did not come.
 */
export async function bringBack(room: Pick<Room<Item>, "batch">, back: readonly { id: string; value: Item }[], more: readonly { op: "del"; id: string }[] = []): Promise<void> {
  let why: Error | undefined;
  const ops = [...back.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })), ...more];
  await room.batch(ops, { onRefused: (i, e) => { if (back[i]?.value.t === "card") why ??= e; } });
  if (why) throw why;
}

/** Writes back what is still missing of those cards. False when somebody has put them back already. */
export async function putBackGone(room: Room<Item>, gone: readonly Entry<Item>[][]): Promise<boolean> {
  const missing = gone.filter(([card]) => card && room.get(card.id) === undefined).flat().filter((e) => room.get(e.id) === undefined);
  if (missing.length === 0) return false;
  await bringBack(room, [...new Map(missing.map((e) => [e.id, e])).values()]);
  return true;
}

/** Tells `on` of this person's cards that somebody else deleted while the session is open here. */
export function useMineGone(room: Room<Item> | null, entries: readonly Entry<Item>[], me: string, mine: (id: string, card: Item & { t: "card" }) => boolean, on: (gone: Entry<Item>[][], who: string) => void): void {
  const now = useRef({ entries, me, mine, on });
  now.current = { entries, me, mine, on };
  useEffect(() => room?.subscribe("change", (e) => {
    // Light test rooms may say only that something changed; a real room always says what.
    if (!e?.removed) return;
    const { removed, origin, by } = e;
    const { entries: before, me: self, mine: is, on: tell } = now.current;
    if (origin !== "remote" || removed.length === 0 || by?.id === self) return;
    const gone = goneOf(before, removed, is);
    // A write of this person's own that the portal refused comes back this way too, and nobody deleted that.
    const sure = gone.filter(([card]) => card && room.removedBy?.(card.id) !== undefined && room.removedBy(card.id)?.by !== self);
    if (sure.length === 0) return;
    // A card without a name says nothing of who removed it either. Someone who has left already is still named by what they wrote here.
    const [first] = sure[0] ?? [], who = first && room.removedBy?.(first.id)?.by, quiet = sure.some(([c]) => c?.value.t === "card" && c.value.by === undefined);
    const wrote = before.map((e) => (e.value as { by?: Person | null }).by).find((p) => p?.id === who && who);
    tell(sure, quiet ? "" : (by?.name ?? wrote?.name ?? ""));
  }), [room]);
}
