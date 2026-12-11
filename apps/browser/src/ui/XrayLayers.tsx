// Labs: X-ray (browse.html#xray), scripts as layers, in site information under the other sites: the script files this
// page loaded, folded into this site, each purpose Mini's bundled list knows (ads, analytics and so on) and the sites it
// doesn't know, with how many and how large (core/xrayLayers.ts). Read once from the engine's request log when the panel
// has this page's counts, cut down to sites at once and never stored. It only shows; cutting stays in the list above.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { wv } from "../webview";
import { LOG_READ, layerFigures, layersLine, layersOf, type Layer, type Layers } from "../core/xrayLayers";

const rowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" };
const nameStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" };
const listStyle = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" };

/** `top` and `since` come from the same `origins` read the panel shows, so both count the same page. */
export function XrayLayers({ wvId, top, since }: { wvId: string; top: string | null; since: number }) {
  const [l, setL] = useState<Layers | null>(null);
  useEffect(() => {
    let live = true;
    setL(null);
    Promise.resolve()
      .then(() => wv.network(wvId, { limit: LOG_READ }))
      .then((r) => { if (live) setL(layersOf(r.entries ?? [], top, since)); }, () => { if (live) setL(null); });
    return () => { live = false; };
  }, [wvId, top, since]);
  if (!l) return null;
  return (
    <div class="xray-layers" style={{ paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Scripts by layer</div>
      <div style={{ fontSize: "var(--fs-sm)" }}>{layersLine(l)}</div>
      {l.layers.length > 0 && (
        <ul aria-label="Scripts by layer" style={{ ...listStyle, marginTop: "var(--sp-1)" }}>
          {l.layers.map((layer) => <LayerItem key={layer.key} layer={layer} />)}
        </ul>
      )}
      {l.partial && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-05)" }}>{`Mini read this page's newest ${LOG_READ} requests, so some early scripts may be missing.`}</div>}
      <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>Script files that loaded since this page opened. Only sites, counts and sizes, read just now and not kept.</div>
    </div>
  );
}

/** One layer: its name and figures; with more than one site, Sites lists them with their own figures. */
function LayerItem({ layer }: { layer: Layer }) {
  const [open, setOpen] = useState(false);
  const names = layer.sites.map((s) => s.site);
  return (
    <li class={`xray-layer xray-layer-${layer.key}`} title={names.join("\n")} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
      <div style={rowStyle}>
        <span style={nameStyle}>{layer.name} <span class="muted">· {layerFigures(layer.scripts, layer.bytes, layer.sizePartial)}</span></span>
        {layer.sites.length > 1 && <Button size="sm" kind="ghost" expanded={open} title={`The sites in ${layer.name}`} onClick={() => setOpen(!open)}>{`${layer.sites.length} sites`}</Button>}
      </div>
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
