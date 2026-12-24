// Where the person left People: who was open, how far the list was scrolled, and the order it stands in. Kept on this device, a moment after it changes.
import { mini } from "@mini/sdk";
import { type Order, orderOf } from "../core/order";

/** `order` is left out while it is the usual one. */
export interface LeftAt { person: string | null; top: number; order?: Order }
const KEY = "view";

export async function readLeftAt(): Promise<LeftAt> {
  try {
    const v = await mini.kv.get<Partial<LeftAt>>(KEY);
    const order = orderOf(v?.order);
    return { person: typeof v?.person === "string" ? v.person : null, top: typeof v?.top === "number" && v.top > 0 ? v.top : 0, ...(order === "first" ? {} : { order }) };
  } catch { return { person: null, top: 0 }; }
}

let timer = 0;
/** Never in the way: a place that cannot be kept is only a place forgotten. */
export function keepLeftAt(at: LeftAt): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => { mini.kv.set(KEY, { ...at, top: Math.round(at.top) }).catch(() => {}); }, 500);
}
