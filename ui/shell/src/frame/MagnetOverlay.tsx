// The window-to-window magnet (docs/design/magnetic-layout-and-runtimes.md § 2.7). Rendered by `Frame` and by
// `RuntimeWindow`. While this window is near another one, BOTH windows show:
//   - a glowing bar on the facing edge (`.magnet-edge`), brighter the closer they are;
//   - a banner (`.magnet-banner`) with Merge, Show/Hide preview, Switch side and Dismiss.
// Nothing merges on its own: the person presses Merge. "Switch side" turns the direction round (this window's views
// go into the other one, or the other one's come here), so either window can do either merge. The preview
// (`.magnet-preview`) shows where the other window's views would land here, computed by running `absorb()` on a copy
// of this layout, or, when this window is the one that leaves, the edge it leaves through.
// Escape or Dismiss hides the offer until the windows part. Everything is positioned inside the fixed `.shell`, above
// the frame layer, and holds occlusion while shown so native pages step aside as they do for menus.
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { Button, Icon, useLeaving } from "@mini/kit";
import { DEFAULT_DOCK, absorb, columns, dockOf, weights, type Mode } from "../state/layout";
import { edgeFor, magnet, otherRole, pull, type MagnetState } from "../state/magnet";
import { occlude } from "../state/occlusion";
import { attachHere, layout, maxPanes, mergeAllInto, peerWindows } from "../state/store";
import "./magnet.css";

/** Which edge of the other window this window's views land on. */
export const landingEdge = (m: MagnetState): "left" | "right" | "dock" => (m.side === "left" ? "right" : m.side === "right" ? "left" : "dock");

export interface PreviewBox { kind: "column" | "dock"; left: number; width: number; height?: number; count: number }

/** Where the peer's views would land here: fractions of the pane area (a dock gives a height in px). Null: no room. */
export function previewBox(m: MagnetState): PreviewBox | null {
  const views = peerWindows.value.find((p) => p.windowId === m.peer)?.views ?? [];
  const sent = views.length ? views : [{ appId: "_", viewId: "_" }];
  const before = layout.value;
  const r = absorb(before, sent, edgeFor(m.side), maxPanes.value as Mode, (() => { let n = 0; return () => `magnet_preview_${n++}`; })());
  if (!r.ids.length) return null;
  const added = new Set(r.ids);
  const d = dockOf(r.layout);
  const cols = columns(r.layout);
  const idx = cols.map((c, i) => (added.has(c.id) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return d && added.has(d.id) ? { kind: "dock", left: 0, width: 1, height: d.size ?? DEFAULT_DOCK, count: r.ids.length } : null;
  const w = weights(cols);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  const first = idx[0], last = idx[idx.length - 1];
  const left = w.slice(0, first).reduce((a, b) => a + b, 0) / total;
  const width = w.slice(first, last + 1).reduce((a, b) => a + b, 0) / total;
  return { kind: "column", left, width, count: r.ids.length };
}

const areaRect = () => {
  const el = document.querySelector(".panes") as HTMLElement | null;
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
};

interface Choice { peer: string; flipped: boolean; preview: boolean | null }

export function MagnetOverlay() {
  const leaving = useLeaving<HTMLDivElement>();
  const m = magnet.value;
  // Dismissed (Escape, Dismiss) is kept per peer: a changing gap or side does not bring the banner back; parting does.
  const [dismissed, setDismissed] = useState<string | null>(null);
  // What the person chose for this peer: the direction, and the preview (null: the default for the direction).
  const [choice, setChoice] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const peerKey = m ? m.peer : null;
  const shown = m && dismissed !== peerKey ? m : null;
  const mine = shown && choice?.peer === shown.peer ? choice : null;
  const flipped = mine?.flipped ?? false;
  const role = shown ? (flipped ? otherRole(shown.role) : shown.role) : null;
  const showPreview = mine?.preview ?? role === "target";

  useEffect(() => { if (!m) { setDismissed(null); setChoice(null); setBusy(false); } }, [m === null]);
  useLayoutEffect(() => (shown ? occlude("magnet") : undefined), [!!shown]);

  const choose = (next: Partial<Choice>) => { if (shown) setChoice({ peer: shown.peer, flipped, preview: mine?.preview ?? null, ...next }); };
  const merge = () => {
    const cur = magnet.peek();
    if (!cur || !role || busy) return;
    magnet.value = null;
    if (role === "target") { attachHere(cur.peer, edgeFor(cur.side)); return; }
    setBusy(true);
    void mergeAllInto(cur.peer, landingEdge(cur)).finally(() => setBusy(false));
  };
  const dismiss = () => { if (peerKey) setDismissed(peerKey); };

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); dismiss(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [peerKey, !!shown]);

  if (!shown || !role) return null;
  const box = role === "target" ? previewBox(shown) : null;
  const noRoom = role === "target" && !box;
  const area = showPreview ? areaRect() : null;
  return (
    <div class="magnet" data-exit-host="" data-role={shown.role} data-merge={role}>
      <div class="magnet-edge" data-side={shown.side} aria-hidden="true" style={{ "--pull": String(0.35 + 0.65 * pull(shown.gap)) }} />
      {area && (
        <div class="magnet-preview-host" aria-live="polite" style={{ left: `${area.left}px`, top: `${area.top}px`, width: `${area.width}px`, height: `${area.height}px` }}>
          {role === "source" ? (
            <div class="magnet-preview" data-kind="out"
              style={shown.side === "bottom" ? { left: 0, right: 0, bottom: 0, height: "33%" } : { top: 0, bottom: 0, [shown.side]: 0, width: "33%" }}>
              Moves into {shown.peerTitle}
            </div>
          ) : box ? (
            <div class="magnet-preview" data-kind={box.kind}
              style={box.kind === "dock"
                ? { left: 0, right: 0, bottom: 0, height: `${Math.min(box.height ?? DEFAULT_DOCK, area.height * 0.6)}px` }
                : { top: 0, bottom: 0, left: `${box.left * 100}%`, width: `${box.width * 100}%` }}>
              {shown.peerTitle} attaches here
            </div>
          ) : <span class="magnet-preview none" data-kind="none" style={{ left: "30%", right: "30%", top: "45%", height: "32px" }}>No room for {shown.peerTitle} here</span>}
        </div>
      )}
      <div ref={leaving} class="magnet-banner" data-side={shown.side} role="status" aria-live="polite">
        <Icon name="columns" size={14} />
        <span class="magnet-label">{noRoom ? `No room for ${shown.peerTitle} here` : role === "source" ? `Merge into ${shown.peerTitle}` : `Merge ${shown.peerTitle} here`}</span>
        <Button size="sm" kind="primary" disabled={busy || noRoom} onClick={merge}>Merge</Button>
        <Button size="sm" icon={showPreview ? "eyeoff" : "eye"} pressed={showPreview} onClick={() => choose({ preview: !showPreview })}>{showPreview ? "Hide preview" : "Show preview"}</Button>
        <Button size="sm" icon="sync" title="Merge the other way round" onClick={() => choose({ flipped: !flipped, preview: mine?.preview ?? null })}>Switch side</Button>
        <Button size="sm" icon="x" label="Dismiss" title="Dismiss (Esc)" onClick={dismiss} />
      </div>
    </div>
  );
}
