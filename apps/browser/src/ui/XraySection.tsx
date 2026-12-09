// Labs: X-ray (browse.html#xray), first step: in site information, the other sites this page sent requests to. The
// engine host counts origins per document (CONTRACT § 3.1.1 `origins`); core/xray.ts groups them into sites. Read when the
// panel opens, never stored. "Show on the page" asks the engine to outline, on the page itself, each visible frame, image
// or video that loads from another site (CONTRACT `overlay` `xray`), until pressed again or the panel closes. "Kept on
// this device" is what the engine keeps for those sites: cookie counts per site and how long the longest lasts, and the
// page's storage sizes (CONTRACT `stored`), never a name or a value. "Cut" stops pages of this site loading anything
// more from another site (xrayCuts.ts, CONTRACT `setBlocked`), kept for the site until "Uncut".
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { dataLines, lastsWords, siteDetail, storedLines, storedSites, xrayOf, xraySummary, type Xray } from "../core/xray";
import { wv, type StoredResult } from "../webview";
import { cuts, cutsForPage, cutUnsupported, privateCuts, setCut } from "../xrayCuts";

/** Rows shown before "Show all". */
export const XRAY_FIRST = 5;

export function XraySection({ wvId }: { wvId: string }) {
  const [x, setX] = useState<Xray | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [onPage, setOnPage] = useState(false);
  const [drawFailed, setDrawFailed] = useState(false);
  const [stored, setStored] = useState<StoredResult | "unsupported" | "failed" | null>(null);
  useEffect(() => {
    let live = true;
    wv.origins(wvId).then(
      (r) => { if (live) setX(xrayOf(r)); },
      (e: { code?: string; message?: string }) => { if (live) setFailed(e?.code === "unsupported" ? "This page's engine can't show this." : "Couldn't read this page's requests just now."); },
    );
    wv.stored(wvId).then(
      (r) => { if (live) setStored(r); },
      (e: { code?: string }) => { if (live) setStored(e?.code === "unsupported" ? "unsupported" : "failed"); },
    );
    return () => { live = false; };
  }, [wvId]);
  // The outlines go when the panel closes: they are for looking, not a mode the page stays in.
  useEffect(() => {
    if (!onPage) return;
    return () => { void wv.overlay(wvId, { xray: false }).catch(() => {}); };
  }, [wvId, onPage]);
  const toggleOnPage = () => {
    const next = !onPage;
    wv.overlay(wvId, { xray: next }).then(() => { setDrawFailed(false); setOnPage(next); }, () => { setDrawFailed(true); setOnPage(false); });
  };
  const shown = x ? (all ? x.sites : x.sites.slice(0, XRAY_FIRST)) : [];
  // Read so the panel follows cuts made here or in another view.
  void cuts.value; void privateCuts.value;
  const { page, sites: cut } = cutsForPage(wvId);
  const cannotCut = cutUnsupported.value.has(wvId);
  return (
    <div class="xray" style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) var(--sp-2) var(--sp-15)" }} aria-live="polite">
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Other sites this page reached</div>
      {!x && !failed && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Looking…</div>}
      {failed && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{failed}</div>}
      {x && <div style={{ fontSize: "var(--fs-sm)" }}>{xraySummary(x)}</div>}
      {shown.length > 0 && (
        <ul class="xray-list" aria-label="Other sites" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {shown.map((s) => (
            <li key={s.site} title={s.origins.join("\n")} style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{s.site} <span class="muted">· {siteDetail(s)}</span></span>
              <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
                <span class="muted" title={`${s.count} ${s.count === 1 ? "request" : "requests"}`}>{s.count}</span>
                {page && !cut.includes(s.site) && <Button size="sm" kind="ghost" title={`Pages of ${page} load nothing more from ${s.site}`} onClick={() => setCut(wvId, s.site, true)}>Cut</Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {x && x.sites.length > XRAY_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${x.sites.length}`}</Button>}
      {x && x.sites.length > 0 && <Button size="sm" kind="ghost" pressed={onPage} onClick={toggleOnPage}>Show on the page</Button>}
      {drawFailed && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>This page can't show outlines right now.</div>}
      {cut.length > 0 && <CutPart page={page} cut={cut} onUncut={(site) => setCut(wvId, site, false)} />}
      {cannotCut && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>This computer's engine can't cut sites yet.</div>}
      <StoredPart stored={stored} />
      {x && !x.complete && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>This computer's engine may miss some requests.</div>}
      <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>Counted since this page loaded. Only sites and counts, gone when the page closes. Hold Option (Alt) on the page to see the outlines there.</div>
    </div>
  );
}

/** The sites cut on pages of this site, each with Uncut. A cut site sends nothing, so it may not be in the list above. */
function CutPart({ page, cut, onUncut }: { page: string; cut: string[]; onUncut: (site: string) => void }) {
  return (
    <div class="xray-cut" style={{ paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Cut on {page}</div>
      <ul aria-label="Cut sites" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
        {cut.map((site) => (
          <li key={site} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{site}</span>
            <Button size="sm" kind="ghost" title={`Let pages of ${page} load from ${site} again`} onClick={() => onUncut(site)}>Uncut</Button>
          </li>
        ))}
      </ul>
      <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-05)" }}>Pages of {page} load nothing more from these sites. Reload to see this page without what they already sent.</div>
    </div>
  );
}

/** "Kept on this device": cookie counts per site and storage sizes, as the engine counted them just now. */
function StoredPart({ stored }: { stored: StoredResult | "unsupported" | "failed" | null }) {
  const [all, setAll] = useState(false);
  if (stored === null) return null;
  const lines = typeof stored === "string" ? [] : storedLines(stored);
  const sites = typeof stored === "string" ? [] : storedSites(stored);
  const data = typeof stored === "string" ? [] : dataLines(stored);
  const shown = all ? sites : sites.slice(0, XRAY_FIRST);
  return (
    <div class="xray-stored" style={{ paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Kept on this device</div>
      {stored === "unsupported" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This page's engine can't show this.</div>}
      {stored === "failed" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Couldn't read what's kept just now.</div>}
      {typeof stored !== "string" && !lines.length && !data.length && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Nothing Mini can see</div>}
      {lines.map((l) => <div key={l} style={{ fontSize: "var(--fs-sm)" }}>{l}</div>)}
      {shown.length > 0 && (
        <ul class="xray-cookies" aria-label="Cookies by site" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {shown.map((s) => (
            <li key={s.site} style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{s.site}{s.own ? " (this site)" : ""} {s.longestDays > 0 && <span class="muted">· lasts {lastsWords(s.longestDays)}</span>}</span>
              <span class="muted" title={`${s.count} ${s.count === 1 ? "cookie" : "cookies"}`}>{s.count}</span>
            </li>
          ))}
        </ul>
      )}
      {sites.length > XRAY_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${sites.length}`}</Button>}
      {data.length > 0 && (
        <ul class="xray-data" aria-label="Other data by site" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {data.map((l) => <li key={l} style={{ fontSize: "var(--fs-sm)" }}>{l}</li>)}
        </ul>
      )}
      {typeof stored !== "string" && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>Read from this device just now: counts only, never what they hold.</div>}
    </div>
  );
}
