// Labs: X-ray (browse.html#xray), first step: in site information, the other sites this page sent requests to. The
// engine host counts origins per document (CONTRACT § 3.1.1 `origins`); core/xray.ts groups them into sites. Read when the
// panel opens, never stored. Blocking and the hold-to-see view build on this later.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { siteDetail, xrayOf, xraySummary, type Xray } from "../core/xray";
import { wv } from "../webview";

/** Rows shown before "Show all". */
export const XRAY_FIRST = 5;

export function XraySection({ wvId }: { wvId: string }) {
  const [x, setX] = useState<Xray | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    wv.origins(wvId).then(
      (r) => { if (live) setX(xrayOf(r)); },
      (e: { code?: string; message?: string }) => { if (live) setFailed(e?.code === "unsupported" ? "This page's engine can't show this." : "Couldn't read this page's requests just now."); },
    );
    return () => { live = false; };
  }, [wvId]);
  const shown = x ? (all ? x.sites : x.sites.slice(0, XRAY_FIRST)) : [];
  return (
    <div class="xray" style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) var(--sp-2) var(--sp-15)" }} aria-live="polite">
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Other sites this page reached</div>
      {!x && !failed && <div class="muted" style={{ fontSize: 12.5 }}>Looking…</div>}
      {failed && <div class="muted" style={{ fontSize: 12.5 }}>{failed}</div>}
      {x && <div style={{ fontSize: 12.5 }}>{xraySummary(x)}</div>}
      {shown.length > 0 && (
        <ul class="xray-list" aria-label="Other sites" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {shown.map((s) => (
            <li key={s.site} title={s.origins.join("\n")} style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-2)", fontSize: 12.5 }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{s.site} <span class="muted">· {siteDetail(s)}</span></span>
              <span class="muted" title={`${s.count} ${s.count === 1 ? "request" : "requests"}`}>{s.count}</span>
            </li>
          ))}
        </ul>
      )}
      {x && x.sites.length > XRAY_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${x.sites.length}`}</Button>}
      {x && !x.complete && <div class="muted" style={{ fontSize: 11.5, paddingTop: "var(--sp-1)" }}>This computer's engine may miss some requests.</div>}
      <div class="muted" style={{ fontSize: 11.5, paddingTop: "var(--sp-1)" }}>Counted since this page loaded. Only sites and counts, gone when the page closes.</div>
    </div>
  );
}
