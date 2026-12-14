// Site information, "Agent storage": what agents have saved for this site (agentStorage.ts), as one figure with its room
// ("3 kB of 512 kB used"). "Show" lists each entry (its key, where it applies, size, when, and the start of its value), each with
// Remove, and "Clear all" empties the site. A site nothing is saved for shows nothing at all, and a private tab or a page that is
// not on the web shows nothing either: agents keep nothing there. Values are the agent's own, shown only here, on the person's press.
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { AGENT_STORAGE_SITE_MAX, clearSiteStorage, removeSiteEntry } from "../agentStorage";
import { agentSiteOf, entryCount, rowsOf, savedWords, storeBytesOf, usageWords } from "../core/agentStorageRows";
import { quietToast } from "../live";
import { useAgentStorage } from "./useAgentStorage";
import { mini } from "../mini";

const storageScope = () => {
  const { account, org, workspace, project } = mini.context ?? {};
  return JSON.stringify([account, org, workspace, project]);
};

export function AgentStorageSection({ tab }: { tab: { url: string; private?: boolean } }) {
  const site = agentSiteOf(tab);
  const origin = site.kind === "site" ? site.origin : undefined;
  const { store, failed, reload } = useAgentStorage(origin);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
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
      {checking ? <span role="status">Checking saved storage…</span> : <span>Couldn't read what agents saved for this site.</span>}
      {" "}<Button size="sm" kind="ghost" disabled={checking} onClick={() => void retryRead()}>Retry storage</Button>
    </div> : null;
  }
  const count = entryCount(store);
  if (!count) return null;
  const rows = rowsOf(store);
  const change = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
      quietToast(done);
    } catch (e) {
      setProblem((e as Error)?.message || "That didn't work. Try again.");
    } finally {
      setBusy(false);
      await reload();
    }
  };
  return (
    <div class="agent-storage" style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) var(--sp-2) var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Agent storage</div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
        <span>{count} {count === 1 ? "entry" : "entries"} saved by agents · <span class="muted">{usageWords(storeBytesOf(store), AGENT_STORAGE_SITE_MAX)}</span></span>
        <Button size="sm" kind="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Button>
      </div>
      {open && (
        <>
          <ul aria-label="Saved by agents for this site" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
            {rows.map((r) => (
              <li key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: "var(--fw-semibold)" }}>{r.key}</span>
                  <span class="muted"> · {r.scope === "page" ? `This page only (${r.path})` : r.scopeWords} · {savedWords(r.at, Date.now())}</span>
                  <div class="muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.preview}>{r.preview}</div>
                </span>
                <Button size="sm" kind="ghost" disabled={busy} aria-label={`Remove ${r.key}`} onClick={() => void change(() => removeSiteEntry(site.origin, r.scope, r.path, r.key), "Removed")}>Remove</Button>
              </li>
            ))}
          </ul>
          <div style={{ paddingTop: "var(--sp-1)" }}>
            <Button size="sm" kind="ghost" disabled={busy} onClick={() => void change(() => clearSiteStorage(site.origin), "Cleared what agents saved for this site")}>Clear all for {site.host}</Button>
          </div>
        </>
      )}
      {problem && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)", paddingTop: "var(--sp-1)" }}>{problem}</div>}
    </div>
  );
}
