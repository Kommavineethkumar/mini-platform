// Plain-sentence descriptions of SDK capabilities (L2 "permissions listed by capability with a plain sentence").
// The table is shared with Builder's install preview and lives in sdk/types/capabilities.ts. The shell adds what only it
// knows: the names of the actions an app may use in other apps (state/actionNames.ts), and the consent line for top bar
// alerts, which is not a capability and so not in the table.
import { capabilityInfo as shared, type CapInfo } from "@mini/types";
import { CONSENT_ID } from "@mini/types/topbarActivities";
import { namesFor } from "../../state/actionNames";

export { capabilitySummary, constraintsOf, type CapInfo } from "@mini/types";

/** An update's line for actions an agent would be asked about less (crates/mini-host/src/updates.rs `ASKS_LESS_ID`): no capability either. */
export const ASKS_LESS_ID = "agent.asks";

export function capabilityInfo(id: string, c: Parameters<typeof shared>[1] = {}): CapInfo {
  if (id === CONSENT_ID) return { id, title: "Top bar alerts", sentence: "Show alerts in the top bar when something happens", sensitive: false };
  if (id === ASKS_LESS_ID) return { id, title: "Fewer questions from your agent", sentence: "Your agent may run some of this app's actions without asking you first", sensitive: true };
  if (id !== "actions.invoke") return shared(id, c);
  const k = { ...((c.constraints as object | undefined) ?? {}), ...c } as { actions?: unknown };
  const ids = Array.isArray(k.actions) ? k.actions.map(String) : [];
  return shared(id, ids.length ? { ...c, actionNames: namesFor(ids) } as typeof c : c);
}
