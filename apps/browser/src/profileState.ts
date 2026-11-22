// Project profiles as live state (Prompt 33). Signals and the reopen guard only, so pages.ts can read them without a cycle;
// the actions (make, switch, clear) are in profiles.ts.
import { signal } from "@preact/signals";
import { PERSONAL, restorePlan, type Identity, type ProjectProfile } from "./core/identity";
import type { Tab } from "./core/types";

export const profiles = signal<ProjectProfile[]>([]);
/** The identity a new tab opens in (the person's last choice in the profile picker). */
export const newTabIdentity = signal<Identity>(PERSONAL);
/** False when this engine cannot keep a project profile apart (macOS before 14 answers `store_unavailable`). */
export const projectsSupported = signal(true);
/** Tabs that wait instead of opening, by id: their project profile is gone. The page shows why. */
export const heldTabs = signal<Record<string, string>>({});

/** Before a page opens: a tab whose project profile is not here waits (true), so it never opens with another profile's accounts. */
export function holdIfProfileMissing(tab: Pick<Tab, "id" | "private" | "agent" | "profile">): boolean {
  const plan = restorePlan(tab, profiles.value);
  const had = heldTabs.value[tab.id];
  if ("hold" in plan) {
    if (had !== plan.hold) heldTabs.value = { ...heldTabs.value, [tab.id]: plan.hold };
    return true;
  }
  if (had) { const { [tab.id]: _gone, ...rest } = heldTabs.value; heldTabs.value = rest; }
  return false;
}
