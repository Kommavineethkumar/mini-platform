// Flow BRW-22, lasso a region of the page: the rules. The person chooses "Lasso a region…" in the Browser's menu, drags a rectangle over
// the page, and picks what to do with that part: ask the Agent about its picture (one `ask.agent` intent, which arrives there as a
// draft the person sends, the same hand-off as the shell's Lasso picture), copy the image, or save the text shown in it to Notes.
// Pure: the live half is src/regionLasso.ts.
//
// "Save text to Notes": Notes keeps text, not pictures, so what goes there is the page's own text inside the region, read from the
// page when the person presses it (`regionTextScript`) and handed to Notes' capture sheet as a clip citing the page, the way
// "Save selection to Notes" does (integrations.ts). A region with no text in it (a picture, a canvas, a video) saves nothing and
// says so (`NO_REGION_TEXT`). Text inside frames and closed shadow roots is not read.
//
// Left out: "Copy text (OCR)". Reading text out of a picture on the device needs the platform's text recognition (Vision on macOS,
// Windows.Media.Ocr), which the host does not offer; the picture can still be asked about.
import { citedPageOf, citedTabOf } from "./kinCited";
import type { Tab } from "./types";
import { hostOf, isWebUrl } from "./url";

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }
export interface RegionPicture { mediaType: "image/png"; data: string }

/** A drag shorter than this on either side is a click, not a region (CSS px). */
export const MIN_REGION = 12;
/** The picture's longest side, so the Agent gets a picture it can take (src/regionLasso.ts scales it down). */
export const REGION_PICTURE_SIDE = 1600;

export const REGION_TIP = "Drag over the part you want · Esc cancels";

/** A tab whose page may be pictured for the person: not private, not the agent's, a web page. */
export const canLassoRegion = (t: { url: string; private?: boolean; agent?: boolean } | null | undefined): boolean =>
  !!t && !t.private && !t.agent && isWebUrl(t.url);

/** The rectangle between two corners, whichever way it was dragged, cut to `bounds` (the page area). */
export function regionOf(a: Point, b: Point, bounds: Rect): Rect {
  const x0 = Math.max(Math.min(a.x, b.x), bounds.x), y0 = Math.max(Math.min(a.y, b.y), bounds.y);
  const x1 = Math.min(Math.max(a.x, b.x), bounds.x + bounds.w), y1 = Math.min(Math.max(a.y, b.y), bounds.y + bounds.h);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** The arrow keys' step while a region is chosen from the keyboard (CSS px). */
export const REGION_KEY_STEP = 16;
export const REGION_KEYS_TIP = "Arrows move it · Shift and arrows resize · Enter takes it · Esc cancels";

/**
 * A region chosen without a drag: the first arrow (or Enter) puts a box over the middle half of the page area, then an arrow moves
 * it and Shift with an arrow moves its right or bottom edge. It stays inside `bounds`. Null for any other key.
 */
export function regionByKey(r: Rect | null, key: string, resize: boolean, bounds: Rect): Rect | null {
  const dx = key === "ArrowRight" ? REGION_KEY_STEP : key === "ArrowLeft" ? -REGION_KEY_STEP : 0;
  const dy = key === "ArrowDown" ? REGION_KEY_STEP : key === "ArrowUp" ? -REGION_KEY_STEP : 0;
  if (!dx && !dy && key !== "Enter") return null;
  if (!r) return { x: bounds.x + bounds.w / 4, y: bounds.y + bounds.h / 4, w: bounds.w / 2, h: bounds.h / 2 };
  const within = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));
  return resize
    ? { ...r, w: within(r.w + dx, MIN_REGION, bounds.x + bounds.w - r.x), h: within(r.h + dy, MIN_REGION, bounds.y + bounds.h - r.y) }
    : { ...r, x: within(r.x + dx, bounds.x, bounds.x + bounds.w - r.w), y: within(r.y + dy, bounds.y, bounds.y + bounds.h - r.h) };
}

export const bigEnough = (r: Rect): boolean => r.w >= MIN_REGION && r.h >= MIN_REGION;

/** How much of the page area the region covers, as the chip says it ("62×34%"). */
export function regionShare(r: Rect, bounds: Rect): string {
  const pct = (a: number, b: number) => (b > 0 ? Math.max(1, Math.min(100, Math.round((a / b) * 100))) : 0);
  return `${pct(r.w, bounds.w)}×${pct(r.h, bounds.h)}%`;
}

export interface RegionAsk { prompt: string; attachments: ({ kind: "image"; title: string; mediaType: string; data: string } | { kind: "text"; title: string; text: string; url: string })[] }

/** The Agent hand-off: the picture, and a line naming the page it was cut from. No prompt: the person writes the question. */
export function regionAsk(page: { url: string; title: string }, picture: RegionPicture, share: string): RegionAsk {
  const host = hostOf(page.url);
  const title = `Region · ${host || "page"} · ${share}`.slice(0, 80);
  return {
    prompt: "",
    attachments: [
      { kind: "image", title, mediaType: picture.mediaType, data: picture.data },
      { kind: "text", title: `Page · ${host || "page"}`.slice(0, 80), text: `A part of “${(page.title || host || page.url).slice(0, 160)}”, pictured as the person sees it.`, url: page.url },
    ],
  };
}

// ---------------------------------------------------------------- the text in the region, for Notes

/** The most text "Save text to Notes" reads out of a region: Notes' own cap on a capture's chosen text. */
export const REGION_TEXT_MAX = 20_000;
/** What the card says when the region holds no text. */
export const NO_REGION_TEXT = "This area has no text to keep. Notes keeps text.";
export const REGION_TEXT_FAILED = "Couldn't read the text in that part of the page.";

/** The region as shares of the page area (0..1), so the page can find it in its own CSS pixels whatever the zoom. */
export interface RegionShare { x: number; y: number; w: number; h: number }
export function regionFraction(r: Rect, bounds: Rect): RegionShare {
  const f = (v: number, of: number) => (of > 0 ? Math.round(Math.max(0, Math.min(1, v / of)) * 10_000) / 10_000 : 0);
  return { x: f(r.x - bounds.x, bounds.w), y: f(r.y - bounds.y, bounds.h), w: f(r.w, bounds.w), h: f(r.h, bounds.h) };
}

/**
 * The script run in the page to read the text drawn inside the region: each visible text node whose words sit inside it (a
 * word counts when its middle does), in document order, a new line between blocks. Script, style and form fields are left
 * out. Only numbers go into the script. What comes back is the page's own text and as untrusted as the rest of it.
 */
export function regionTextScript(f: RegionShare, max = REGION_TEXT_MAX): string {
  const n = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
  // String.raw: the backslashes are the script's own.
  return String.raw`(() => {
  const W = innerWidth, H = innerHeight, L = ${n(f.x)} * W, T = ${n(f.y)} * H, R = L + ${n(f.w)} * W, B = T + ${n(f.h)} * H, MAX = ${Math.max(0, Math.floor(max))};
  const mid = (r) => r.width > 0 && r.height > 0 && r.left + r.width / 2 >= L && r.left + r.width / 2 <= R && r.top + r.height / 2 >= T && r.top + r.height / 2 <= B;
  const meets = (r) => r.width > 0 && r.height > 0 && r.right > L && r.left < R && r.bottom > T && r.top < B;
  const root = document.body || document.documentElement;
  if (!root) return "";
  const skip = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|INPUT|SELECT|OPTION)$/;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (!t.parentElement || skip.test(t.parentElement.tagName) || !/\S/.test(t.data) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const block = (el) => { let e = el; while (e && e !== root && /^inline/.test(getComputedStyle(e).display)) e = e.parentElement; return e; };
  const range = document.createRange();
  let out = "", last = null;
  for (let t = walk.nextNode(); t && out.length < MAX; t = walk.nextNode()) {
    range.selectNodeContents(t);
    if (!meets(range.getBoundingClientRect())) continue;
    const st = getComputedStyle(t.parentElement);
    if (st.visibility !== "visible" || Number(st.opacity) === 0) continue;
    let text;
    if ([...range.getClientRects()].every(mid)) text = t.data;
    else {
      const words = [], re = /\S+/g;
      for (let m = re.exec(t.data); m; m = re.exec(t.data)) {
        range.setStart(t, m.index); range.setEnd(t, m.index + m[0].length);
        if (mid(range.getBoundingClientRect())) words.push(m[0]);
      }
      text = words.join(" ");
    }
    text = text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const b = block(t.parentElement);
    out += (out ? (b !== last ? "\n" : " ") : "") + text;
    last = b;
  }
  return out.slice(0, MAX);
})()`;
}

/** The page's answer as text Notes may be handed: a string, line ends made `\n`, blank lines squeezed, cut. "" when none. */
export function regionText(v: unknown, max = REGION_TEXT_MAX): string {
  if (typeof v !== "string") return "";
  return v.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max).trim();
}

/** The "Save to Notes" sheet's params for the text of a region: a clip that cites the page, and the tab the way the page's own save does. */
export function regionCapture(tab: Pick<Tab, "id" | "url" | "title" | "private" | "agent">, text: string) {
  const kinFrom = citedTabOf(tab);
  const kinPage = kinFrom ? citedPageOf(tab) : undefined;
  const capture = { url: tab.url, title: tab.title || hostOf(tab.url) || tab.url, selection: text, app: "Browser", prefer: "clip" };
  return { capture, ...(kinFrom ? { kinFrom } : {}), ...(kinPage ? { kinPage } : {}) };
}
