// "Agent storage": the view of what agents have saved for the site the current tab is on (agentStorage.ts). It is opened from the
// page menu, the toolbar menu and the Browser's More menu, from the shell's command bar and the Browser's app menu, with ⌥⌘K
// (Ctrl+Alt+K), and from Site information; all of them send `browser.agentStorage`. Each entry shows its key, whether
// it is for the whole site or one page, its size, when it was saved and the start of its value; the figure says how much of the
// site's room is used. One entry can be removed, and everything for the site can be cleared after a confirmation. It reads again
// whenever an agent writes (useAgentStorage.ts). A private tab or a page that is not on the web gets a plain note instead, since
// agents keep nothing there. Values are the agent's own and are shown only here, to the person.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, useListMotion } from "@mini/kit";
import { AGENT_STORAGE_SITE_MAX, clearSiteStorage, removeSiteEntry } from "../agentStorage";
import {
  AGENT_EMPTY_NOTE, AGENT_NOT_WEB_NOTE, AGENT_PRIVATE_NOTE, AGENT_READ_FAILED, AGENT_STALE_NOTE, agentSiteOf, entryCount, rowScopeWords, rowsOf, savedWords,
  storeBytesOf, usageWords,
} from "../core/agentStorageRows";
import { sizeWords } from "../core/xray";
import { quietToast } from "../live";
import { useOcclusion } from "../tabActions";
import { focusLeaves, useFocusBack } from "./focusFell";
import { useAgentStorage } from "./useAgentStorage";
import { ListFilterField } from "./ListFilterField";
import { AGENT_FILTER_FROM, agentFilterCount, matchesAgentRow } from "./agentStorageFilter";

/** `tab` is the tab the person is on; the view follows it, so going to another site shows that site's storage. */
export function AgentStorageView({ tab, onClose }: { tab: { url: string; private?: boolean } | null | undefined; onClose: () => void }) {
  useOcclusion(true, "agent-storage");
  const site = agentSiteOf(tab);
  const origin = site.kind === "site" ? site.origin : undefined;
  const { store, failed, reload } = useAgentStorage(origin);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const [query, setQuery] = useState("");
  // Another site is another question: an answer given to the last one never carries over.
  useEffect(() => { setConfirming(false); setProblem(undefined); setQuery(""); }, [origin]);
  // "Saved 5 minutes ago" is worked out when the list is drawn, so draw it again every minute while the dialog stays open.
  const [, setMinute] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setMinute((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const count = store ? entryCount(store) : 0;
  const searchable = count >= AGENT_FILTER_FROM;
  const rows = store ? rowsOf(store).filter((r) => !searchable || matchesAgentRow(r, query)) : [];
  const list = useRef<HTMLUListElement>(null), end = useRef<HTMLSpanElement>(null);
  // Every button is off while a change runs, and then a row goes, or all of them: the keyboard goes on to the next row, else to Close.
  useFocusBack(busy);
  const [over, goOn] = useState<{ at: number }>();
  useLayoutEffect(() => {
    if (!over || !focusLeaves()) return;
    const left = list.current?.querySelectorAll("button");
    (left?.[Math.min(over.at, left.length - 1)] ?? end.current?.querySelector("button"))?.focus({ preventScroll: true });
  }, [over]);
  useListMotion(list, rows.map((r) => r.id), { view: query });
  const change = async (work: () => Promise<unknown>, done: string, at = 0) => {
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
      goOn({ at });
    }
  };
  const footer = site.kind === "site" && confirming
    ? <>
      <Button disabled={busy} onClick={() => setConfirming(false)}>Keep them</Button>
      <Button kind="danger" disabled={busy} onClick={() => void change(() => clearSiteStorage(site.origin), "Cleared what agents saved for this site")}>Clear everything</Button>
    </>
    : <>
      {site.kind === "site" && count > 0 && <Button kind="ghost" disabled={busy} onClick={() => setConfirming(true)}>Clear all for {site.host}…</Button>}
      <span ref={end} style={{ display: "contents" }}><Button kind="primary" onClick={onClose}>Close</Button></span>
    </>;
  return (
    <Dialog title="Agent storage" sub={site.kind === "site" ? `Notes agents saved for ${site.host}` : "Notes agents save for a site"} width={520} onClose={onClose} footer={footer}
      alert={confirming}>
      {site.kind === "private" && <div class="muted">{AGENT_PRIVATE_NOTE}</div>}
      {site.kind === "not-web" && <div class="muted">{AGENT_NOT_WEB_NOTE}</div>}
      {site.kind === "site" && !store && (failed
        ? <div role="alert" style={{ color: "var(--danger-ink)" }}>
          {AGENT_READ_FAILED} <Button size="sm" kind="ghost" onClick={() => void reload().then(() => goOn({ at: 0 }))}>Try again</Button>
        </div>
        : <div class="muted" role="status">Looking…</div>)}
      {site.kind === "site" && store && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          {count === 0 && <div class="muted">{AGENT_EMPTY_NOTE}</div>}
          {count > 0 && <Figure used={storeBytesOf(store)} count={count} />}
          {failed && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>{AGENT_STALE_NOTE}</div>}
          {confirming && count > 0 && (
            <div role="alert" style={{ fontSize: "var(--fs-sm)" }}>
              Clear all {count} {count === 1 ? "entry" : "entries"} agents saved for {site.host}, including those kept for single pages? This can't be undone.
            </div>
          )}
          {searchable && (
            <ListFilterField value={query} onInput={setQuery} label={`Search what agents saved for ${site.host}`} placeholder="Search keys, pages and values"
              count={agentFilterCount(rows.length, count, query)} />
          )}
          {searchable && rows.length === 0 && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>Nothing saved matches “{query.trim()}”.</div>}
          {rows.length > 0 && (
            <ul ref={list} aria-label={`Saved by agents for ${site.host}`} style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
              {rows.map((r, i) => (
                <li key={r.id} data-flip-key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{r.key}</span>
                    <span class="muted"> · {rowScopeWords(r)} · {sizeWords(r.bytes)} · saved {savedWords(r.at, Date.now())}</span>
                    <div class="muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.preview}>{r.preview}</div>
                  </span>
                  <Button size="sm" kind="ghost" disabled={busy} label={`Remove ${r.key}${r.scope === "page" ? ` for ${r.path}` : ""}`}
                    onClick={() => void change(() => removeSiteEntry(site.origin, r.scope, r.path, r.key), "Removed", i)}>Remove</Button>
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
