// Site information, "Agent storage": what agents have saved for this site (agentStorage.ts), as one figure with its room
// ("3 kB of 512 kB used"), and "Show" to open the Agent storage view (AgentStorageView.tsx), where each entry is listed and can be
// removed. A site nothing is saved for shows nothing here, and a private tab or a page that is not on the web shows nothing either:
// agents keep nothing there. The view itself says so in words.
import { Button } from "@mini/kit";
import { AGENT_STORAGE_SITE_MAX } from "../agentStorage";
import { AGENT_READ_FAILED, agentSiteOf, entryCount, storeBytesOf, usageWords } from "../core/agentStorageRows";
import { useAgentStorage } from "./useAgentStorage";

export function AgentStorageSection({ tab, onOpen }: { tab: { url: string; private?: boolean }; onOpen: () => void }) {
  const site = agentSiteOf(tab);
  const { store, failed } = useAgentStorage(site.kind === "site" ? site.origin : undefined);
  if (site.kind !== "site") return null;
  if (!store) {
    return failed ? <div class="muted" style={{ padding: "var(--sp-15) var(--sp-2)", fontSize: "var(--fs-sm)" }}>{AGENT_READ_FAILED}</div> : null;
  }
  const count = entryCount(store);
  if (!count) return null;
  return (
    <div class="agent-storage" style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) var(--sp-2) var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Agent storage</div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
        <span>{count} {count === 1 ? "entry" : "entries"} saved by agents · <span class="muted">{usageWords(storeBytesOf(store), AGENT_STORAGE_SITE_MAX)}</span></span>
        <Button size="sm" kind="ghost" onClick={onOpen}>Show</Button>
      </div>
    </div>
  );
}
