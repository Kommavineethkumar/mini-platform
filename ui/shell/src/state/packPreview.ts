// A pack preview: the shell's own page, loaded inside the Themes gallery's iframe as `?preview=<packId>`. The frame sees a real
// `:root`, a real `document.documentElement` and its real width, so no frame stylesheet is rescoped. The page shares the
// person's origin and so their localStorage: nothing here may write it (the store checks `PREVIEW` before it persists).
import { PACK_ID, ROOT_MARKS, paintPack, type ThemePack } from "./themePack";
import type { PackStrength } from "./packStrength";

export const PREVIEW_STYLE_ID = "mini-pack-preview";
/** The preview id of Mini's own drawing (no pack): a valid id that no built-in pack carries. */
export const NO_PACK_PREVIEW = "classic";
export type PreviewMode = "light" | "dark";

/** The pack id named by `?preview=`, or null when it is absent or is not a valid id. */
export function previewPackId(search: string): string | null {
  const id = new URLSearchParams(search).get("preview");
  return id !== null && PACK_ID.test(id) ? id : null;
}

/** The mode named by `?mode=`; light unless it says dark. */
export function previewMode(search: string): PreviewMode {
  return new URLSearchParams(search).get("mode") === "dark" ? "dark" : "light";
}

/** The strength named by `?strength=`; medium unless it says low or high. */
export function previewStrength(search: string): PackStrength {
  const v = new URLSearchParams(search).get("strength");
  return v === "low" || v === "high" ? v : "medium";
}

/** This page was loaded as a preview. Read once, when the module loads: a page does not turn into a preview. */
export const PREVIEW: boolean = typeof location !== "undefined" && previewPackId(location.search) !== null;

/** The `data-fo-*` names each root last got, so the next pack takes off the ones it does not carry. */
const wrote = new WeakMap<HTMLElement, string[]>();

/**
 * Draw `pack` in `mode` on `root`: the same stylesheet and marks `applyThemePack` writes (one `paintPack`), the colour mode on
 * the root, and one `<style>` of its own. `null` is no pack: Mini's own drawing, the marks and rules taken off. It touches no
 * storage and not the page's own pack style.
 */
export function applyPreview(pack: ThemePack | null, mode: PreviewMode, root: HTMLElement): void {
  const doc = root.ownerDocument;
  let style = doc.getElementById(PREVIEW_STYLE_ID);
  if (!style) { style = doc.createElement("style"); style.id = PREVIEW_STYLE_ID; doc.head.appendChild(style); }
  if (pack) wrote.set(root, paintPack(pack, root, style, wrote.get(root) ?? []));
  else {
    style.textContent = "";
    for (const a of [...ROOT_MARKS, ...(wrote.get(root) ?? [])]) root.removeAttribute(a);
    wrote.set(root, []);
  }
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
}

/** Listen for `{ type: "mini-preview-mode", mode }` from the parent page, same origin only. Returns the function that stops it. */
export function watchPreviewMode(win: Window, apply: (mode: PreviewMode) => void): () => void {
  const on = (e: MessageEvent) => {
    if (e.source !== win.parent || e.origin !== win.location.origin) return;
    const d = e.data as { type?: unknown; mode?: unknown } | null;
    if (d?.type !== "mini-preview-mode" || (d.mode !== "light" && d.mode !== "dark")) return;
    apply(d.mode);
  };
  win.addEventListener("message", on);
  return () => win.removeEventListener("message", on);
}

/** Listen for `{ type: "mini-preview-strength", strength }` from the parent page, same origin only. Returns the function that stops it. */
export function watchPreviewStrength(win: Window, apply: (strength: PackStrength) => void): () => void {
  const on = (e: MessageEvent) => {
    if (e.source !== win.parent || e.origin !== win.location.origin) return;
    const d = e.data as { type?: unknown; strength?: unknown } | null;
    if (d?.type !== "mini-preview-strength" || (d.strength !== "low" && d.strength !== "medium" && d.strength !== "high")) return;
    apply(d.strength);
  };
  win.addEventListener("message", on);
  return () => win.removeEventListener("message", on);
}
