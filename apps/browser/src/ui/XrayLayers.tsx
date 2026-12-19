// Labs: X-ray (browse.html#xray), scripts as layers, in site information under the other sites: the script files this
// page loaded, folded into this site, each purpose Mini's bundled list knows (ads, analytics and so on) and the sites it
// doesn't know, with how many and how large (core/xrayLayers.ts). Read once from the engine's request log when the panel
// has this page's counts, cut down to sites at once and never stored. With `cutting` (site information passes it when
// this page can cut and its cuts aren't paused), each other sites' layer has Cut: one press cuts that layer's sites on
// this site through the existing cut path (BRW-20, "cut a thread"), then Reload and Undo, which lifts only what that
// press cut and still holds here. With `widen`, that row also has Cut everywhere, which cuts the same sites on every site on
// a second press (ui/XrayCutDone.tsx); its Undo puts them back to this site only. Nothing is cut until the press, and
// nothing touches the Agent.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { wv, type NetworkEntry } from "../webview";
import { isUnsupported } from "../engines/model";
import { stepUndoable, type CutStep } from "../core/xrayCutDone";
import { XrayCutDone, type WidenCutting } from "./XrayCutDone";
import { LOG_READ, layerAllCut, layerCutButton, layerCutSites, layerCutTitle, layerFigures, layersLine, layersOf, type Layer, type Layers } from "../core/xrayLayers";

/** What a layer's Cut needs: the page's site, the sites cut on it (here and on every site), those cut here only (for
 *  Undo), those let through here, and the cut and reload paths site information already uses. */
export interface LayerCutting {
  page: string;
  here: readonly string[];
  cut: readonly string[];
  letThrough: readonly string[];
  onCut: (sites: string[], on: boolean) => void;
  onReload: () => void;
  /** Cut everywhere after a layer's Cut, when this tab can cut on every site. */
  widen?: WidenCutting;
}

const rowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" };
const nameStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" };
const listStyle = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" };

/** `top` and `since` come from the same `origins` read the panel shows, so both count the same page. `onRead` hears the
 *  layers as read (null until then, or when the log can't be read), so the panel's report says what this shows, and the
 *  entries of that one read, so the panel can note the load to show what a later cut changed (core/xrayBefore.ts). */
interface XrayLayersProps { wvId: string; top: string | null; since: number; cutting?: LayerCutting; onRead?: (l: Layers | null, read?: { entries: readonly NetworkEntry[]; since: number }) => void }

export function XrayLayers(props: XrayLayersProps) {
  return <PageLayers key={JSON.stringify([props.wvId, props.top, props.since])} {...props} />;
}

function PageLayers({ wvId, top, since, cutting, onRead }: XrayLayersProps) {
  const [l, setL] = useState<Layers | "failed" | "retrying" | "unsupported" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const canRetry = useRef(false);
  useLayoutEffect(() => {
    let live = true;
    if (attempt === 0) onRead?.(null);
    Promise.resolve()
      .then(() => live ? wv.network(wvId, { limit: LOG_READ }) : undefined)
      .then((r) => {
        if (!live || !r) return;
        const entries = r.entries ?? [];
        const read = layersOf(entries, top, since);
        setL(read);
        onRead?.(read, { entries, since });
      }, (error: unknown) => {
        if (!live) return;
        canRetry.current = !isUnsupported(error);
        setL(canRetry.current ? "failed" : "unsupported");
        onRead?.(null);
      });
    return () => { live = false; canRetry.current = false; };
  }, [wvId, top, since, attempt]);
  const retry = () => {
    if (l !== "failed" || !canRetry.current) return;
    canRetry.current = false;
    setL("retrying");
    setAttempt(n => n + 1);
  };
  if (l === "unsupported") return null;
  if (!l || l === "failed" || l === "retrying") return (
    <div class="xray-layers" style={{ paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Scripts by layer</div>
      {l === "failed"
        ? <div key="failure" role="alert" class="muted">Couldn’t read the scripts for this page.</div>
        : <div key="progress" role="status" class="muted">Checking scripts…</div>}
      {/* A native disabled button can drop keyboard focus; retry itself blocks repeated presses. */}
      {l && <button type="button" class="btn ghost sm" aria-disabled={l === "retrying" || undefined} onClick={retry}>Retry scripts</button>}
    </div>
  );
  return (
    <div class="xray-layers" style={{ paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Scripts by layer</div>
      <div style={{ fontSize: "var(--fs-sm)" }}>{layersLine(l)}</div>
      {l.layers.length > 0 && (
        <ul aria-label="Scripts by layer" style={{ ...listStyle, marginTop: "var(--sp-1)" }}>
          {l.layers.map((layer) => <LayerItem key={layer.key} layer={layer} cutting={cutting} />)}
        </ul>
      )}
      {l.partial && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-05)" }}>{`Mini read this page's newest ${LOG_READ} requests, so some early scripts may be missing.`}</div>}
      <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>Script files that loaded since this page opened. Only sites, counts and sizes, read just now and not kept.</div>
    </div>
  );
}

/** One layer: its name and figures; with more than one site, Sites lists them with their own figures. With `cutting`,
 *  Cut cuts the layer's sites on this site; then the row says so, with Reload and Undo. */
function LayerItem({ layer, cutting }: { layer: Layer; cutting?: LayerCutting }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<CutStep | null>(null);
  const names = layer.sites.map((s) => s.site);
  const toCut = cutting ? layerCutSites(layer, cutting.page, cutting.cut, cutting.letThrough) : [];
  const undoable = cutting ? stepUndoable(done, cutting.here, cutting.widen?.everywhere) : [];
  const allCut = !!cutting && !undoable.length && layerAllCut(layer, cutting.cut);
  return (
    <li class={`xray-layer xray-layer-${layer.key}`} title={names.join("\n")} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
      <div style={rowStyle}>
        <span style={nameStyle}>{layer.name} <span class="muted">· {layerFigures(layer.scripts, layer.bytes, layer.sizePartial)}</span></span>
        <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
          {layer.sites.length > 1 && <Button size="sm" kind="ghost" expanded={open} title={`The sites in ${layer.name}`} onClick={() => setOpen(!open)}>{`${layer.sites.length} sites`}</Button>}
          {allCut && cutting && <span class="muted xray-layer-cut" style={{ fontSize: "var(--fs-meta)" }}>{`Cut on ${cutting.page}`}</span>}
          {cutting && !undoable.length && toCut.length > 0 && <Button size="sm" kind="ghost" title={layerCutTitle(layer, toCut, cutting.page)} onClick={() => { const sites = toCut; cutting.onCut(sites, true); setDone({ sites, everywhere: false }); }}>{layerCutButton(toCut)}</Button>}
        </span>
      </div>
      {cutting && done && <XrayCutDone cls="xray-layer-done" step={done} undoable={undoable} page={cutting.page} widen={cutting.widen} onCut={cutting.onCut} onReload={cutting.onReload} onStep={setDone} />}
      {layer.sites.length === 1 && layer.key !== "own" && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{names[0]}</div>}
      {open && (
        <ul aria-label={`Sites in ${layer.name}`} style={{ ...listStyle, padding: "0 0 0 var(--sp-2)" }}>
          {layer.sites.map((s) => (
            <li key={s.site} style={rowStyle}>
              <span style={nameStyle}>{s.site}</span>
              <span class="muted">{layerFigures(s.scripts, s.bytes, s.sizePartial)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
