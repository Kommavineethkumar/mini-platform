// The page a gallery iframe loads (`?preview=<id>`): the pack's own chrome and pane head over fixture data, nothing else. The
// whole tree is inert, boots no network and no persistence, and takes the colour mode from the URL and then from its parent.
import { render } from "preact";
import "./preview.css";
import { PREVIEW_PANE_APP, seedPreviewStore } from "./fixtures";
import { frameDef } from "../frame/frames/registry";
import { Sidebar } from "../frame/Sidebar";
import { TopBand } from "../frame/TopBand";
import { NO_PACK_PREVIEW, applyPreview, previewMode, previewStrength, watchPreviewMode, watchPreviewStrength, type PreviewMode } from "../state/packPreview";
import { strengthenPack, type PackStrength } from "../state/packStrength";
import { packById } from "../state/themePack";
import type { ViewItem } from "../state/layout";

const ITEM: ViewItem = { id: "v_prev", appId: PREVIEW_PANE_APP, viewId: "main", slot: "pane" };
const noop = () => {};

/** A sketch of a web page in the previewed pane, so the pack's chrome is seen around content as it is in use, not a blank. */
function PageSketch() {
  return (
    <div class="pv-page" aria-hidden="true">
      <div class="pv-hero" />
      <div class="pv-line pv-h" /><div class="pv-line" /><div class="pv-line pv-short" />
      <div class="pv-cards"><div /><div /><div /></div>
      <div class="pv-line" /><div class="pv-line pv-short" />
    </div>
  );
}

/** The pack's chrome (classic: the sidebar and top band) around one pane, its head from the frame when it has one. */
export function PackPreview({ frame }: { frame: string }) {
  const def = frameDef(frame as never);
  return (
    <div class={`shell${def ? " nosb" : ""}`} data-pack-preview="" inert>
      {def ? <def.Chrome /> : (<><Sidebar onPeekEnter={noop} onPeekCancel={noop} onPeekLeave={noop} /><TopBand /></>)}
      <main id="main" class="main" data-glass="" data-glass-id="stage" data-glass-tint="content">
        <div class="panes">
          <section class="pane" data-pane={ITEM.id} data-pos="first" data-focus="">
            {def?.PaneHead && <def.PaneHead item={ITEM} focusedPane multi={false} pos="first" onPointerDown={noop} />}
            <div class="pbody"><PageSketch /></div>
          </section>
        </div>
      </main>
    </div>
  );
}

/** Draw pack `id` into `root`. Nothing is read from or written to storage, and no request is made. */
export function mountPreview(id: string, root: HTMLElement, mode: PreviewMode = previewMode(location.search), strength: PackStrength = previewStrength(location.search)): void {
  const pack = id === NO_PACK_PREVIEW ? null : (packById(id) ?? undefined);
  seedPreviewStore();
  if (pack === undefined) { root.textContent = "No such pack."; return; }
  const html = document.documentElement;
  let now = mode; let how = strength;
  const draw = () => applyPreview(pack ? strengthenPack(pack, how) : null, now, html);
  draw();
  // Never stopped: the listeners live exactly as long as this preview page, which the gallery unmounts as a whole.
  watchPreviewMode(window, (m) => { now = m; draw(); });
  watchPreviewStrength(window, (v) => { how = v; draw(); });
  render(<PackPreview frame={pack?.frame ?? "classic"} />, root);
}
