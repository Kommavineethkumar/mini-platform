// Every size at once (Labs, Builder setting `labsAllSizes`, off by default; design: docs/design/builder-sizes.md). The Device
// size switch above your app gains a fourth choice, All, that shows the app at phone, tablet and wide side by side, each a
// live copy in its own sandbox at its real width, all drawn to one scale so their sizes read true against each other.
//
// Framer's breakpoint view and Lovable's device toggle show sizes; what Mini adds is that each copy also looks at itself. A
// small checker inside each frame finds a part that runs off the side and buttons too small to tap on a phone, outlines the
// part in that copy, and names it under the frame in plain words. When something is wrong, one press puts a change request
// in the box, naming the sizes and the parts, for the person to read and send. Pure apart from `bootFit`, which runs in the
// frame and only posts what it measured.

export const SIZES_SETTING = "labsAllSizes";

export const sizesOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[SIZES_SETTING] === true;

export type SizeId = "phone" | "tablet" | "wide";

export interface Size {
  id: SizeId;
  label: string;
  /** The width the copy is laid out at, in CSS pixels. Wide is a common laptop width. */
  px: number;
}

export const SIZES: readonly Size[] = [
  { id: "phone", label: "Phone", px: 390 },
  { id: "tablet", label: "Tablet", px: 768 },
  { id: "wide", label: "Wide", px: 1280 },
];

/** Under this height, in CSS pixels, a button is hard to tap with a finger. Checked at phone size only. */
export const MIN_TAP = 32;
/** A part that pokes out by less than this is a rounding edge, not a problem. */
export const MIN_OVER = 2;
/** Words kept from a part's text when naming it. */
export const MAX_PART_WORDS = 40;

/** What a copy found when it measured itself. */
export interface Fit {
  /** How far, in CSS pixels, the widest part runs past the right edge. 0 when everything fits. */
  over: number;
  /** The part that runs off, named as a person would ("the table", "the heading "Orders""). */
  part?: string;
  /** Buttons and links shorter than MIN_TAP (phone only). */
  small: number;
}

/** One scale for all three copies, so a phone looks as much smaller than wide as it is. Never above 1. */
export function sizesScale(avail: number, gap: number, sizes: readonly Size[] = SIZES): number {
  const total = sizes.reduce((n, s) => n + s.px, 0);
  const room = avail - gap * Math.max(0, sizes.length - 1);
  if (!(room > 0) || total <= 0) return 0;
  return Math.min(1, room / total);
}

/** A fit posted from a frame, or null when the message is not one. */
export function readFit(e: unknown): Fit | null {
  if (!e || typeof e !== "object") return null;
  const r = e as Record<string, unknown>;
  if (r.type !== "fit") return null;
  const over = typeof r.over === "number" && Number.isFinite(r.over) ? Math.max(0, Math.round(r.over)) : 0;
  const small = typeof r.small === "number" && Number.isFinite(r.small) ? Math.max(0, Math.floor(r.small)) : 0;
  const part = typeof r.part === "string" ? r.part.replace(/\s+/g, " ").trim().slice(0, MAX_PART_WORDS + 20) : "";
  return { over: over >= MIN_OVER ? over : 0, small, ...(part && over >= MIN_OVER ? { part } : {}) };
}

export const fits = (f: Fit | null | undefined): boolean => !f || (f.over === 0 && f.small === 0);

/** The line under a copy: "Fits", or what is wrong in plain words. Null while the copy has not measured yet. */
export function fitLine(f: Fit | null | undefined): string | null {
  if (!f) return null;
  const bits: string[] = [];
  if (f.over > 0) bits.push(`${f.part ? capital(f.part) : "Something"} runs ${f.over} px off the side`);
  if (f.small > 0) bits.push(f.small === 1 ? "1 button is small to tap" : `${f.small} buttons are small to tap`);
  return bits.length ? `${bits.join(". ")}.` : "Fits";
}

/**
 * The change request the Fix button puts in the box. Names each size with a problem and its width, and each part, so the
 * model knows what to change and the person can read it as their own words. Empty when every copy fits.
 */
export function fixAsk(found: Partial<Record<SizeId, Fit>>, sizes: readonly Size[] = SIZES): string {
  const lines: string[] = [];
  for (const s of sizes) {
    const f = found[s.id];
    if (!f || fits(f)) continue;
    const bits: string[] = [];
    if (f.over > 0) bits.push(`${f.part ?? "something"} runs off the side`);
    if (f.small > 0) bits.push(f.small === 1 ? "one button is too small to tap" : `${f.small} buttons are too small to tap`);
    lines.push(`on a ${s.label.toLowerCase()} (${s.px} px wide), ${bits.join(" and ")}`);
  }
  if (!lines.length) return "";
  return `Make the app fit every screen size: ${lines.join("; ")}. Keep the look and everything else the same.`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Runs inside each copy (serialised into the frame by `buildAppDoc` with `fit`). Measures after load, after the app changes
 * its own page and when the frame resizes; outlines the part that runs off in this copy only; posts `{type:"fit"}` to the
 * stage on its channel. It reads the page and changes nothing but that one outline.
 */
export function bootFit(win: Window, cfg: { channel: string; phone: boolean; minTap: number; maxWords: number }) {
  const doc = win.document;
  const post = (m: Record<string, unknown>) => {
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ }
  };
  const KIND: Record<string, string> = {
    table: "the table", img: "the picture", svg: "the picture", canvas: "the drawing", pre: "the code block", nav: "the menu",
    header: "the header", footer: "the footer", form: "the form", ul: "the list", ol: "the list", input: "a text box",
    textarea: "a text box", select: "a choice", button: "a button", a: "a link", h1: "the heading", h2: "the heading",
    h3: "the heading", p: "a paragraph", video: "the video", iframe: "an embed",
  };
  const name = (el: Element): string => {
    const kind = KIND[el.tagName.toLowerCase()] ?? "a part";
    const words = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
    if (!words || kind === "the table" || kind === "the list") return kind;
    const cut = words.length > cfg.maxWords ? `${words.slice(0, cfg.maxWords).trimEnd()}…` : words;
    return `${kind} "${cut}"`;
  };
  let marked: HTMLElement | null = null;
  let markedWas = "";
  const mark = (el: HTMLElement | null) => {
    if (marked === el) return;
    if (marked) marked.style.outline = markedWas;
    marked = el;
    if (el) {
      markedWas = el.style.outline;
      el.style.outline = "2px dashed rgba(217, 119, 6, 0.9)"; // style-ok: drawn inside the sandboxed app, which has no kit tokens
    }
  };
  // Not a problem: a part wholly past the edge (a drawer kept off screen until it is opened), or one inside a box that
  // scrolls or clips sideways and itself fits (a wide table in a scrolling box is the usual way to fit one on a phone).
  const meant = (el: HTMLElement, r: DOMRect, vw: number): boolean => {
    if (r.left + win.scrollX >= vw - 1) return true;
    for (let up = el.parentElement; up && up !== doc.body && up !== doc.documentElement; up = up.parentElement) {
      const x = win.getComputedStyle(up).overflowX;
      if (x && x !== "visible" && up.getBoundingClientRect().right + win.scrollX <= vw + 1) return true;
    }
    return false;
  };
  const measure = () => {
    const vw = doc.documentElement.clientWidth || win.innerWidth;
    let worst: HTMLElement | null = null;
    let over = 0;
    const all = doc.body ? doc.body.getElementsByTagName("*") : [];
    for (let i = 0; i < all.length; i++) {
      const el = all[i] as HTMLElement;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const by = r.right + win.scrollX - vw;
      // The outermost part that runs off is the one to name: its children run off only because it does.
      if (by > over + 1 && !worst?.contains(el) && !meant(el, r, vw)) { over = by; worst = el; }
    }
    const page = Math.max(0, doc.documentElement.scrollWidth - vw);
    if (!worst && page > 1) over = page;
    let small = 0;
    if (cfg.phone) {
      const taps = doc.querySelectorAll("button, a[href], [role=button], input[type=button], input[type=submit], select");
      taps.forEach((t) => {
        const r = t.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0 && r.height < cfg.minTap)) return;
        const visibility = win.getComputedStyle(t).visibility;
        if (visibility !== "hidden" && visibility !== "collapse") small++;
      });
    }
    mark(over > 1 ? worst : null);
    post({ type: "fit", over, small, ...(worst && over > 1 ? { part: name(worst) } : {}) });
  };
  let timer = 0;
  const soon = () => { win.clearTimeout(timer); timer = win.setTimeout(measure, 250); };
  win.addEventListener("load", soon);
  win.addEventListener("resize", soon);
  try {
    new (win as Window & typeof globalThis).MutationObserver((list: MutationRecord[]) => {
      // The outline itself is a change to the page; measuring again for it would never settle.
      if (list.every((m) => m.type === "attributes" && m.target === marked)) return;
      soon();
    }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  } catch { /* no observer: the load and resize measures still run */ }
  soon();
}
