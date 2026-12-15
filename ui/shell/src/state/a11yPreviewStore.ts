// Accessibility that previews (labs.a11ypreview): the live part. A preview paints a draft of the accessibility settings onto
// the real shell (<html> attributes, the kit's text scale and motion, which app frames follow through the shell's `motion`
// message) without storing anything, measures a sample of the real UI before and after, and puts itself back after
// PREVIEW_MS. Apply keeps the draft through the same setters Settings uses (so it syncs like any other choice), and for
// PUT_BACK_MS one step puts the old settings back. Leaving the page puts a preview back. Nothing here leaves the device
// except the core settings Mini already saves for these choices.
import { signal } from "@preact/signals";
import { recordLabUse } from "./labUse";
import { applyMotion, applyTextSize, getMotion, getTextSize, setMotion, setTextSize } from "@mini/kit";
import {
  accentPref, applyAccessAttrs, applyAppearance, choose, colorFilterPref, contrastPref, densityPref, setColorFilter, setContrast,
  setTargets, setTransparency, targetsPref, transparencyPref,
} from "./appearance";
import {
  CVD_MATRICES, PREVIEW_MS, PUT_BACK_MS, changedFields, describeChanges, feMatrix, flattenLayers, hasKeepable, keepable,
  parseBlur, parseColourPct, parseDuration, parsePx, ratioOver, readColor, type A11yField, type A11yMeasures, type A11ySettings, type Vision,
} from "./a11yPreview";
import { announce } from "./announce";
import { labA11yPreview } from "./labSignals";
import { toast } from "./store";

export interface A11yPreviewState {
  /** The kept settings when the preview started. */
  from: A11ySettings;
  /** What is on screen now. */
  draft: A11ySettings;
  before: A11yMeasures;
  after: A11yMeasures;
  /** When the preview puts itself back. */
  endsAt: number;
}
export interface A11yAppliedState { from: A11ySettings; to: A11ySettings; until: number }

export const a11yPreview = signal<A11yPreviewState | null>(null);
export const a11yApplied = signal<A11yAppliedState | null>(null);

type Timer = ReturnType<typeof setTimeout>;
interface Deps { now: () => number; setTimer: (f: () => void, ms: number) => Timer; clearTimer: (t: Timer) => void; doc: () => Document | undefined }
const realDeps: Deps = {
  now: () => Date.now(),
  setTimer: (f, ms) => setTimeout(f, ms),
  clearTimer: (t) => clearTimeout(t),
  doc: () => (typeof document === "undefined" ? undefined : document),
};
let deps: Deps = realDeps;
let previewTimer: Timer | null = null;
let appliedTimer: Timer | null = null;
let measure: (() => A11yMeasures) | null = null;

/** The settings kept now (what Settings shows when nothing is previewed). */
export function committedA11y(): A11ySettings {
  return {
    textSize: getTextSize(), motion: getMotion(), transparency: transparencyPref.peek(), contrast: contrastPref.peek(),
    targets: targetsPref.peek(), filter: colorFilterPref.peek(), vision: "none",
  };
}

/** The Settings page registers how to measure its sample of the real UI; null when it goes. */
export function setA11yMeasure(f: (() => A11yMeasures) | null): void { measure = f; }
const measureNow = (): A11yMeasures => { try { return measure?.() ?? {}; } catch { return {}; } };

// ---------------------------------------------------------------- painting
const FILTERS_ID = "mini-cvd-filters";
const SVG_NS = "http://www.w3.org/2000/svg";
/** The colour-vision matrices as SVG filters the stylesheet can point at (`filter: url(#mini-cvd-protanopia)`). Once. */
export function ensureVisionFilters(doc: Document): void {
  try {
    if (doc.getElementById(FILTERS_ID) || !doc.body) return;
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("id", FILTERS_ID);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none");
    const defs = doc.createElementNS(SVG_NS, "defs");
    for (const [id, m] of Object.entries(CVD_MATRICES)) {
      const f = doc.createElementNS(SVG_NS, "filter");
      f.setAttribute("id", `mini-cvd-${id}`);
      f.setAttribute("color-interpolation-filters", "linearRGB");
      const cm = doc.createElementNS(SVG_NS, "feColorMatrix");
      cm.setAttribute("type", "matrix");
      cm.setAttribute("values", feMatrix(m));
      f.appendChild(cm);
      defs.appendChild(f);
    }
    svg.appendChild(defs);
    doc.body.appendChild(svg);
  } catch { /* a stubbed DOM: no filters, the check does nothing */ }
}

function paintVision(v: Vision, doc: Document | undefined) {
  const root = doc?.documentElement;
  if (!root || typeof root.setAttribute !== "function") return;
  if (v === "none") root.removeAttribute("data-vision");
  else { ensureVisionFilters(doc!); root.setAttribute("data-vision", v); }
}

/** Paint the fields that differ between what is on screen (`shown`) and `next`, and only those. */
export function paintA11y(shown: A11ySettings, next: A11ySettings, doc: Document | undefined = deps.doc()): void {
  const ch = new Set<A11yField>(changedFields(shown, next));
  if (!ch.size) return;
  if (ch.has("textSize")) applyTextSize(next.textSize, doc);
  if (ch.has("motion")) applyMotion(next.motion, doc);
  if (ch.has("transparency") || ch.has("contrast")) applyAppearance(accentPref.peek(), densityPref.peek(), next.transparency, doc, next.contrast);
  if (ch.has("targets") || ch.has("filter")) applyAccessAttrs(next.targets, next.filter, doc);
  if (ch.has("vision")) paintVision(next.vision, doc);
}

/** Paint every field of `s`, not only the ones that changed: the shell as `s` says it should look. */
function paintAll(s: A11ySettings, doc: Document | undefined = deps.doc()): void {
  applyTextSize(s.textSize, doc);
  applyMotion(s.motion, doc);
  applyAppearance(accentPref.peek(), densityPref.peek(), s.transparency, doc, s.contrast);
  applyAccessAttrs(s.targets, s.filter, doc);
  paintVision(s.vision, doc);
}

// Other setters (an accent or density choice, a sync from another window) redraw <html> from the kept settings, which would
// wipe a preview that is still standing. Draw the draft again once they are done.
let repaintQueued = false;
function repaintDraft() {
  if (repaintQueued) return;
  repaintQueued = true;
  queueMicrotask(() => {
    repaintQueued = false;
    const cur = a11yPreview.peek();
    if (cur) paintAll(cur.draft);
  });
}
for (const s of [accentPref, densityPref, transparencyPref, contrastPref, targetsPref, colorFilterPref]) s.subscribe(repaintDraft);

// ---------------------------------------------------------------- the preview
function armPreview() {
  if (previewTimer) deps.clearTimer(previewTimer);
  previewTimer = deps.setTimer(() => { previewTimer = null; putBackPreview("timeout"); }, PREVIEW_MS);
}
function disarmPreview() { if (previewTimer) { deps.clearTimer(previewTimer); previewTimer = null; } }

/**
 * Preview a change on the real shell: `patch` on top of the current draft (or the kept settings). A draft that matches the
 * kept settings again ends the preview. Each change restarts the minute.
 */
export function previewA11y(patch: Partial<A11ySettings>): void {
  const cur = a11yPreview.peek();
  const from = cur?.from ?? committedA11y();
  const shown = cur?.draft ?? from;
  const draft: A11ySettings = { ...shown, ...patch };
  if (!changedFields(from, draft).length) { if (cur) putBackPreview("asked"); return; }
  recordLabUse("a11ypreview");
  const before = cur?.before ?? measureNow();
  paintA11y(shown, draft);
  const after = measureNow();
  armPreview();
  a11yPreview.value = { from, draft, before, after, endsAt: deps.now() + PREVIEW_MS };
  const said = describeChanges(from, draft);
  announce(`Previewing ${said}. Apply to keep it, or Put back.`, { key: "a11y-preview", coalesceMs: 400 });
}

/** End the preview and redraw the kept settings. `timeout` says so in a toast too. */
export function putBackPreview(why: "asked" | "timeout" | "left" = "asked"): boolean {
  const cur = a11yPreview.peek();
  if (!cur) return false;
  disarmPreview();
  // What is kept now, not what was kept when the preview began: a choice made meanwhile (another window, a sync) stays.
  paintAll(committedA11y());
  a11yPreview.value = null;
  if (why === "timeout") toast("The accessibility preview put itself back. Nothing was kept.", { icon: "history" });
  else if (why === "asked") announce("Put back. Nothing was kept.");
  return true;
}

function commit(from: A11ySettings, to: A11ySettings) {
  for (const f of changedFields(from, to)) {
    if (f === "textSize") setTextSize(to.textSize);
    else if (f === "motion") { setMotion(to.motion); choose("general.motion", null, to.motion); }
    else if (f === "transparency") setTransparency(to.transparency);
    else if (f === "contrast") setContrast(to.contrast);
    else if (f === "targets") setTargets(to.targets);
    else if (f === "filter") setColorFilter(to.filter);
  }
}

/** Keep the previewed settings (the colour-vision check is dropped: it is a look, not a setting). False when nothing to keep. */
export function applyA11yPreview(): boolean {
  const cur = a11yPreview.peek();
  if (!cur || !hasKeepable(cur.from, cur.draft)) return false;
  const to = keepable(cur.from, cur.draft);
  disarmPreview();
  paintA11y(cur.draft, to);
  a11yPreview.value = null;
  commit(cur.from, to);
  if (appliedTimer) deps.clearTimer(appliedTimer);
  const until = deps.now() + PUT_BACK_MS;
  const applied = { from: cur.from, to, until };
  a11yApplied.value = applied;
  appliedTimer = deps.setTimer(() => { appliedTimer = null; a11yApplied.value = null; }, PUT_BACK_MS);
  const said = describeChanges(cur.from, to);
  toast(`Kept: ${said}.`, {
    action: "Put back", onAction: () => { if (a11yApplied.peek() === applied) putBackApplied(); }, icon: "check", ttl: 10_000,
  });
  announce(`Kept: ${said}. Put back how it was stays in Settings for 10 minutes.`);
  return true;
}

/** Put back what Apply changed, except settings kept differently since. False when there is nothing to put back. */
export function putBackApplied(): boolean {
  const cur = a11yApplied.peek();
  if (!cur || deps.now() > cur.until) { a11yApplied.value = null; return false; }
  if (a11yPreview.peek()) putBackPreview("left");
  if (appliedTimer) { deps.clearTimer(appliedTimer); appliedTimer = null; }
  a11yApplied.value = null;
  const now = committedA11y();
  const back: A11ySettings = { ...now };
  for (const f of changedFields(cur.from, cur.to)) {
    if (now[f] === cur.to[f]) (back as unknown as Record<string, unknown>)[f] = cur.from[f];
  }
  const said = describeChanges(now, back);
  if (!said) {
    const text = "These accessibility settings changed after Apply. Nothing was put back.";
    announce(text);
    toast(text, { icon: "info" });
    return false;
  }
  commit(now, back);
  const text = `Put back how it was: ${said}.`;
  announce(text);
  toast(text, { icon: "history" });
  return true;
}

/** Turning the lab off ends a preview and forgets the one step back: those plain rows never offer it, and it would undo later choices. */
labA11yPreview.subscribe((on) => {
  if (on) return;
  putBackPreview("left");
  if (appliedTimer) { deps.clearTimer(appliedTimer); appliedTimer = null; }
  a11yApplied.value = null;
});

// ---------------------------------------------------------------- measuring the real UI
/** The colour behind `el`: its background and its ancestors', flattened onto the page's own light or dark base. */
export function backgroundBehind(el: Element): [number, number, number] {
  const layers = [];
  let n: Element | null = el;
  while (n) {
    const c = readColor(getComputedStyle(n).backgroundColor);
    if (c && c.alpha > 0) { layers.push(c); if (c.alpha >= 1) break; }
    n = n.parentElement;
  }
  const dark = el.ownerDocument?.documentElement?.classList?.contains("dark") ?? false;
  return flattenLayers(layers, dark ? [0, 0, 0] : [1, 1, 1]) as [number, number, number];
}

/**
 * The numbers on a sample of the real UI: `[data-m="text"]` (body text), `[data-m="muted"]` (secondary text),
 * `[data-m="hair"]` (an element with a hairline border) and `[data-m="target"]` (a button), `[data-m="glass"]` (a surface
 * drawn with the menu material: its fill opacity and backdrop blur), plus the root's --dur-base and colour filter.
 */
export function measureA11ySample(root: HTMLElement): A11yMeasures {
  const q = (m: string): HTMLElement | null => { const sel = `[data-m="${m}"]`; return root.matches?.(sel) ? root : root.querySelector<HTMLElement>(sel); };
  const out: A11yMeasures = {};
  const text = q("text");
  if (text) out.textPx = parsePx(getComputedStyle(text).fontSize);
  const muted = q("muted");
  if (muted) out.mutedRatio = ratioOver(readColor(getComputedStyle(muted).color), backgroundBehind(muted));
  const hair = q("hair");
  if (hair) out.hairRatio = ratioOver(readColor(getComputedStyle(hair).borderTopColor), backgroundBehind(hair.parentElement ?? hair));
  const target = q("target");
  const h = target?.getBoundingClientRect().height;
  if (h && h > 0) out.targetPx = h;
  const glass = q("glass");
  if (glass) {
    const cs = getComputedStyle(glass);
    const fill = readColor(cs.backgroundColor);
    if (fill) out.glassPct = fill.alpha * 100;
    out.blurPx = parseBlur(cs.getPropertyValue("backdrop-filter") || cs.getPropertyValue("-webkit-backdrop-filter"));
  }
  const docEl = root.ownerDocument?.documentElement;
  if (docEl) {
    const cs = getComputedStyle(docEl);
    out.durMs = parseDuration(cs.getPropertyValue("--dur-base"));
    out.colourPct = parseColourPct(cs.getPropertyValue("filter"));
  }
  return out;
}

// ---------------------------------------------------------------- tests
/** For tests: replace the clock, timers and document, and forget any preview without painting. */
export function resetA11yPreviewForTest(d: Partial<Deps> = {}): void {
  if (previewTimer) deps.clearTimer(previewTimer);
  if (appliedTimer) deps.clearTimer(appliedTimer);
  previewTimer = appliedTimer = null;
  deps = { ...realDeps, ...d };
  measure = null;
  a11yPreview.value = null;
  a11yApplied.value = null;
}
