// Site information, "Agent storage": what agents have saved for this site (agentStorage.ts), as one figure with its room
// ("3 kB of 512 kB used"), and "Show" to open the Agent storage view (AgentStorageView.tsx), where each entry is listed and can be
// removed. A site nothing is saved for shows nothing here, and a private tab or a page that is not on the web shows nothing either:
// agents keep nothing there. The view itself says so in words. A read that fails says so and offers "Retry storage", which
// only answers for the site and workspace it was pressed in.
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { AGENT_STORAGE_SITE_MAX } from "../agentStorage";
import { AGENT_READ_FAILED, agentSiteOf, entryCount, storeBytesOf, usageWords } from "../core/agentStorageRows";
import { useAgentStorage } from "./useAgentStorage";
import { mini } from "../mini";

const storageScope = () => {
  const { account, org, workspace, project } = mini.context ?? {};
  return JSON.stringify([account, org, workspace, project]);
};

export function AgentStorageSection({ tab, onOpen }: { tab: { url: string; private?: boolean }; onOpen: () => void }) {
  const site = agentSiteOf(tab);
  const origin = site.kind === "site" ? site.origin : undefined;
  const { store, failed, reload } = useAgentStorage(origin);
  const scope = storageScope();
  const readRetry = useMemo(() => ({ current: true, pending: false }), [origin, scope]);
  const [checkingRead, setCheckingRead] = useState<typeof readRetry>();
  useLayoutEffect(() => () => { readRetry.current = false; }, [readRetry]);
  const retryCurrent = () => readRetry.current && storageScope() === scope;
  const retryRead = async () => {
    if (!origin || !retryCurrent() || readRetry.pending) return;
    readRetry.pending = true;
    setCheckingRead(readRetry);
    try { await reload(retryCurrent); }
    finally {
      readRetry.pending = false;
      if (readRetry.current) setCheckingRead(undefined);
    }
  };
  if (site.kind !== "site") return null;
  if (!store) {
    const checking = checkingRead === readRetry;
    return failed ? <div class="muted" style={{ padding: "var(--sp-15) var(--sp-2)", fontSize: "var(--fs-sm)" }}>
      {checking ? <span role="status">Checking saved storage…</span> : <span>{AGENT_READ_FAILED}</span>}
      {" "}<Button size="sm" kind="ghost" disabled={checking} onClick={() => void retryRead()}>Retry storage</Button>
    </div> : null;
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
