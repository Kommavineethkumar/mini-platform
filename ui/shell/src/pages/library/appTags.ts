// The small tags on a Library card and in an app's details that help someone choose (idea: app tags). At most two, in plain words,
// and only for what is not the usual: it works while no window of it is open, or it reaches the computer itself. When this
// computer cannot do something the app says it needs (`requires`), that comes first and stands alone, with the reason in the details.
// Read from the manifest and the host's own answer; nothing here installs, blocks or allows anything.
import type { CapabilityAvailability } from "@mini/types";
import { missingHere, type Missing } from "@mini/types/missing";
import { requiresOf } from "@mini/types/requires";
import { askedCapabilities, kindOf, type RichEntry } from "./logic";

export type AppTagId = "missing" | "background" | "computer";
export interface AppTag { id: AppTagId; label: string; title: string; kind?: "warn" }

/** Capabilities that reach the computer Mini runs on beyond files: a terminal, programs, other apps' windows, the microphone. */
const COMPUTER = new Set(["host.pty", "host.process", "host.service", "host.desktop", "device.microphone"]);

type Tagged = Pick<RichEntry, "kind" | "capabilities"> & { manifest?: unknown };
type Availability = Readonly<Record<string, CapabilityAvailability>> | null | undefined;

const hasTriggers = (m: unknown): boolean => {
  const t = (m as { background?: { triggers?: unknown } } | null | undefined)?.background?.triggers;
  return Array.isArray(t) && t.length > 0;
};

/** What this app says it cannot work without and this computer does not offer. */
export const missingFor = (e: Tagged, availability: Availability): Missing[] => missingHere(requiresOf(e.manifest), availability);

export function appTags(e: Tagged, availability?: Availability): AppTag[] {
  const missing = missingFor(e, availability);
  if (missing.length) return [{ id: "missing", label: "Not on this computer", title: missingLine(missing), kind: "warn" }];
  const out: AppTag[] = [];
  if (kindOf(e) === "service" || hasTriggers(e.manifest)) out.push({ id: "background", label: "Works in the background", title: "It can do its work while Mini is running, with no window of its own open." });
  const uses = (askedCapabilities(e) ?? []).some((c) => COMPUTER.has(c.id));
  if (uses) out.push({ id: "computer", label: "Uses this computer", title: "It uses something of this computer itself, such as a terminal, a program or the microphone." });
  return out;
}

/** "Needs a terminal. That works only in Mini on a computer.": what is needed, then each reason once. */
export function missingLine(missing: readonly Missing[]): string {
  const whys = [...new Set(missing.map((m) => m.why))];
  const names = missing.map((m) => m.what);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
  return list ? `Needs ${list}. ${whys.join(" ")}` : "";
}
