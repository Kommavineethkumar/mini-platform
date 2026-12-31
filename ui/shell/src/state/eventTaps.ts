// Extra listeners for host events, on their own: what only follows an event needs neither the window nor the rest of the store.
import type { MiniEvent } from "@mini/types";

export const eventTaps = new Set<(ev: MiniEvent) => void>();
