// What an app needs and this Mini cannot do, in the words a person reads (CONTRACT § 2 "Requires"). The Library uses it for an app's
// `requires`; an app uses it for anything it would rather explain than hide: `missingHere(["host.pty"], await mini.capabilities())`.
import type { CapabilityAvailability } from "./index";
import { capabilityInfo } from "./capabilities";

/** One thing an app needs and this Mini cannot do: the capability, what it is in a few everyday words, and why in one sentence. */
export interface Missing { id: string; what: string; why: string }

/** What a capability is, as it reads after "Needs". Any other one is named by its title from the capability table. */
const WHAT: Readonly<Record<string, string>> = {
  "host.pty": "a terminal", "host.process": "to run other programs", "host.service": "to run a helper program", "host.webview": "web pages in their own window",
  "host.desktop": "to work in other programs", "device.microphone": "a microphone", speech: "speech on this device", "net.listen": "to answer other programs", "host.git": "git", vault: "the vault",
};

/** Why a capability is not offered here, from the host's reason code. A code this version does not know gets the general sentence. */
export function missingWhy(reason: string | undefined): string {
  switch (reason) {
    case "headless": return "Mini is running without its own window here. Open it in the Mini desktop app.";
    case "desktop_only": return "That works only in Mini on a computer.";
    default: return "Mini cannot do this on this computer yet.";
  }
}

/**
 * What `ids` need that this host says it cannot do. Only an explicit `available: false` counts: a capability the host does not
 * mention, or a host too old to say (no map), never makes an app look broken.
 */
export function missingHere(ids: readonly string[], availability: Readonly<Record<string, CapabilityAvailability>> | null | undefined): Missing[] {
  return ids.flatMap((id) => {
    const a = availability?.[id];
    return a && a.available === false ? [{ id, what: WHAT[id] ?? capabilityInfo(id).title, why: missingWhy(a.reason) }] : [];
  });
}
