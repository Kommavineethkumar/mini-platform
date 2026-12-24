// The orders of the list, in the place of the More menu's own rows. Focus follows, since the row that was pressed is gone.
import { useEffect, useRef } from "preact/hooks";
import { MenuItem } from "@mini/kit";
import { type Order, ORDERS } from "../core/order";

export const orderSaid = (order: Order): string => ORDERS.find((o) => o.id === order)?.label ?? "";

/** `companies`: whether anyone has one. Without, that order would be one heading over everyone. */
export function OrderRows({ order, companies, onOrder }: { order: Order; companies: boolean; onOrder: (order: Order) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus(); }, []);
  return <div ref={box}>{ORDERS.filter((o) => o.id !== "company" || companies || order === "company").map((o) => <MenuItem key={o.id} check={o.id === order} onClick={() => onOrder(o.id)}>{o.label}</MenuItem>)}</div>;
}
