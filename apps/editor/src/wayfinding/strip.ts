// The overview beside the scrollbar: the whole file as small as it has to be to fit, in the colours of the code, with what
// matters in it on top: the lines that changed, the problems, the words that were looked for, the bookmarks. A press goes
// there, a drag scrolls, and resting on it shows the lines under the pointer large enough to read (wayField.ts puts it in).
import { language, syntaxTree } from "@codemirror/language";
import { getSearchQuery, searchPanelOpen } from "@codemirror/search";
import type { EditorState, Text } from "@codemirror/state";
import { EditorView, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { changesShown } from "../changes/changesField";
import { type ChangeKind, changesBetween } from "../changes/model";
import { problemsShown } from "../problems/problemsField";
import { runMarksNow } from "../runerrors/runErrorsField";
import { chainAt, type Section } from "./sections";
import type { MarkNow } from "./wayField";

export interface StripParts {
  saved(): Text | undefined;
  sections(state: EditorState): readonly Section[];
  marks(state: EditorState): MarkNow[];
  draw(state: EditorState, from: number, to: number, into: HTMLElement): void;
}

/** How wide it is, with the picture of the file and without: in a narrow pane only the marks are left. */
const WIDE = 78, NARROW = 16, WIDE_FROM = 620, NARROW_FROM = 340;
/** Where the picture starts and how much of the right is kept for marks. */
const LEFT = 9, RIGHT = 10;
/** The most a line takes, so a file a little longer than the pane is not drawn as stripes. */
const LINE_MAX = 3;
/** This many letters fill the width; what goes on is cut. */
const COLS = 96;
/** Text past this is drawn without its colours: walking the whole tree would take longer than it is worth. */
const COLOUR_MAX = 600_000;
const FOUND_MAX = 2_000, SNAP = 4, THUMB_MIN = 20, COMPARE_MAX = 20_000;

type Token = "word" | "keyword" | "name" | "string" | "value" | "note" | "type" | "head";
const TOKENS: readonly Token[] = ["word", "keyword", "name", "string", "value", "note", "type", "head"];
const VARS: Record<Token, string> = { word: "--code-ink, var(--ink2)", keyword: "--code-word, var(--agent-ink)", name: "--code-name, var(--link)", string: "--code-text, var(--ok-ink)", value: "--code-value, var(--private)", note: "--code-note, var(--faint)", type: "--code-type, var(--progress-ink)", head: "--code-ink, var(--ink)" };
const kinds = tagHighlighter([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: "note" },
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.tagName], class: "keyword" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName)), t.link, t.url], class: "name" },
  { tag: [t.string, t.special(t.string), t.regexp], class: "string" },
  { tag: [t.number, t.bool, t.null, t.atom], class: "value" },
  { tag: [t.typeName, t.className, t.namespace, t.macroName], class: "type" },
  { tag: [t.heading], class: "head" },
]);

export type SpotKind = "added" | "changed" | "removed" | "problem" | "warning" | "found" | "same" | "bookmark";
export interface Spot { kind: SpotKind; /** 1-based. */ line: number; to: number; words?: string }
const SPOT_VAR: Record<SpotKind, string> = { added: "--ok", changed: "--progress", removed: "--danger", problem: "--danger", warning: "--warn", found: "--warn", same: "--hair3", bookmark: "--private" };
const SPOT_WORDS: Record<SpotKind, string> = { added: "Added", changed: "Changed", removed: "Lines removed here", problem: "Problem", warning: "Worth a look", found: "Found here", same: "The same words", bookmark: "Bookmark" };
/** Of several that lie on each other the one a press means. */
const FIRST: readonly SpotKind[] = ["bookmark", "problem", "found", "warning", "removed", "changed", "added", "same"];

/** How tall one line is drawn, so all of them fit. */
export const lineHeightFor = (lines: number, height: number): number => Math.min(LINE_MAX, height / Math.max(1, lines));
/** The spot a press at `y` means: the nearest within reach, the more telling kind first. */
export function spotNear(spots: readonly Spot[], y: number, h: number): Spot | null {
  let best: Spot | null = null, far = SNAP + 1;
  for (const s of spots) {
    if (s.kind === "same") continue;
    const top = (s.line - 1) * h, bottom = Math.max(top + 3, s.to * h), d = y < top ? top - y : y > bottom ? y - bottom : 0;
    if (d > SNAP) continue;
    if (!best || d < far - 0.5 || (Math.abs(d - far) <= 0.5 && FIRST.indexOf(s.kind) < FIRST.indexOf(best.kind))) { best = s; far = d; }
  }
  return best;
}

type Rgb = readonly [number, number, number];
const still = (): boolean => { const r = document.documentElement; return r.dataset.motion === "reduced" || (r.dataset.motion !== "full" && !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches); };

export class Strip implements PluginValue {
  private root = document.createElement("div");
  private shape = document.createElement("canvas");
  private over = document.createElement("canvas");
  private thumb = document.createElement("div");
  private lens = document.createElement("div");
  private width = 0;
  private height = 0;
  private lines = 0;
  private h = LINE_MAX;
  private spots: Spot[] = [];
  private inks = new Map<string, Rgb>();
  private shapeTimer: ReturnType<typeof setTimeout> | undefined;
  private spotTimer: ReturnType<typeof setTimeout> | undefined;
  private lensTimer: ReturnType<typeof setTimeout> | undefined;
  private cost = 0;
  private drag: { grab: number; moved: boolean; y: number; spot: Spot | null } | null = null;
  private lensAt = 0;
  private looks: MutationObserver | undefined;
  private found: { key: string; doc: Text; list: Spot[] } | null = null;
  private own: { doc: Text; saved: Text; list: Spot[] } | null = null;
  private scrolled = () => { this.view.requestMeasure(this.measure); };
  private measure = { read: () => this.read(), write: (r: ReturnType<Strip["read"]>) => { this.write(r); }, key: this };

  constructor(private view: EditorView, private parts: StripParts) {
    this.root.className = "cm-over";
    this.root.setAttribute("aria-hidden", "true"); // every place in it has a key or a list of its own
    this.root.hidden = true;
    this.over.className = "cm-over-marks";
    this.thumb.className = "cm-over-thumb";
    this.lens.className = "cm-lens";
    this.lens.hidden = true;
    this.lens.setAttribute("aria-hidden", "true");
    this.root.append(this.shape, this.over, this.thumb);
    view.dom.append(this.root, this.lens);
    view.scrollDOM.addEventListener("scroll", this.scrolled, { passive: true });
    this.root.addEventListener("pointerdown", this.down);
    this.root.addEventListener("pointermove", this.move);
    this.root.addEventListener("pointerup", this.up);
    this.root.addEventListener("pointercancel", this.up);
    this.root.addEventListener("pointerleave", this.leave);
    this.root.addEventListener("wheel", this.wheel, { passive: true });
    if (typeof MutationObserver !== "undefined") {
      this.looks = new MutationObserver(() => { this.inks.clear(); this.later(0); this.spotsLater(0); });
      this.looks.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-look", "data-contrast"] });
      // The colours the person chose for code (codelook/) are worn by the Editor itself.
      const editor = document.querySelector(".ed");
      if (editor) this.looks.observe(editor, { attributes: true, attributeFilter: ["style"] });
    }
    this.scrolled();
    this.spotsLater(0);
  }

  update(u: ViewUpdate) {
    if (u.docChanged || u.geometryChanged || u.viewportChanged) this.scrolled();
    if (u.docChanged) this.later(Math.max(90, this.cost * 5));
    else if (syntaxTree(u.startState) !== syntaxTree(u.state) || u.startState.facet(language) !== u.state.facet(language)) this.later(200);
    if (u.docChanged) this.spotsLater(90);
    else if (u.transactions.some((tr) => tr.effects.length > 0 || tr.reconfigured)) this.spotsLater(16);
    else if (u.selectionSet) this.spotsLater(120);
  }
  destroy() {
    clearTimeout(this.shapeTimer); clearTimeout(this.spotTimer); clearTimeout(this.lensTimer);
    this.looks?.disconnect();
    this.view.scrollDOM.removeEventListener("scroll", this.scrolled);
    this.view.dom.style.removeProperty("--cm-over-w");
    this.root.remove(); this.lens.remove();
  }

  // -------------------------------------------------------------- where it is and what of the file is in sight

  private read() {
    const { view } = this, box = view.scrollDOM, lines = view.state.doc.lines, across = view.dom.clientWidth, height = box.clientHeight;
    const room = height / view.defaultLineHeight, was = !this.root.hidden;
    // Only for a file that goes on past the pane, and not taken away again for one line less.
    const shows = height > 60 && across >= NARROW_FROM && lines > room * (was ? 1.02 : 1.2);
    const y = Math.max(0, box.scrollTop - view.documentPadding.top), at = (py: number) => { const b = view.lineBlockAtHeight(py); return view.state.doc.lineAt(b.from).number - 1 + (b.height ? Math.min(1, Math.max(0, (py - b.top) / b.height)) : 0); };
    return { width: !shows ? 0 : across >= WIDE_FROM ? WIDE : NARROW, height, lines, top: box.offsetTop, from: shows ? at(y) : 0, to: shows ? at(y + height) : 0 };
  }
  private write(r: ReturnType<Strip["read"]>) {
    const { view } = this, again = r.width !== this.width || r.height !== this.height || r.lines !== this.lines;
    if (r.width !== this.width) {
      this.root.hidden = !r.width;
      this.root.classList.toggle("narrow", r.width === NARROW);
      if (r.width) view.dom.style.setProperty("--cm-over-w", `${r.width}px`); else { view.dom.style.removeProperty("--cm-over-w"); this.hideLens(); }
      view.requestMeasure();
    }
    this.width = r.width; this.height = r.height; this.lines = r.lines;
    if (!r.width) return;
    this.h = lineHeightFor(r.lines, r.height);
    this.root.style.top = `${r.top}px`; this.root.style.height = `${r.height}px`;
    const tall = Math.max(THUMB_MIN, (r.to - r.from) * this.h), end = Math.min(r.height, r.lines * this.h);
    // At the very end the last lines can stand high in the pane: the light stays inside the picture.
    const top = Math.max(0, Math.min(r.from * this.h, Math.max(0, end - Math.min(tall, end))));
    this.thumb.style.transform = `translateY(${top}px)`; this.thumb.style.height = `${Math.min(tall, r.height)}px`;
    if (again) { this.later(0); this.drawSpots(); }
  }

  // -------------------------------------------------------------- the picture of the file

  private later(ms: number) { clearTimeout(this.shapeTimer); this.shapeTimer = setTimeout(() => { this.shapeTimer = undefined; this.drawShape(); }, ms); }
  /** The same colours as the page writes them, for what is drawn with a pen. */
  private said = new Map<string, string>();
  /** A colour of the look the Editor has now, as three numbers. */
  private ink(name: string): Rgb {
    const had = this.inks.get(name);
    if (had) return had;
    const probe = this.root.appendChild(document.createElement("i"));
    probe.style.color = `var(${name})`;
    const said = getComputedStyle(probe).color;
    probe.remove();
    const one = document.createElement("canvas");
    one.width = one.height = 1;
    const g = one.getContext("2d", { willReadFrequently: true });
    let rgb: Rgb = [128, 128, 128];
    if (g) { g.fillStyle = said; g.fillRect(0, 0, 1, 1); const [r = 0, gr = 0, b = 0, a = 255] = g.getImageData(0, 0, 1, 1).data; rgb = a ? [r, gr, b] : rgb; }
    this.inks.set(name, rgb);
    this.said.set(name, said);
    return rgb;
  }
  private size(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const dpr = Math.min(3, globalThis.devicePixelRatio || 1), w = Math.round(this.width * dpr), h = Math.round(this.height * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.style.width = `${this.width}px`; c.style.height = `${this.height}px`; }
    const g = c.getContext("2d");
    g?.clearRect(0, 0, w, h);
    return g;
  }
  private drawShape(): void {
    if (!this.width || this.root.hidden) return;
    const g = this.size(this.shape);
    if (!g || this.width !== WIDE) return;
    const started = performance.now(), { state } = this.view, { doc } = state, dpr = this.shape.width / this.width;
    const from = Math.round(LEFT * dpr), across = Math.round((WIDE - LEFT - RIGHT) * dpr), tall = this.shape.height, h = this.h * dpr, tab = state.tabSize;
    if (across < 1 || tall < 1) return;
    // How much ink each dot of the picture gets, and of which colour: many lines can share one.
    const ink = new Float32Array(across * tall), rgb = new Float32Array(across * tall * 3), per = across / COLS;
    const colours = TOKENS.map((k) => this.ink(VARS[k]));
    const kindsOf = doc.length <= COLOUR_MAX ? new Uint8Array(doc.length) : null;
    if (kindsOf) highlightTree(syntaxTree(state), kinds, (a, b, cls) => { const k = TOKENS.indexOf(cls.split(" ").at(-1) as Token); if (k > 0) kindsOf.fill(k, a, b); });
    const weight = h >= 1 ? 1 : h;
    let pos = 0, n = 0;
    for (const text of doc.iterLines()) {
      const top = n * h, y0 = Math.floor(top), y1 = Math.max(y0 + 1, Math.floor(top + (h >= 2 ? h * 0.68 : h)));
      let col = 0;
      for (let i = 0; i < text.length && col < COLS; i++) {
        const c = text.charCodeAt(i);
        if (c === 9) { col += tab - (col % tab); continue; }
        if (c === 32) { col++; continue; }
        const k = kindsOf?.[pos + i] ?? 0, colour = colours[k] ?? [0, 0, 0], x0 = Math.floor(col * per), x1 = Math.max(x0 + 1, Math.floor((col + 1) * per)), w = weight * (k === 7 ? 1.5 : 1);
        for (let y = y0; y < y1 && y < tall; y++) for (let x = x0; x < x1 && x < across; x++) {
          const at = y * across + x;
          ink[at] = (ink[at] ?? 0) + w;
          rgb[at * 3] = (rgb[at * 3] ?? 0) + colour[0] * w; rgb[at * 3 + 1] = (rgb[at * 3 + 1] ?? 0) + colour[1] * w; rgb[at * 3 + 2] = (rgb[at * 3 + 2] ?? 0) + colour[2] * w;
        }
        col++;
      }
      pos += text.length + 1; n++;
    }
    // Where lines share a dot nearly all of it is ink: paler, so what lies on it stands out.
    const most = h >= 1.2 ? 150 : 92;
    const image = g.createImageData(across, tall);
    for (let i = 0; i < ink.length; i++) {
      const w = ink[i] ?? 0;
      if (!w) continue;
      image.data[i * 4] = (rgb[i * 3] ?? 0) / w; image.data[i * 4 + 1] = (rgb[i * 3 + 1] ?? 0) / w; image.data[i * 4 + 2] = (rgb[i * 3 + 2] ?? 0) / w;
      image.data[i * 4 + 3] = Math.min(1, w) * most;
    }
    g.putImageData(image, from, 0);
    this.cost = performance.now() - started;
  }

  // -------------------------------------------------------------- what lies on it

  private spotsLater(ms: number) { this.spotTimer ??= setTimeout(() => { this.spotTimer = undefined; this.spots = this.gather(); this.drawSpots(); }, ms); }
  private gather(): Spot[] {
    const { view } = this, { state } = view, { doc } = state, lineAt = (pos: number) => doc.lineAt(Math.min(pos, doc.length)).number;
    const changes = changesShown(state)?.map((p): Spot => ({ kind: p.change.kind, line: lineAt(p.from), to: lineAt(p.to) })) ?? this.unsaved(doc);
    const problems = problemsShown(view).filter((p) => !p.unused).map((p): Spot => ({ kind: p.grade === "warning" || p.grade === "hint" ? "warning" : "problem", line: lineAt(p.from), to: lineAt(p.from), words: p.words.replaceAll("`", "") }));
    const ran = runMarksNow(state).map((p): Spot => ({ kind: "problem", line: lineAt(p.from), to: lineAt(p.from), words: p.words.replaceAll("`", "") }));
    const marks = this.parts.marks(state).map((m): Spot => ({ kind: "bookmark", line: m.line, to: m.line, ...(m.name ? { words: m.name } : {}) }));
    return [...changes, ...this.looked(state), ...problems, ...ran, ...marks];
  }
  /** With nothing else following what changed: what is not saved yet. */
  private unsaved(doc: Text): Spot[] {
    const saved = this.parts.saved();
    if (!saved || saved === doc || doc.lines > COMPARE_MAX || saved.lines > COMPARE_MAX) return [];
    if (this.own?.doc !== doc || this.own.saved !== saved) this.own = { doc, saved, list: saved.eq(doc) ? [] : changesBetween(saved.toJSON(), doc.toJSON()).map((c): Spot => { const line = Math.max(1, c.kind === "removed" ? c.now - 1 : c.now); return { kind: c.kind as ChangeKind, line, to: c.kind === "removed" ? line : c.nowTo }; }) };
    return this.own.list;
  }
  /** What the find bar looks for, or the other places that say what is selected. */
  private looked(state: EditorState): Spot[] {
    const query = getSearchQuery(state), open = searchPanelOpen(state) && query.valid && !!query.search, main = state.selection.main;
    const same = !open && main.to - main.from > 1 && main.to - main.from <= 100 ? state.sliceDoc(main.from, main.to) : "";
    const words = !same.includes("\n") && same.trim().length > 1 ? same : "";
    if (!open && !words) { this.found = null; return []; }
    const key = open ? `? ${query.search}\n${query.caseSensitive}${query.regexp}${query.wholeWord}` : `= ${words}`;
    if (this.found?.key === key && this.found.doc === state.doc) return this.found.list;
    const list: Spot[] = [], add = (pos: number) => { const line = state.doc.lineAt(pos).number; if (list.at(-1)?.line !== line) list.push({ kind: open ? "found" : "same", line, to: line }); };
    if (open) { const it = query.getCursor(state); for (let r = it.next(); !r.done && list.length < FOUND_MAX; r = it.next()) add(r.value.from); }
    else { const text = state.doc.toString(); for (let i = text.indexOf(words); i >= 0 && list.length < FOUND_MAX; i = text.indexOf(words, i + words.length)) add(i); }
    this.found = { key, doc: state.doc, list };
    return list;
  }
  private drawSpots(): void {
    if (!this.width || this.root.hidden) return;
    const g = this.size(this.over);
    if (!g) return;
    const dpr = this.over.width / this.width, w = this.width, { h } = this, narrow = w === NARROW;
    g.save();
    g.scale(dpr, dpr);
    const paint = (name: string, a = 1) => { this.ink(name); g.fillStyle = this.said.get(name) ?? ""; g.globalAlpha = a; };
    const caret = this.view.state.doc.lineAt(this.view.state.selection.main.head).number;
    paint("--ink", 0.34); g.fillRect(narrow ? 3 : LEFT - 3, (caret - 1) * h, w, Math.max(1, Math.min(h, 1.5)));
    // Several on one dot are drawn once: a long file with everything changed is one bar, not ten thousand.
    const last = new Map<SpotKind, number>();
    for (const kind of [...FIRST].reverse()) for (const s of this.spots) {
      if (s.kind !== kind) continue;
      const top = (s.line - 1) * h, tall = Math.max(2.5, (s.to - s.line + 1) * h), before = last.get(kind) ?? -9;
      if (top + tall <= before) continue;
      last.set(kind, top + tall);
      const name = SPOT_VAR[kind];
      if (kind === "added" || kind === "changed") { paint(name); g.beginPath(); g.roundRect(narrow ? 1 : 2, top, 3, tall, 1.5); g.fill(); }
      else if (kind === "removed") { paint(name); g.beginPath(); g.moveTo(narrow ? 1 : 2, top - 1); g.lineTo(narrow ? 6 : 7, top + 2.5); g.lineTo(narrow ? 1 : 2, top + 6); g.fill(); }
      else if (kind === "found") { if (!narrow) { paint(name, 0.26); g.fillRect(LEFT - 2, top - 0.5, w - LEFT - 1, Math.max(3, h + 1)); } paint(name); g.fillRect(w - 7, top, 6, Math.max(2.5, h)); }
      else if (kind === "same") { paint("--ink", 0.42); g.fillRect(w - 6, top, 4, 2); }
      else if (kind === "problem" || kind === "warning") { if (!narrow) { paint(name, 0.2); g.fillRect(LEFT - 2, top - 0.5, w - LEFT - 1, Math.max(3, h + 1)); } paint(name); g.beginPath(); g.arc(w - 4.5, top + 1.5, 2.8, 0, Math.PI * 2); g.fill(); }
      else {
        if (!narrow) { paint(name, 0.55); g.fillRect(LEFT - 2, top + 0.5, w - LEFT - 7, 1); }
        // The flag of the margin, small.
        const y = Math.max(0, top - 3), x = w - 9;
        paint("--ground-solid"); g.beginPath(); g.roundRect(x - 1, y - 1, 9, 12, 2); g.fill();
        paint(name); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 7, y); g.lineTo(x + 7, y + 10); g.lineTo(x + 3.5, y + 7.2); g.lineTo(x, y + 10); g.closePath(); g.fill();
      }
    }
    g.restore();
  }

  // -------------------------------------------------------------- the hand on it

  private lineOf(y: number): number { return Math.max(1, Math.min(this.lines, Math.floor(y / this.h) + 1)); }
  private topOf(y: number): number {
    const { view } = this, n = this.lineOf(y), b = view.lineBlockAt(view.state.doc.line(n).from);
    return b.top + b.height * Math.max(0, Math.min(1, y / this.h - (n - 1))) + view.documentPadding.top;
  }
  private y(e: PointerEvent): number { return e.clientY - this.root.getBoundingClientRect().top; }
  private down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const y = this.y(e), light = this.thumb.getBoundingClientRect(), on = e.clientY >= light.top && e.clientY <= light.bottom, box = this.view.scrollDOM, spot = spotNear(this.spots, y, this.h);
    this.root.setPointerCapture?.(e.pointerId);
    this.root.classList.add("held");
    this.drag = { grab: on ? y - (light.top - this.root.getBoundingClientRect().top) : light.height / 2, moved: false, y, spot };
    if (!on && !spot) box.scrollTo?.({ top: this.topOf(y) - box.clientHeight / 2, behavior: still() ? "auto" : "smooth" });
  };
  private move = (e: PointerEvent) => {
    const y = this.y(e), d = this.drag;
    if (!d) { this.lensSoon(y); return; }
    if (!d.moved && Math.abs(y - d.y) < 3) return;
    d.moved = true;
    this.hideLens();
    this.view.scrollDOM.scrollTop = this.topOf(Math.max(0, y - d.grab));
  };
  private up = (e: PointerEvent) => {
    const d = this.drag;
    this.drag = null;
    this.root.classList.remove("held");
    if (!d || d.moved || e.type === "pointercancel" || !d.spot) return;
    // A press on something goes to it, caret and all, so Back comes home from it.
    const line = this.view.state.doc.line(Math.min(d.spot.line, this.view.state.doc.lines));
    this.view.dispatch({ selection: { anchor: line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0) }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    this.view.focus();
  };
  private leave = () => { if (!this.drag) this.hideLens(); };
  private wheel = (e: WheelEvent) => { this.view.scrollDOM.scrollTop += e.deltaMode === 1 ? e.deltaY * this.view.defaultLineHeight : e.deltaY; this.hideLens(); };

  // -------------------------------------------------------------- the lines under the pointer, to read

  private lensSoon(y: number) {
    this.lensAt = y;
    if (!this.lens.hidden) { this.drawLens(); return; }
    clearTimeout(this.lensTimer);
    this.lensTimer = setTimeout(() => this.drawLens(), 90);
  }
  private hideLens() { clearTimeout(this.lensTimer); this.lens.hidden = true; }
  private drawLens() {
    const { view, lens } = this, { state } = view, { doc } = state, y = this.lensAt;
    if (!this.width || y > this.lines * this.h + 6) { this.hideLens(); return; }
    const spot = spotNear(this.spots, y, this.h), n = Math.min(doc.lines, spot && (spot.line > this.lineOf(y) || spot.to < this.lineOf(y)) ? spot.line : this.lineOf(y));
    lens.textContent = "";
    const add = (to: HTMLElement, tag: string, cls: string, text?: string) => { const el = to.appendChild(document.createElement(tag)); el.className = cls; if (text !== undefined) el.textContent = text; return el; };
    const head = add(lens, "div", "cm-lens-head"), list = this.parts.sections(state), chain = chainAt(list, doc.line(n).from + (/^\s*/.exec(doc.line(n).text)?.[0].length ?? 0));
    const names = chain.slice(-2).flatMap((i) => list[i]?.name ?? []);
    add(head, "span", "cm-lens-where", names.length ? names.join(" › ") : "");
    add(head, "span", "cm-lens-line", `Line ${n.toLocaleString()}`);
    const code = add(lens, "div", "cm-lens-code"), first = Math.max(1, Math.min(n - 3, doc.lines - 6)), lines = Array.from({ length: Math.min(7, doc.lines) }, (_, i) => doc.line(Math.min(doc.lines, first + i)));
    // Without the white space they share, so code deep inside something is not off the edge.
    const lead = Math.min(...lines.filter((l) => l.text.trim()).map((l) => /^\s*/.exec(l.text)?.[0].length ?? 0));
    code.style.tabSize = String(state.tabSize);
    for (const l of lines) {
      const row = add(code, "div", l.number === n ? "cm-lens-row on" : "cm-lens-row");
      this.parts.draw(state, Math.min(l.to, l.from + (Number.isFinite(lead) ? lead : 0)), Math.min(l.to, l.from + 200), row);
      if (!row.textContent) row.textContent = " ";
    }
    const here = this.spots.filter((s) => s.kind !== "same" && s.line <= n && s.to >= n), seen = new Set<string>();
    if (here.length) {
      const foot = add(lens, "div", "cm-lens-foot");
      for (const s of FIRST.flatMap((k) => here.filter((x) => x.kind === k))) {
        const words = s.kind === "bookmark" && s.words ? `Bookmark: ${s.words}` : s.words ?? SPOT_WORDS[s.kind];
        if (seen.has(words) || seen.size >= 3) continue;
        seen.add(words);
        add(foot, "span", `cm-lens-is ${s.kind}`, words);
      }
    }
    lens.hidden = false;
    const box = this.root.getBoundingClientRect(), all = view.dom.getBoundingClientRect(), tall = lens.offsetHeight;
    lens.style.top = `${Math.max(4, Math.min(all.height - tall - 4, box.top - all.top + (n - 0.5) * this.h - tall / 2))}px`;
  }
}
