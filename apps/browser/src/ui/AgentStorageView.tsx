// "Agent storage": the view of what agents have saved for the site the current tab is on (agentStorage.ts). It is opened from the
// page menu, the toolbar menu, the shortcut and the command bar, right beside Developer Tools. Each entry shows its key, whether
// it is for the whole site or one page, its size, when it was saved and the start of its value; the figure says how much of the
// site's room is used. One entry can be removed, and everything for the site can be cleared after a confirmation. It reads again
// whenever an agent writes (useAgentStorage.ts). A private tab or a page that is not on the web gets a plain note instead, since
// agents keep nothing there. Values are the agent's own and are shown only here, to the person.
import { useEffect, useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { AGENT_STORAGE_SITE_MAX, clearSiteStorage, removeSiteEntry } from "../agentStorage";
import {
  AGENT_EMPTY_NOTE, AGENT_NOT_WEB_NOTE, AGENT_PRIVATE_NOTE, AGENT_READ_FAILED, AGENT_STALE_NOTE, agentSiteOf, entryCount, rowScopeWords, rowsOf, savedWords,
  storeBytesOf, usageWords,
} from "../core/agentStorageRows";
import { sizeWords } from "../core/xray";
import { quietToast } from "../live";
import { mini } from "../mini";
import { useOcclusion } from "../tabActions";
import { useAgentStorage } from "./useAgentStorage";

const storageScope = () => {
  const { account, org, workspace, project } = mini.context ?? {};
  return JSON.stringify([account, org, workspace, project]);
};

/** `tab` is the tab the person is on; the view follows it, so going to another site shows that site's storage. */
export function AgentStorageView({ tab, onClose }: { tab: { url: string; private?: boolean } | null | undefined; onClose: () => void }) {
  useOcclusion(true, "agent-storage");
  const site = agentSiteOf(tab);
  const origin = site.kind === "site" ? site.origin : undefined;
  const { store, failed, reload } = useAgentStorage(origin);
  const scope = storageScope();
  const read = useMemo(() => ({ live: true, pending: false }), [origin, scope]);
  const [checking, setChecking] = useState<typeof read>();
  useLayoutEffect(() => () => { read.live = false; }, [read]);
  const current = () => read.live && storageScope() === scope;
  const retryRead = async () => {
    if (!origin || !failed || read.pending || !current()) return;
    read.pending = true;
    setChecking(read);
    try { await reload(current); }
    finally {
      read.pending = false;
      if (read.live) setChecking(undefined);
    }
  };
  const checkingRead = checking === read;
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  // Another site is another question: an answer given to the last one never carries over.
  useEffect(() => { setConfirming(false); setProblem(undefined); }, [origin]);
  const count = store ? entryCount(store) : 0;
  const change = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
      setConfirming(false);
      quietToast(done);
    } catch (e) {
      setProblem((e as Error)?.message || "That didn't work. Try again.");
    } finally {
      setBusy(false);
      await reload();
    }
  };
  const footer = site.kind === "site" && confirming
    ? <>
      <Button disabled={busy} onClick={() => setConfirming(false)}>Keep them</Button>
      <Button kind="danger" disabled={busy} onClick={() => void change(() => clearSiteStorage(site.origin), "Cleared what agents saved for this site")}>Clear everything</Button>
    </>
    : <>
      {site.kind === "site" && count > 0 && <Button kind="ghost" disabled={busy} onClick={() => setConfirming(true)}>Clear all for {site.host}…</Button>}
      <Button kind="primary" onClick={onClose}>Close</Button>
    </>;
  return (
    <Dialog title="Agent storage" sub={site.kind === "site" ? `Notes agents saved for ${site.host}` : "Notes agents save for a site"} width={520} onClose={onClose} footer={footer}
      alert={confirming}>
      {site.kind === "private" && <div class="muted">{AGENT_PRIVATE_NOTE}</div>}
      {site.kind === "not-web" && <div class="muted">{AGENT_NOT_WEB_NOTE}</div>}
      {site.kind === "site" && !store && (failed
        ? <div role="alert" style={{ color: "var(--danger-ink)" }}>
          {checkingRead ? "Checking saved notes…" : AGENT_READ_FAILED}
          {" "}<Button size="sm" kind="ghost" disabled={checkingRead} onClick={() => void retryRead()}>Try again</Button>
        </div>
        : <div class="muted" role="status">Looking…</div>)}
      {site.kind === "site" && store && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          {count === 0 && <div class="muted">{AGENT_EMPTY_NOTE}</div>}
          {count > 0 && <Figure used={storeBytesOf(store)} count={count} />}
          {failed && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
            <span role="status">{checkingRead ? "Checking for newer saved notes…" : AGENT_STALE_NOTE}</span>
            {" "}<Button size="sm" kind="ghost" disabled={checkingRead} onClick={() => void retryRead()}>Retry saved notes</Button>
          </div>}
          {confirming && count > 0 && (
            <div role="alert" style={{ fontSize: "var(--fs-sm)" }}>
              Clear all {count} {count === 1 ? "entry" : "entries"} agents saved for {site.host}, including those kept for single pages? This can't be undone.
            </div>
          )}
          {count > 0 && (
            <ul aria-label={`Saved by agents for ${site.host}`} style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
              {rowsOf(store).map((r) => (
                <li key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{r.key}</span>
                    <span class="muted"> · {rowScopeWords(r)} · {sizeWords(r.bytes)} · saved {savedWords(r.at, Date.now())}</span>
                    <div class="muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.preview}>{r.preview}</div>
                  </span>
                  <Button size="sm" kind="ghost" disabled={busy} label={`Remove ${r.key}${r.scope === "page" ? ` for ${r.path}` : ""}`}
                    onClick={() => void change(() => removeSiteEntry(site.origin, r.scope, r.path, r.key), "Removed")}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
          {problem && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)" }}>{problem}</div>}
        </div>
      )}
    </Dialog>
  );
}

/** How much of the site's room is used, as words and as a bar. */
function Figure({ used, count }: { used: number; count: number }) {
  const share = Math.min(100, Math.round((used / AGENT_STORAGE_SITE_MAX) * 100));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
      <span>{count} {count === 1 ? "entry" : "entries"} · <span class="muted">{usageWords(used, AGENT_STORAGE_SITE_MAX)}</span></span>
      <meter aria-label="Room used for this site" min={0} max={AGENT_STORAGE_SITE_MAX} high={AGENT_STORAGE_SITE_MAX * 0.9} value={Math.min(used, AGENT_STORAGE_SITE_MAX)}
        title={`${share}% used`} style={{ width: "100%", height: 8 }} />
    </div>
  );
}
