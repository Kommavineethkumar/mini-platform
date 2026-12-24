// Layout editor, the edit runtime's styles (look: docs/design/layout-editor/mocks.html). Two sheets: one in the app's document
// for the Ghost/Skeleton looks (keyed on marker attributes the runtime adds and removes), and one inside the overlay's shadow
// root for the editor chrome (outlines, bands, badges, handles), which the app's CSS cannot reach.
import { overridesCss, regionSelector, isRegionId } from "@mini/types/layoutEdit";
import type { Overrides, RegionOverride } from "@mini/types/layoutEdit";

export const STYLE_ID = "mini-layout-edit";
export const MODE_STYLE_ID = "mini-layout-edit-mode";
export const HOST_TAG = "mini-layout-edit";
/** On `<html>` while editing: the look (`ghost` | `skeleton`). */
export const MODE_ATTR = "data-mini-le";
/** Markers on app elements while editing (removed on exit). */
export const TEXT_ATTR = "data-mini-le-t";
export const MEDIA_ATTR = "data-mini-le-m";
export const FIELD_ATTR = "data-mini-le-f";
export const MARK_ATTRS = [TEXT_ATTR, MEDIA_ATTR, FIELD_ATTR] as const;

const ED = "29,99,216";

/**
 * The app document's sheet while editing. Only text paint and opacity: nothing that moves a box, and media stay hit-testable (opacity, not visibility). (`filter` is avoided
 * on purpose: it makes an element the containing block of its `position:fixed` descendants, which would move them.) Ghost draws
 * each glyph as a 0.3 px-blurred shadow at 68 % of its own colour instead; Skeleton hides glyphs with `-webkit-text-fill-color`
 * (not `color`), so the computed `color` still tells the overlay what shade its bars take.
 */
export const MODE_CSS = `
html[${MODE_ATTR}],html[${MODE_ATTR}] body,html[${MODE_ATTR}] body *{cursor:default!important;user-select:none!important;-webkit-user-select:none!important}
@supports (text-shadow:0 0 1px color-mix(in srgb,currentColor 50%,transparent)){
html[${MODE_ATTR}=ghost] [${TEXT_ATTR}],html[${MODE_ATTR}=ghost] [${TEXT_ATTR}] *{-webkit-text-fill-color:transparent!important;text-shadow:0 0 .3px color-mix(in srgb,currentColor 68%,transparent)!important}
}
@supports not (text-shadow:0 0 1px color-mix(in srgb,currentColor 50%,transparent)){
html[${MODE_ATTR}=ghost] [${TEXT_ATTR}]{opacity:.68!important}
html[${MODE_ATTR}=ghost] [${TEXT_ATTR}] [${TEXT_ATTR}]{opacity:1!important}
}
html[${MODE_ATTR}=ghost] [${MEDIA_ATTR}],html[${MODE_ATTR}=ghost] [${FIELD_ATTR}]{opacity:.68!important}
html[${MODE_ATTR}=skeleton] [${TEXT_ATTR}],html[${MODE_ATTR}=skeleton] [${TEXT_ATTR}] *,html[${MODE_ATTR}=skeleton] [${FIELD_ATTR}]{-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important}
html[${MODE_ATTR}=skeleton] [${FIELD_ATTR}]::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important}
html[${MODE_ATTR}=skeleton] [${MEDIA_ATTR}]{opacity:0!important}
`;

/** A hidden region while editing: a dashed, hatched 26 px placeholder instead of `display:none`, so it can be shown again. */
function placeholderCss(id: string): string {
  const sel = `html ${regionSelector(id)}`;
  return `${sel}{height:26px!important;min-height:0!important;max-height:26px!important;flex:none!important;overflow:hidden!important;border-radius:7px!important;box-shadow:none!important;color:transparent!important;`
    + `outline:1px dashed rgba(${ED},.6)!important;outline-offset:-1px!important;background:repeating-linear-gradient(135deg,rgba(${ED},.07) 0 4px,transparent 4px 8px)!important}`
    + `\n${sel}>*{visibility:hidden!important}`;
}

/** The draft stylesheet while editing: the overrides, except that hidden regions become placeholders. */
export function editCss(o: Overrides): string {
  const shown: Overrides = {};
  const extra: string[] = [];
  for (const [id, ov] of Object.entries(o)) {
    if (!isRegionId(id)) continue;
    if (ov.hidden) {
      const { hidden: _h, ...rest } = ov as RegionOverride;
      if (Object.keys(rest).length) shown[id] = rest;
      extra.push(placeholderCss(id));
    } else shown[id] = ov;
  }
  const css = overridesCss(shown, "html");
  return [css, ...extra].filter(Boolean).join("\n");
}

/** The overlay's own sheet (inside its shadow root). */
export const OVERLAY_CSS = `
:host{all:initial!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important;display:block!important;contain:strict!important;
  --ed:rgb(${ED});--ed-badge:#1d63d8;--on-ed:#fff;--ground:#fff;--raised:#fff;--ed-wash:rgba(${ED},.06);--ed-fill:rgba(${ED},.09);--ed-hatch:rgba(${ED},.34);
  font:500 11px/1.2 -webkit-system-font,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;color-scheme:light}
@media (prefers-color-scheme:dark){:host{--ed:#60a5fa;--ed-badge:#2f6fe4;--ground:#0c0c0e;--raised:#1c1c20;--ed-wash:rgba(96,165,250,.08);--ed-fill:rgba(96,165,250,.12);--ed-hatch:rgba(96,165,250,.42)}}
*{box-sizing:border-box}
canvas{position:absolute;left:0;top:0;pointer-events:none}
.layer{position:absolute;inset:0;pointer-events:none}
.layer>*{position:absolute}
.hover{outline:1px solid color-mix(in srgb,var(--ed) 55%,transparent);outline-offset:-.5px;border-radius:2px}
.sel{outline:1.5px solid var(--ed);outline-offset:-.75px;background:var(--ed-wash);border-radius:2px}
.pad,.mar,.gap{pointer-events:auto}
.pad{background:repeating-linear-gradient(135deg,var(--ed-hatch) 0 1px,transparent 1px 5px),var(--ed-fill);opacity:.85}
.pad.soft{opacity:.45;pointer-events:none}
.mar{background:repeating-linear-gradient(45deg,color-mix(in srgb,var(--ed-hatch) 60%,transparent) 0 1px,transparent 1px 6px);outline:1px dashed color-mix(in srgb,var(--ed) 40%,transparent);outline-offset:-.5px}
.pad:hover,.pad.on,.mar:hover,.mar.on{opacity:1;background-color:color-mix(in srgb,var(--ed) 18%,transparent)}
.pad.t,.pad.b,.mar.t,.mar.b{cursor:ns-resize}
.pad.l,.pad.r,.mar.l,.mar.r{cursor:ew-resize}
.pad.zero,.mar.zero{background:transparent;outline:0}
.zero>.badge{opacity:0}
.zero:hover>.badge,.zero.on>.badge{opacity:1}
.gap{cursor:col-resize}
.gap.y{cursor:row-resize}
.gap::before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(135deg,var(--ed-hatch) 0 1px,transparent 1px 4px),var(--ed-fill);opacity:.55}
.gap.zero::before{opacity:0}
.gap:hover::before,.gap.on::before{opacity:1;background-color:color-mix(in srgb,var(--ed) 22%,transparent)}
.badge{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);min-width:18px;height:16px;padding:0 5px;border-radius:99px;background:var(--ed-badge);color:var(--on-ed);
  font:600 10px/16px ui-monospace,SFMono-Regular,Menlo,monospace;text-align:center;white-space:nowrap;pointer-events:none;box-shadow:0 0 0 1.5px var(--ground),0 1px 3px rgba(0,0,0,.18);font-variant-numeric:tabular-nums;z-index:2}
.layer>.badge{transform:translate(-50%,0)}
.badge.lg{height:18px;line-height:18px;padding:0 7px;font-size:10.5px}
.tag{height:18px;padding:0 4px 0 4px;border-radius:5px;background:var(--ed-badge);color:var(--on-ed);font:600 10.5px/18px -webkit-system-font,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;white-space:nowrap;
  display:flex;align-items:center;gap:3px;pointer-events:auto;box-shadow:0 1px 3px rgba(0,0,0,.18)}
.tag .grab,.tag .hide{width:14px;height:14px;display:grid;place-items:center;border-radius:3px;opacity:.85}
.tag .grab{cursor:grab}
.tag .hide{cursor:pointer}
.tag .grab:hover,.tag .hide:hover{background:rgba(255,255,255,.18);opacity:1}
.tag svg{width:10px;height:10px;display:block}
.tag .nm{padding:0 2px}
.hnd{pointer-events:auto;background:var(--ground);border:1.5px solid var(--ed);border-radius:99px;box-shadow:0 1px 3px rgba(0,0,0,.15)}
.hnd.w{width:7px;height:22px;cursor:ew-resize}
.hnd.h{width:22px;height:7px;cursor:ns-resize}
.hnd:hover,.hnd.on{background:var(--ed)}
.ins{background:var(--ed);border-radius:2px;box-shadow:0 0 0 1px var(--ground)}
.ins::before,.ins::after{content:"";position:absolute;width:8px;height:8px;border-radius:50%;background:var(--ground);border:2px solid var(--ed);box-sizing:border-box}
.ins.x::before{left:-4px;top:-3px}.ins.x::after{right:-4px;top:-3px}
.ins.y::before{top:-4px;left:-3px}.ins.y::after{bottom:-4px;left:-3px}
.ghostrow{opacity:.9;outline:1.5px solid var(--ed);background:color-mix(in srgb,var(--ed) 10%,transparent);border-radius:7px;box-shadow:0 12px 30px -10px rgba(0,0,0,.35)}
.restore{pointer-events:auto;display:flex;align-items:center;gap:6px;height:20px;padding:0 3px 0 6px;border-radius:6px;font:500 11px/20px -webkit-system-font,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;color:var(--ed);
  background:var(--raised);box-shadow:0 0 0 1px color-mix(in srgb,var(--ed) 35%,transparent);transform:translateY(-50%);white-space:nowrap}
.restore button{all:unset;height:16px;padding:0 6px;border-radius:4px;background:var(--ed-badge);color:var(--on-ed);font:600 10.5px/16px -webkit-system-font,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;cursor:pointer}
`;

/** One stylesheet the runtime owns. */
export interface Sheet {
  /** Replace the rules ("" removes the sheet). False when there is nowhere to put it yet (no `<head>`). */
  set(css: string): boolean;
  remove(): void;
}
/**
 * A stylesheet in a document or a shadow root that still works under a strict page CSP. It starts as a `<style>` element (visible
 * in the DOM, which SDK apps and tests rely on); a page whose `style-src` refuses inline styles never gives that element a
 * `sheet`, and then the rules move to a constructed sheet in `adoptedStyleSheets`, which CSP does not block.
 */
export function makeSheet(root: Document | ShadowRoot, id: string | null): Sheet {
  const isDoc = root.nodeType === 9;
  const doc = isDoc ? (root as Document) : (root as ShadowRoot).ownerDocument;
  const win = doc.defaultView as (Window & { CSSStyleSheet?: typeof CSSStyleSheet }) | null;
  const canAdopt = !!win && typeof win.CSSStyleSheet === "function" && "replaceSync" in win.CSSStyleSheet.prototype && "adoptedStyleSheets" in root;
  let el: HTMLStyleElement | null = null;
  let adopted: CSSStyleSheet | null = null;
  const attach = () => { if (adopted && !root.adoptedStyleSheets.includes(adopted)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, adopted]; };
  const detach = () => { if (adopted && root.adoptedStyleSheets.includes(adopted)) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== adopted); };
  const sheet: Sheet = {
    set(css) {
      if (!css) { sheet.remove(); return true; }
      if (adopted) { adopted.replaceSync(css); attach(); return true; }
      const parent: Node | null = isDoc ? doc.head : root;
      if (!parent) return false;
      if (!el) {
        const found = isDoc && id ? doc.getElementById(id) : null;
        el = found && found.localName === "style" ? (found as HTMLStyleElement) : doc.createElement("style");
        if (id) el.id = id;
      }
      if (!el.isConnected) parent.appendChild(el);
      if (el.textContent !== css) el.textContent = css;
      if (canAdopt && !el.sheet) {
        el.remove(); el = null;
        adopted = new win!.CSSStyleSheet!();
        adopted.replaceSync(css);
        attach();
      }
      return true;
    },
    remove() {
      el?.remove(); el = null;
      if (isDoc && id) { const left = doc.getElementById(id); if (left?.localName === "style") left.remove(); }
      detach();
    },
  };
  return sheet;
}
