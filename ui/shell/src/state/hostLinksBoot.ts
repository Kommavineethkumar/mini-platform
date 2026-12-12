// Wires hostLinks.ts into the main window: a link clicked outside Mini is taken from the host once the shell has loaded
// and Mini is unlocked, and opened through openUrl.ts `openLink` (the one parser, the same refusals as a pasted link).
// Only the main window does this: a runtime window and the auxiliary ones (palette, menu bar, island) never take a link.
import { effect } from "@preact/signals";
import { api } from "../api/client";
import { lockedNow } from "./audience";
import { connection } from "./connection";
import { createHostLinks } from "./hostLinks";
import { boot, eventTaps, isAuxiliaryWindow, isRuntimeWindow } from "./store";

/** The host event that says a link waits (crates/mini-host/src/links.rs `ARRIVED_EVENT`). It carries no address. */
export const LINK_ARRIVED = "link.arrived";

let started = false;
export function startHostLinks(): void {
  if (isRuntimeWindow || isAuxiliaryWindow || started) return;
  started = true;
  const links = createHostLinks({
    take: async () => (await api.linksTake()).url,
    ready: () => boot.peek().state === "ready" && !lockedNow.peek(),
    open: async (text) => (await import("./openUrl")).openLink(text, "outside"),
  });
  eventTaps.add((ev) => { if (ev.type === LINK_ARRIVED) links.arrived(); });
  // Loaded, or unlocked: take what waited.
  effect(() => { if (boot.value.state === "ready" && !lockedNow.value) links.readyChanged(); });
  // At start (Mini was launched by the click), and whenever the socket comes back (an arrival may have been missed).
  effect(() => { if (connection.value === "online") links.arrived(); });
}
