// Several cards of a deck at once: the bar at the bottom of the list while cards are being chosen, and how the list is ordered.
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { counted, grouped } from "./days";
import type { Card } from "./decks";
import { Counted } from "./motion";

export type Order = "added" | "az" | "hard";
export const ORDERS: { value: Order; label: string }[] = [{ value: "added", label: "In the order added" }, { value: "az", label: "A to Z" }, { value: "hard", label: "Hardest first" }];
const KEY = "cards:order";
const isOrder = (v: unknown): v is Order => ORDERS.some((o) => o.value === v);

/** Made once: `localeCompare` with options makes one for every two cards, which was most of the time a full deck took. */
const byFront = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Hardest: forgotten most often, then the ones that come back soonest for how well they are known. */
export function ordered<T extends Card>(cards: readonly T[], order: Order): T[] {
  if (order === "az") return [...cards].sort((a, b) => byFront.compare(a.front, b.front));
  if (order === "hard") return [...cards].sort((a, b) => b.plan.lapses - a.plan.lapses || a.plan.ease - b.plan.ease);
  return [...cards];
}

/** The order the person chose last, for every deck. It is kept on this device. */
export function useOrder(): [Order, (o: Order) => void] {
  const [order, setOrder] = useState<Order>("added");
  useEffect(() => { let live = true; void (async () => { try { const v = await mini.kv.get(KEY); if (live && isOrder(v)) setOrder(v); } catch { /* the order added */ } })(); return () => { live = false; }; }, []);
  return [order, (o) => { setOrder(o); void (async () => { try { await mini.kv.set(KEY, o); } catch { /* it holds while the deck is open */ } })(); }];
}

/** The tick in front of a card while cards are being chosen. The row says it in words. */
export const Tick = ({ on }: { on: boolean }) => <span class="pick" data-on={on || undefined} aria-hidden="true">{on && <Icon name="check" size={12} />}</span>;

/** `of`: how many the list shows. */
export function SeveralBar({ cards, of, busy, onAll, onMove, onPause, onDelete, onDone }: {
  cards: readonly Card[]; of: number; busy: boolean; onAll: () => void; /** Left out where a card may not leave its deck. */ onMove?: () => void; onPause: () => void; onDelete: () => void; onDone: () => void;
}) {
  const n = cards.length, off = busy || !n, back = n > 0 && cards.every((c) => c.paused);
  return (
    <div class="do sticky several" role="group" aria-label="Chosen cards">
      <p role="status">{n ? <Counted text={`${counted(n, "card")} chosen`} /> : "Press the cards you want."}</p>
      {onMove && <Button icon="move" disabled={off} onClick={onMove}>Move</Button>}
      <Button icon={back ? "play" : "pause"} disabled={off} onClick={onPause}>{back ? "Show again" : "Pause"}</Button>
      <Button icon="trash" disabled={off} onClick={onDelete}>Delete</Button>
      <span class="several-end">{n < of && <Button kind="ghost" disabled={busy} onClick={onAll}>{`Choose all ${grouped(of)}`}</Button>}<Button kind="ghost" onClick={onDone}>Done</Button></span>
    </div>
  );
}
