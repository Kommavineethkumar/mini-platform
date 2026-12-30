// Larger text in the apps people make (docs/design/builder-room.md).
//
// Settings, General, Text size reaches every app as `--text-scale` on <html>. Mini's own type sizes are multiples of it; a made app
// writes its sizes in px, so the setting changed nothing there. Two things put that right, for an app made at any time:
//
// 1. `sizesByText` runs when the page is put together (preview.ts `appPage`, kit.ts `appKitCss`): a text size in px becomes a
//    multiple of `--text-scale`. The app's stored source keeps its px, and at the usual size the page is drawn exactly as before.
// 2. `bootTextRoom` runs in the page: with larger text a window holds less, so the app's own breakpoints come sooner by as much.
//    `@media (max-width: 760px)` applies from 988 px down at the largest text.
// Pure: no DOM, no Preact. `bootTextRoom` is serialised into the page and uses nothing from outside itself.
import { styleElements } from "./look";

const SCALE = "var(--text-scale,1)";
/** A size that reaches this many px is a figure or a clock, large already and drawn to fill its place: it stays as it is. */
export const LARGE_TEXT_PX = 40;

const PX = /(?:\d+\.?\d*|\.\d+)px/g;
/** `value`, the value of a font-size, as a multiple of the text size. Undefined for one that follows its surroundings or is large already. */
function byText(value: string): string | undefined {
  const px = value.match(PX);
  if (!px || value.includes("var(") || px.some((v) => Number.parseFloat(v) >= LARGE_TEXT_PX)) return undefined;
  // 1px is how text for a screen reader alone is hidden.
  if (px.every((v) => Number.parseFloat(v) <= 1)) return undefined;
  return `calc(${value}*${SCALE})`;
}

const SIZE = /(^|[;{\s"'])(font-size\s*:\s*)((?:[^;{}"'!()]|\((?:[^()"']|\([^()"']*\))*\))+?)(?=\s*(?:[;}"'!]|$))/gi;
/** `font: 600 13px/1.4 …`: the size is the first length, and a line height may follow it. */
const SHORT = /(^|[;{\s])(font\s*:\s*(?:[a-z0-9-]+\s+)*)((?:\d+\.?\d*|\.\d+)px)(?=[\s/])/gi;
/** A line height in px would cut larger text. */
const LINE = /(^|[;{\s])(line-height\s*:\s*)((?:\d+\.?\d*|\.\d+)px)(?=\s*(?:[;}!]|$))/gi;
/** Columns that are as many as fit: each keeps room for as many letters, and one alone is never wider than its place. */
const COLUMNS = /(\brepeat\(\s*auto-fi(?:t|ll)\s*,\s*minmax\(\s*)(?:(\d+\.?\d*px)|min\(\s*(?:100%\s*,\s*(\d+\.?\d*px)|(\d+\.?\d*px)\s*,\s*100%)\s*\))(?=\s*,)/gi;
const NOTE = /\/\*[\s\S]*?\*\//g;

/** `css` (whole rules, or the declarations of a style attribute) with its text sizes as multiples of the text size. Its lines stay where they are. */
export function sizesByText(css: string): string {
  const swap = (all: string, before: string, name: string, value: string) => {
    const got = byText(value);
    return got ? `${before}${name}${got}` : all;
  };
  const part = (text: string) => text.replace(SIZE, swap).replace(SHORT, swap).replace(LINE, swap)
    .replace(COLUMNS, (_all, before: string, a?: string, b?: string, c?: string) => `${before}min(100%,calc(${a ?? b ?? c}*${SCALE}))`);
  // Comments stay as they are: one may hold half a rule.
  let out = "", at = 0;
  for (const note of css.matchAll(NOTE)) {
    out += part(css.slice(at, note.index)) + note[0];
    at = note.index + note[0].length;
  }
  return out + part(css.slice(at));
}

/** A style attribute, in the markup or in a piece of markup the script writes. Its words stay on one line and hold no quote of their own kind. */
const ATTR = /(\sstyle=)(?:"([^"\n<>]*)"|'([^'\n<>]*)')/gi;

/** An app's page with every text size of its own as a multiple of the text size: its style elements and its style attributes. */
export function pageByText(page: string): string {
  const inAttrs = (text: string) => text.replace(ATTR, (_all, name: string, double?: string, single?: string) => (double === undefined ? `${name}'${sizesByText(single ?? "")}'` : `${name}"${sizesByText(double)}"`));
  let out = "", at = 0;
  for (const el of styleElements(page)) {
    const from = el.start + "<style".length + el.attrs.length + 1;
    out += inAttrs(page.slice(at, from)) + sizesByText(el.css);
    at = from + el.css.length;
  }
  return out + inAttrs(page.slice(at));
}

/**
 * Serialised into a made app's page, before anything of its own. Keeps the app's breakpoints in step with the text size: each
 * `min-width` and `max-width` in px of its style elements, and of what its script asks `matchMedia`, is multiplied by it. Smaller
 * text changes none. `start` is the text size a preview opens with; in Mini it arrives with the look of the window.
 */
export function bootTextRoom(win: Window & typeof globalThis, start?: number): void {
  const doc = win.document, root = doc.documentElement;
  if (start && start !== 1) root.style.setProperty("--text-scale", String(start));
  let scale = 1;
  const wide = (query: string) => query.replace(/(width\s*(?::|[<>]=?)\s*)([\d.]+)px|([\d.]+)px(\s*[<>]=?\s*width)/gi, (_all, before: string | undefined, a: string, b: string, after: string) =>
    before ? `${before}${Math.round(Number(a) * scale * 100) / 100}px` : `${Math.round(Number(b) * scale * 100) / 100}px${after}`);
  const asked = new WeakMap<object, string>();
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      const media = (rule as CSSMediaRule).media as MediaList | undefined;
      if (media && /width/i.test(asked.get(rule) ?? media.mediaText)) {
        const was = asked.get(rule) ?? media.mediaText, now = wide(was);
        asked.set(rule, was);
        if (media.mediaText !== now) media.mediaText = now;
      }
      const inner = (rule as CSSGroupingRule).cssRules as CSSRuleList | undefined;
      if (inner) walk(inner);
    }
  };
  const fitText = () => {
    for (const el of Array.from(doc.querySelectorAll("style"))) {
      try { if (el.sheet) walk(el.sheet.cssRules); } catch { /* a sheet that cannot be read keeps its breakpoints */ }
    }
  };
  const read = () => {
    const n = Number.parseFloat(root.style.getPropertyValue("--text-scale"));
    const next = n > 1 && n <= 3 ? n : 1;
    if (next === scale) return;
    scale = next;
    fitText();
    // What a script draws to size (the blocks' charts, a canvas) is drawn again, as after any change of the window.
    win.dispatchEvent(new win.Event("resize"));
  };
  // At the usual size there is nothing to change, so nothing is read until the text is larger.
  if (typeof MutationObserver === "function") {
    new MutationObserver(read).observe(root, { attributes: true, attributeFilter: ["style"] });
    new MutationObserver((all) => {
      if (scale !== 1 && all.some((m) => m.target.nodeName === "STYLE" || Array.from(m.addedNodes).some((n) => n.nodeName === "STYLE"))) fitText();
    }).observe(root, { childList: true, subtree: true });
  }
  // What opens or is chosen stays in sight: a menu is moved into the window, and a row of views scrolls to the one that is open.
  const settle = () => win.requestAnimationFrame?.(() => {
    const wide = root.clientWidth;
    for (const menu of Array.from(doc.querySelectorAll<HTMLElement>(".menu-list"))) {
      menu.style.removeProperty("translate");
      const r = menu.getBoundingClientRect();
      const by = r.width === 0 ? 0 : r.left < 8 ? Math.min(8 - r.left, Math.max(0, wide - 8 - r.right + (8 - r.left))) : r.right > wide - 8 ? Math.max(wide - 8 - r.right, 8 - r.left) : 0;
      if (by) menu.style.setProperty("translate", `${Math.round(by)}px`);
    }
    for (const row of Array.from(doc.querySelectorAll<HTMLElement>(".view-tabs"))) {
      const on = row.scrollWidth > row.clientWidth + 1 ? row.querySelector('[aria-selected="true"]') : null;
      if (!on) continue;
      const a = on.getBoundingClientRect(), b = row.getBoundingClientRect();
      if (a.left < b.left) row.scrollLeft -= b.left - a.left + 24;
      else if (a.right > b.right) row.scrollLeft += a.right - b.right + 24;
    }
  });
  for (const type of ["click", "keyup", "resize"]) win.addEventListener(type, settle);
  const match = win.matchMedia?.bind(win);
  if (match) win.matchMedia = (query: string) => match(scale === 1 ? query : wide(String(query)));
  read();
}
