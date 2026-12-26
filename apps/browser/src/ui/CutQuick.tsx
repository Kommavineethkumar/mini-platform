// Labs: X-ray, the shield's quick view (BRW-20, browse.html#xray; core/xrayQuick.ts). The address field's shield opens
// this instead of the whole of site information: what the cuts stopped on this page by kind, how many sites are cut
// here, and one switch, "Cuts on for news.test", that pauses or resumes this site's cuts (the same pause as site
// information's Pause cuts, xrayCuts.ts `setPaused`), then offers Reload. Nothing changes until the person's press;
// Reload is a press of its own. The engine's counts are read once when this opens, counts only, never stored, and the
// Agent gets nothing. "Site information" opens the full panel in its place.
import { useComputed } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox } from "@mini/kit";
import { pageSiteOf } from "../core/cuts";
import { CANT_CUT_NOTE, OUTSIDE_NOTE, QUICK_LABEL, READING, READ_FAILED, READ_UNSUPPORTED, TOGGLE_SUB, changeNote, cutsLine, kindSites, kindWords, quickHead, stoppedKinds, toggleLabel, type QuickChange } from "../core/xrayQuick";
import { NO_STOPPED, stoppedOf, type Stopped } from "../core/xrayStopped";
import { pages } from "../pages";
import { activeTab, settings } from "../state";
import { wv } from "../webview";
import { blockedHostsFor, cuts, cutsForPage, cutUnsupported, everywhere, letThrough, noteStopped, paused, privateCuts, privateEverywhere, privateLetThrough, privatePaused, reloadPage, setPaused } from "../xrayCuts";
import { Popup } from "./common";

type Read = { stops: Stopped } | "failed" | "unsupported" | null;

type CutQuickProps = { tab: { id: string; url: string }; x: number; y: number; onClose(): void; onMore(): void };

export function CutQuick(props: CutQuickProps) {
  const { tab } = props;
  const wvId = useComputed(() => pages.value[tab.id]?.wvId).value;
  const completion = useComputed(() => pages.value[tab.id]?.loadCompletion).value;
  const loading = useComputed(() => pages.value[tab.id]?.loading === true).value;
  // The same WebView and address can hold a new document. Retire its counts (and the old reload offer) on a load,
  // even when the engine reports only the completion.
  return <CutQuickPage key={JSON.stringify([tab.id, tab.url, wvId, completion, loading])} {...props} wvId={wvId} completion={completion} loading={loading} />;
}

function CutQuickPage({ tab, x, y, onClose, onMore, wvId, completion, loading }: CutQuickProps & { wvId?: string; completion?: number; loading: boolean }) {
  const on = settings.value.labsXray === true;
  const [read, setRead] = useState<Read>(null);
  const [attempt, setAttempt] = useState(0);
  const [change, setChange] = useState<QuickChange | null>(null);
  const [reloadState, setReloadState] = useState<"pending" | "failed" | null>(null);
  const reloadPending = useRef(false);
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const leave = (next: () => void) => {
    if (!live.current) return;
    live.current = false;
    next();
  };
  const currentPage = () => {
    const active = activeTab.peek(), info = pages.peek()[tab.id];
    return live.current && settings.peek().labsXray === true && active?.id === tab.id &&
      active.url === tab.url && info?.wvId === wvId && info?.loadCompletion === completion && !info?.loading;
  };
  // The switch going off closes this, like the shield it hangs from.
  useEffect(() => { if (!on) leave(onClose); }, [on]);
  useEffect(() => {
    if (!wvId || !on || loading || !currentPage()) return;
    let listening = true;
    setRead(null);
    wv.origins(wvId).then(
      (r) => {
        if (!listening || !currentPage()) return;
        noteStopped(wvId, r);
        setRead({ stops: stoppedOf(r, blockedHostsFor(cutsForPage(wvId))) });
      },
      (e: { code?: string }) => { if (listening && currentPage()) setRead(e?.code === "unsupported" ? "unsupported" : "failed"); },
    );
    return () => { listening = false; };
  }, [wvId, on, attempt, completion, loading]);
  if (!on) return null;
  // Follow the lists, so a pause made here or elsewhere shows at once.
  void cuts.value; void privateCuts.value; void paused.value; void privatePaused.value; void everywhere.value; void privateEverywhere.value; void letThrough.value; void privateLetThrough.value;
  const pc = wvId ? cutsForPage(wvId) : null;
  const page = pc?.page || pageSiteOf(tab.url);
  const cannotCut = !!wvId && cutUnsupported.value.has(wvId);
  const cutsOff = pc?.paused === true;
  const toggle = (want: boolean) => {
    if (!wvId) return;
    setPaused(wvId, !want);
    setChange(want ? "on" : "off");
  };
  const reload = async () => {
    if (!wvId || reloadPending.current || !currentPage()) return;
    reloadPending.current = true;
    setReloadState("pending");
    try {
      await reloadPage(wvId);
      if (currentPage()) setReloadState(null);
    } catch {
      if (currentPage()) setReloadState("failed");
    } finally { reloadPending.current = false; }
  };
  const kinds = read && typeof read === "object" && !cutsOff ? stoppedKinds(read.stops) : [];
  const head = cutsOff ? quickHead(NO_STOPPED, page, true) : !wvId ? READ_UNSUPPORTED : read === null ? READING : read === "failed" ? READ_FAILED : read === "unsupported" ? READ_UNSUPPORTED : quickHead(read.stops, page, cutsOff);
  return (
    <Popup label={QUICK_LABEL} x={x} y={y} width={300} onClose={() => leave(onClose)}>
      <div class="xray-quick" style={{ padding: "var(--sp-2) var(--sp-2) var(--sp-15)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
        <div class="sec-title" style={{ padding: 0 }}>{`Cuts on ${page}`}</div>
        <div class="xray-quick-head" role="status" style={{ fontSize: "var(--fs-sm)" }}>{head}</div>
        {read === "failed" && !cutsOff && <div><Button size="sm" kind="ghost" onClick={() => { setRead(null); setAttempt(n => n + 1); }}>Retry counts</Button></div>}
        {kinds.length > 0 && (
          <ul class="xray-quick-kinds" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
            {kinds.map((k) => (
              <li key={k.name} class="xray-quick-kind" title={kindWords(k)} style={{ display: "grid", gridTemplateColumns: "1fr auto", columnGap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
                <span class="xray-quick-name">{k.name}</span>
                <span class="xray-quick-n">{k.count}</span>
                <span class="xray-quick-sites muted" style={{ gridColumn: "1 / -1", fontSize: "var(--fs-meta)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{kindSites(k)}</span>
              </li>
            ))}
          </ul>
        )}
        {pc && <div class="xray-quick-cuts muted" style={{ fontSize: "var(--fs-meta)" }}>{cutsLine(pc.sites.length, pc.everywhere.length)}</div>}
        {cannotCut && <div class="xray-quick-note muted" style={{ fontSize: "var(--fs-meta)" }}>{CANT_CUT_NOTE}</div>}
        {pc && !cannotCut && (
          <div class="xray-quick-switch">
            <Checkbox checked={!cutsOff} disabled={pc.pausedOutside} onChange={toggle} label={toggleLabel(page)} sub={pc.pausedOutside ? OUTSIDE_NOTE : TOGGLE_SUB} />
          </div>
        )}
        {change && (
          <div class="xray-quick-done" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
            <div class="muted" role="status" style={{ fontSize: "var(--fs-meta)" }}>{changeNote(change)}</div>
            {reloadState === "failed" && <div role="alert" style={{ fontSize: "var(--fs-sm)" }}>Couldn’t confirm the page reloaded. You can try again.</div>}
            <div><Button size="sm" kind="ghost" busy={reloadState === "pending"} onClick={() => void reload()}>{reloadState === "pending" ? "Reloading…" : "Reload"}</Button></div>
          </div>
        )}
      </div>
      <div style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-1) var(--sp-2) var(--sp-15)" }}>
        <Button size="sm" kind="ghost" title="Every site this page reached, and every cut" onClick={() => leave(onMore)}>Site information</Button>
      </div>
    </Popup>
  );
}
