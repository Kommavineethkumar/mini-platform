// How a session's cards are shown on this device: in the lanes' own order, or the most votes first.
import { onDevice } from "./kept";

export type Order = "written" | "votes";
/** Where this device keeps that a session's cards are shown with the most votes first; nothing is kept for the usual order. */
export const orderKey = (session: string): string => `creative.order.${session}`;
export const keptOrder = (session: string): Order => (onDevice.getItem(orderKey(session)) === "votes" ? "votes" : "written");
export function keepOrder(session: string, order: Order): void {
  if (order === "votes") onDevice.setItem(orderKey(session), order); else onDevice.removeItem(orderKey(session));
}
