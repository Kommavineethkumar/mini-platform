// Watch it work (Labs, Builder setting `labsWatchWork`, off by default; design: docs/design/builder-watch-work.md). While Builder
// writes a change, the live app shows where each edit is about to land, the moment the edit is known: a soft field of dots in
// the app's own accent drifts inside a dotted outline around that part, Builder's cursor glides to it with its name tag, and a
// chip says what it is doing in plain words ("Changing the heading “Habits”"). Each part already written keeps a quiet field
// and a small chip. Any chip has Leave it: the person says "not there", and that one edit is left out when the change is put
// together, so the person, not the model, decides who wins. When the new version shows, each part rings once with "Changed …"
// (or "Kept … as it was") and the dots settle away.
//
// How it knows where an edit lands: the model's reply streams in as SEARCH/REPLACE blocks against the app's own file. As soon as
// a block's SEARCH half is complete, the text it will replace is known. Where that text sits in the file says what it touches:
// markup gives ids, classes and the words it shows; a style rule gives its selectors (`body`, `:root` or `*` alone mean the look
// of the whole app); a script gives the ids and selectors it looks up (with none, it changes how the app works, not a place).
// The frame then finds those in the page as it is now.
//
// Nothing here widens what the app may do: the script runs inside the same sandboxed preview frame (opaque origin, no network),
// draws an overlay that takes no clicks except on its own chips, and never presses anything in the app. Leave it only drops an
// edit; it cannot add one. Pure helpers below; `bootWatch` is serialised into the preview document by `buildAppDoc`.

/** The Builder setting that turns the lab on. */
export const WATCH_SETTING = "labsWatchWork";

export function watchOn(settings: Record<string, unknown> | undefined | null): boolean {
  return settings?.[WATCH_SETTING] === true;
}

/** What an edit touches: a place in the page, the look of the whole app, how it works, or (a full rewrite) all of it. */
export type Scope = "part" | "look" | "how" | "all";

/** Where to look for an edit's place in the page. Each list is short and plain; the frame checks every selector before use. */
export interface Hints {
  scope: Scope;
  ids: string[];
  selectors: string[];
  texts: string[];
}

/** One edit as the reply streams: its SEARCH half is known (`writing`), or its REPLACE half has started too (`written`). */
export type BlockState = "writing" | "written";

export interface StreamBlock {
  search: string;
  state: BlockState;
}

/** Most places shown at once; a change that touches more is shown by its latest. */
export const MAX_CLAIMS = 8;
const MAX_EACH = 4;
const TEXT_MAX = 60;

const SEARCH_LINE = /^<{5,9} ?SEARCH$/;
const DIVIDER_LINE = /^={5,9}$/;
const REPLACE_LINE = /^>{5,9} ?REPLACE$/;

/**
 * The edits a reply holds so far, in order, while it is still arriving. A block counts once its SEARCH half is closed by the
 * divider line. `whole` is true when the reply is a full app (`@@APP`) rather than edits: then everything is being written again.
 */
export function blocksSoFar(text: string): { blocks: StreamBlock[]; whole: boolean } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: StreamBlock[] = [];
  let searching: string[] | null = null;
  let open: StreamBlock | null = null;
  let whole = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bare = line.trim();
    if (searching) {
      if (DIVIDER_LINE.test(bare)) {
        open = { search: searching.join("\n"), state: "writing" };
        blocks.push(open);
        searching = null;
      } else searching.push(raw);
      continue;
    }
    if (open) {
      if (REPLACE_LINE.test(bare)) { open.state = "written"; open = null; }
      continue;
    }
    if (SEARCH_LINE.test(bare)) { searching = []; continue; }
    if (!blocks.length && /^@@APP\b/.test(bare)) whole = true;
  }
  return { blocks, whole: whole && blocks.length === 0 };
}

const BROAD = new Set([":root", "html", "body", "*"]);
const uniq = (xs: readonly string[]) => [...new Set(xs.filter(Boolean))];
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** True when `at` sits inside a `<tag>…</tag>` element of `source`. */
function inside(source: string, at: number, tag: string): boolean {
  const lower = source.slice(0, at).toLowerCase();
  return lower.lastIndexOf(`<${tag}`) > lower.lastIndexOf(`</${tag}`);
}

/** A selector as it is written in a rule, without pseudo-classes or pseudo-elements, so it finds the element itself. */
function plainSelector(sel: string): string {
  return sel.replace(/::?[a-zA-Z-]+(\([^)]*\))?/g, "").replace(/\s+/g, " ").trim();
}

/** The selectors of the style rules a piece of CSS holds; when it holds none, the rule it sits inside. */
function selectorsOf(css: string, source: string, at: number): string[] {
  const found: string[] = [];
  const rule = /([^{}@;]+)\{/g;
  for (let m = rule.exec(css); m; m = rule.exec(css)) found.push(...m[1].split(","));
  if (!found.length && at >= 0) {
    const before = source.slice(0, at);
    const open = before.lastIndexOf("{");
    const close = before.lastIndexOf("}");
    if (open > close) {
      const start = Math.max(before.lastIndexOf("}", open), before.lastIndexOf(">", open), before.lastIndexOf(";", open)) + 1;
      found.push(...before.slice(start, open).split(","));
    }
  }
  return uniq(found.map((s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim()).filter((s) => s && !s.startsWith("@") && !/^(from|to|\d+%)$/.test(s)));
}

/** Words a piece of markup shows: text between tags, and text before the first or after the last tag. */
function textsOf(markup: string): string[] {
  const out: string[] = [];
  const push = (t: string) => {
    const s = t.replace(/\s+/g, " ").trim();
    if (s.length >= 3 && !/[{};=<>]|\$\{/.test(s) && /[A-Za-z0-9\u00C0-\uFFFF]/.test(s)) out.push(clip(s, TEXT_MAX));
  };
  const between = />([^<>]+)</g;
  for (let m = between.exec(markup); m; m = between.exec(markup)) push(m[1]);
  const first = markup.indexOf("<");
  const last = markup.lastIndexOf(">");
  if (first > 0) push(markup.slice(0, first));
  else if (first < 0) push(markup);
  if (last >= 0 && last < markup.length - 1) push(markup.slice(last + 1));
  return out;
}

/** Where an edit lands, from the text it replaces and the app's file as it stands. */
export function hintsOf(search: string, source: string): Hints {
  const none = (scope: Scope): Hints => ({ scope, ids: [], selectors: [], texts: [] });
  // Edits are applied with some give in their whitespace (app/edits.ts), so the trimmed text is looked for too.
  const at = !search.trim() ? -1 : source.includes(search) ? source.indexOf(search) : source.indexOf(search.trim());
  const inStyle = at >= 0 ? inside(source, at, "style") : /^\s*[^<]*\{[^}]*:[^}]*\}?\s*$/.test(search) && !/<[a-z]/i.test(search);
  const inScript = at >= 0 && !inStyle && inside(source, at, "script");
  if (inStyle) {
    const sels = selectorsOf(search, source, at);
    const plain = uniq(sels.map(plainSelector));
    if (!plain.length) return none("look");
    if (plain.every((s) => BROAD.has(s.toLowerCase()))) return none("look");
    return { ...none("part"), selectors: plain.filter((s) => !BROAD.has(s.toLowerCase())).slice(0, MAX_EACH) };
  }
  if (inScript) {
    const ids: string[] = [];
    const selectors: string[] = [];
    const byId = /getElementById\(\s*["'`]([A-Za-z][\w-]*)["'`]\s*\)/g;
    for (let m = byId.exec(search); m; m = byId.exec(search)) ids.push(m[1]);
    const query = /querySelector(?:All)?\(\s*["'`]([^"'`$]{1,80})["'`]\s*\)/g;
    for (let m = query.exec(search); m; m = query.exec(search)) selectors.push(plainSelector(m[1]));
    if (!ids.length && !selectors.length) return none("how");
    return { ...none("part"), ids: uniq(ids).slice(0, MAX_EACH), selectors: uniq(selectors).filter((s) => !BROAD.has(s)).slice(0, MAX_EACH) };
  }
  const ids: string[] = [];
  const idAttr = /\bid\s*=\s*["']([A-Za-z][\w-]*)["']/g;
  for (let m = idAttr.exec(search); m; m = idAttr.exec(search)) ids.push(m[1]);
  const classes: string[] = [];
  const classAttr = /\bclass\s*=\s*["']([^"']+)["']/g;
  for (let m = classAttr.exec(search); m; m = classAttr.exec(search)) {
    for (const c of m[1].split(/\s+/)) if (/^[A-Za-z_][\w-]*$/.test(c)) classes.push(`.${c}`);
  }
  const texts = textsOf(search);
  if (!ids.length && !classes.length && !texts.length) return none("how");
  return { scope: "part", ids: uniq(ids).slice(0, MAX_EACH), selectors: uniq(classes).slice(0, MAX_EACH), texts: uniq(texts).slice(0, MAX_EACH) };
}

/** One place the change is working on, as the stage and the frame see it. `id` is `round.index` within the turn. */
export interface Claim {
  id: string;
  hints: Hints;
  state: BlockState;
  /** The person said Leave it: this edit is left out of the change. */
  left: boolean;
}

/** A claim and the text its edit replaces, which only Builder keeps (the frame is never told it). */
export interface Tracked extends Claim {
  search: string;
}

/**
 * The claims after more of a reply arrived. Claims of earlier rounds (a repair reply after the first) stay; this round's are
 * worked out again from the whole reply so far, keeping what the person said about each. The latest MAX_CLAIMS are kept.
 */
export function claimsAfter(prev: readonly Tracked[], round: number, text: string, source: string): Tracked[] {
  const { blocks, whole } = blocksSoFar(text);
  const mark = `${round}.`;
  const kept = prev.filter((c) => !c.id.startsWith(mark));
  const said = new Map(prev.filter((c) => c.id.startsWith(mark)).map((c) => [c.id, c.left]));
  const mine: Tracked[] = whole && source
    ? [{ id: `${round}.all`, search: "", hints: { scope: "all", ids: [], selectors: [], texts: [] }, state: "writing", left: false }]
    : blocks.map((b, i) => {
      const id = `${round}.${i}`;
      return { id, search: b.search, hints: hintsOf(b.search, source), state: b.state, left: said.get(id) ?? false };
    });
  return [...kept, ...mine].slice(-MAX_CLAIMS);
}

/** Leave it pressed again on the same chip puts the edit back. A full rewrite cannot be left out. */
export function toggleLeft(claims: readonly Tracked[], id: string): Tracked[] {
  return claims.map((c) => (c.id === id && c.hints.scope !== "all" ? { ...c, left: !c.left } : c));
}

/** The texts whose edits the person left out, for the engine's `leave`. */
export function leftSearches(claims: readonly Tracked[]): Set<string> {
  return new Set(claims.filter((c) => c.left && c.search).map((c) => c.search));
}

/** What the frame is told: the claims without the text they replace. */
export function forFrame(claims: readonly Tracked[]): Claim[] {
  return claims.map(({ id, hints, state, left }) => ({ id, hints, state, left }));
}

/** Reads a `watch-leave` message from the frame; only an id the stage knows is kept. */
export function readLeave(data: Record<string, unknown>, known: readonly { id: string }[]): string | null {
  const id = data.id;
  return typeof id === "string" && known.some((c) => c.id === id) ? id : null;
}

/** Where a turn stands, for the frame: writing, kept (the new version is showing), or stopped with nothing kept. */
export type WatchPhase = "running" | "done" | "stopped";

/**
 * Serialised into an html app's preview (`buildAppDoc` with `watch`). On `watch` it draws each claim over the part of the page
 * it touches; on a chip's Leave it it posts `watch-leave` with the claim's id. It must not close over anything: it runs from its
 * source text inside the frame.
 */
export function bootWatch(win: Window, cfg: { channel: string }) {
  const doc = win.document;
  const post = (m: Record<string, unknown>) => {
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ }
  };
  type FHints = { scope: string; ids: string[]; selectors: string[]; texts: string[] };
  type FClaim = { id: string; hints: FHints; state: string; left: boolean };
  type Drawn = { claim: FClaim; els: Element[]; fields: HTMLElement[]; chip: HTMLElement | null; name: string };
  const KIND: Record<string, string> = {
    button: "button", a: "link", input: "text box", textarea: "text box", select: "choice", img: "picture", svg: "picture",
    canvas: "drawing", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading", p: "text",
    span: "text", label: "label", li: "row", tr: "row", ul: "list", ol: "list", table: "table", form: "form", nav: "menu",
    header: "header", footer: "footer", dialog: "dialog", section: "section", main: "main area", aside: "side panel",
  };
  const words = (el: Element): string => {
    const own = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("alt") || el.getAttribute("title") || el.textContent || "";
    const s = own.replace(/\s+/g, " ").trim();
    return s.length > 28 ? `${s.slice(0, 27).trimEnd()}…` : s;
  };
  const nameOf = (el: Element): string => {
    const kind = KIND[el.tagName.toLowerCase()] ?? "part";
    const w = words(el);
    return w ? `the ${kind} “${w}”` : `the ${kind}`;
  };
  const mine = (el: Element) => el.closest("[data-mini-watch],[data-mini-where],[data-mini-point],[data-mini-words],[data-mini-look],[data-mini-pointat]") !== null;
  const shown = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const usable = (el: Element | null): el is Element => !!el && el !== doc.body && el !== doc.documentElement && !mine(el) && shown(el);
  const display = (el: Element) => { try { return win.getComputedStyle(el).display; } catch { return "block"; } };
  const query = (sel: string): Element[] => { try { return Array.from(doc.querySelectorAll(sel)); } catch { return []; } };
  const resolve = (h: FHints): Element[] => {
    const found: Element[] = [];
    for (const id of h.ids) { const el = doc.getElementById(id); if (usable(el)) found.push(el); }
    for (const sel of h.selectors) {
      const all = query(sel).filter(usable);
      if (all.length > 3) {
        const up = all[0].parentElement;
        if (up && all.every((e) => e.parentElement === up) && usable(up)) { found.push(up); continue; }
      }
      found.push(...all.slice(0, 3));
    }
    if (h.texts.length && doc.body) {
      const walker = doc.createTreeWalker(doc.body, 4);
      const want = h.texts.map((t) => t.replace(/\s+/g, " "));
      const hit = new Set<string>();
      for (let n = walker.nextNode(); n && hit.size < want.length; n = walker.nextNode()) {
        const text = (n.textContent ?? "").replace(/\s+/g, " ");
        const t = want.find((w) => !hit.has(w) && text.includes(w));
        if (!t) continue;
        let el = n.parentElement;
        while (el?.parentElement && el.parentElement !== doc.body && display(el).startsWith("inline")) el = el.parentElement;
        if (usable(el)) { hit.add(t); found.push(el); }
      }
    }
    const out = found.filter((el, i) => found.indexOf(el) === i);
    return out.filter((el) => !out.some((o) => o !== el && o.contains(el))).slice(0, 3);
  };

  // The overlay. The app's page has the kit's tokens, so --accent is the app's accent; the chips follow its light or dark.
  const style = doc.createElement("style");
  style.setAttribute("data-mini-watch", "");
  style.textContent = [
    "[data-mini-watch]{--mw:var(--accent,#6b5cff);font:500 12px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-layer{position:fixed;inset:0;pointer-events:none;z-index:2147483646}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-field{position:fixed;border:1.5px dotted var(--mw);border-radius:8px;transition:left .3s,top .3s,width .3s,height .3s,opacity .6s,transform .6s}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-dots{position:absolute;inset:0;border-radius:inherit;background-image:radial-gradient(circle,var(--mw) 1.1px,transparent 1.7px);background-size:7px 7px;opacity:.42;", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    "-webkit-mask-image:radial-gradient(ellipse at center,transparent 38%,#000 100%);mask-image:radial-gradient(ellipse at center,transparent 38%,#000 100%);animation:mw-drift 2.6s linear infinite}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-field[data-state=written] .mw-dots{opacity:.2;animation-duration:7s}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-field[data-left]{--mw:#8b8f98;border-style:dashed}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-field[data-left] .mw-dots{background-image:repeating-linear-gradient(135deg,var(--mw) 0 1px,transparent 1px 6px);opacity:.3;animation:none}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-field[data-phase=done]{animation:mw-ring .9s ease-out,mw-settle .8s ease-in 2.2s forwards}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-field[data-phase=stopped]{animation:mw-settle .5s ease-in forwards}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-corner{position:absolute;width:5px;height:5px;border:1.5px solid var(--mw);background:#fff;border-radius:1px}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ":root[data-theme=dark] .mw-corner{background:#1d1e22}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-tag{position:fixed;left:0;top:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px;pointer-events:auto;transition:transform .45s cubic-bezier(.2,.8,.2,1),opacity .4s}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-who{display:inline-flex;align-items:center;gap:6px;background:var(--mw);color:#fff;padding:4px 10px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,.18)}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-arrow{position:absolute;left:-13px;top:-13px;width:16px;height:16px;overflow:visible}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-chip{display:inline-flex;align-items:center;gap:6px;background:#fff;color:#1b1c20;border:1px solid rgba(127,127,127,.28);padding:3px 4px 3px 9px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,.12);pointer-events:auto;max-width:min(320px,80vw)}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ":root[data-theme=dark] .mw-chip{background:#222329;color:#eceef2}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-chip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-small{position:fixed;font-size:11px;padding:2px 3px 2px 7px}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-spin{flex:none;width:10px;height:10px;border-radius:50%;border:1.6px dotted currentColor;animation:mw-turn 1.1s linear infinite}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-ok{flex:none;width:10px;height:10px;border-radius:50%;background:var(--mw)}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-leave{font:inherit;border:0;background:transparent;color:var(--mw);padding:2px 7px;border-radius:999px;cursor:pointer}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    ".mw-leave:hover{background:rgba(127,127,127,.14)}.mw-leave:focus-visible{outline:2px solid var(--mw);outline-offset:1px}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    "@keyframes mw-drift{to{background-position:7px 7px}}@keyframes mw-turn{to{transform:rotate(1turn)}}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    "@keyframes mw-ring{0%{box-shadow:0 0 0 0 var(--mw)}100%{box-shadow:0 0 0 10px transparent}}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    "@keyframes mw-settle{to{opacity:0;transform:scale(1.03)}}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    "@media (prefers-reduced-motion:reduce){.mw-dots,.mw-spin{animation:none}.mw-field,.mw-tag{transition:none}.mw-field[data-phase=done]{animation:mw-settle .01s linear 2.6s forwards}}", // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
  ].join("\n");
  const layer = doc.createElement("div");
  layer.setAttribute("data-mini-watch", "");
  layer.className = "mw-layer";
  let attached = false;
  const attach = () => {
    if (attached || !doc.body) return;
    attached = true;
    (doc.head ?? doc.body).append(style);
    doc.body.append(layer);
  };

  const drawn = new Map<string, Drawn>();
  let phase = "running";
  let current: string | null = null;
  let tag: HTMLElement | null = null;
  let tagLine: HTMLElement | null = null;
  let frame = 0;
  let clearAt = 0;

  const el = (tagName: string, cls: string, text?: string) => {
    const e = doc.createElement(tagName);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const say = (d: Drawn): string => {
    const s = d.claim.hints.scope;
    const what = s === "look" ? "the look of the whole app" : s === "how" ? "how it works" : d.name;
    if (s === "all") return phase === "done" ? "Wrote the app again" : "Writing the app again";
    if (phase === "stopped") return "Stopped. Nothing changed";
    if (d.claim.left) return phase === "done" ? `Kept ${what} as it was` : `Keeping ${what} as it is`;
    if (phase === "done") return `Changed ${what}`;
    return d.claim.id === current ? `Changing ${what}` : cap(what);
  };
  const chipFor = (d: Drawn, small: boolean): HTMLElement => {
    const chip = el("div", small ? "mw-chip mw-small" : "mw-chip");
    chip.setAttribute("role", "status");
    const busy = phase === "running" && d.claim.id === current && !d.claim.left;
    chip.append(el("i", busy ? "mw-spin" : "mw-ok"), el("span", "", say(d)));
    if (phase === "running" && d.claim.hints.scope !== "all") {
      const b = el("button", "mw-leave", d.claim.left ? "Undo" : "Leave it") as HTMLButtonElement;
      b.type = "button";
      b.setAttribute("aria-label", d.claim.left ? `Let Builder change ${d.name} after all` : `Leave ${d.name} as it is`);
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); post({ type: "watch-leave", id: d.claim.id }); });
      chip.append(b);
    }
    return chip;
  };
  const corners = (f: HTMLElement) => {
    for (const [x, y] of [["-4px", "-4px"], ["calc(100% - 2px)", "-4px"], ["-4px", "calc(100% - 2px)"], ["calc(100% - 2px)", "calc(100% - 2px)"]]) {
      const c = el("i", "mw-corner");
      c.style.left = x; c.style.top = y;
      f.append(c);
    }
  };
  const makeTag = () => {
    if (tag) return;
    tag = el("div", "mw-tag");
    const who = el("div", "mw-who");
    const ns = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(ns, "svg");
    svg.setAttribute("class", "mw-arrow");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS(ns, "path");
    path.setAttribute("d", "M2 1.5 14 7.2 8.6 8.6 6.8 14.2Z");
    path.setAttribute("fill", "var(--mw)");
    path.setAttribute("stroke", "#fff"); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    who.append(el("span", "", "Builder"));
    tag.append(svg, who);
    tagLine = el("div", "");
    tag.append(tagLine);
    layer.append(tag);
  };
  const dropTag = () => { tag?.remove(); tag = null; tagLine = null; };

  const place = () => {
    frame = 0;
    const vw = win.innerWidth || doc.documentElement.clientWidth || 800;
    const vh = win.innerHeight || doc.documentElement.clientHeight || 600;
    for (const d of drawn.values()) {
      const whole = d.claim.hints.scope !== "part";
      d.els.forEach((e, i) => {
        const f = d.fields[i];
        if (!f) return;
        const r = e.getBoundingClientRect();
        f.style.left = `${r.left - 6}px`; f.style.top = `${r.top - 6}px`;
        f.style.width = `${r.width + 12}px`; f.style.height = `${r.height + 12}px`;
      });
      if (whole && d.fields[0]) {
        const f = d.fields[0];
        f.style.left = "6px"; f.style.top = "6px"; f.style.width = `${vw - 12}px`; f.style.height = `${vh - 12}px`;
      }
      const lead = d.fields[0];
      if (d.chip?.classList.contains("mw-small")) {
        const top = lead ? lead.getBoundingClientRect().top : 12;
        const left = lead ? lead.getBoundingClientRect().left : vw - 220;
        d.chip.style.left = `${Math.max(6, Math.min(left + 8, vw - 230))}px`;
        d.chip.style.top = `${Math.max(6, top - 12)}px`;
      }
    }
    const cur = current ? drawn.get(current) : undefined;
    if (tag && cur) {
      const r = cur.fields[0]?.getBoundingClientRect();
      const w = tag.offsetWidth || 180;
      const h = tag.offsetHeight || 56;
      let x = r && cur.claim.hints.scope === "part" ? r.left + r.width * 0.55 : vw - w - 18;
      let y = r && cur.claim.hints.scope === "part" ? r.bottom + 12 : 20;
      if (y + h > vh - 6 && r) y = Math.max(6, r.top - h - 12);
      x = Math.max(16, Math.min(x, vw - w - 6));
      tag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    }
    if (drawn.size && (phase === "running" || Date.now() < clearAt)) frame = win.requestAnimationFrame(place);
    else if (phase !== "running" && Date.now() >= clearAt) clear();
  };
  const schedule = () => { if (!frame && typeof win.requestAnimationFrame === "function") frame = win.requestAnimationFrame(place); else if (!frame) place(); };
  const clear = () => {
    for (const d of drawn.values()) { for (const f of d.fields) f.remove(); d.chip?.remove(); }
    drawn.clear();
    dropTag();
    current = null;
  };

  const draw = (claims: FClaim[]) => {
    attach();
    const ids = new Set(claims.map((c) => c.id));
    for (const [id, d] of drawn) if (!ids.has(id)) { for (const f of d.fields) f.remove(); d.chip?.remove(); drawn.delete(id); }
    const live = claims.filter((c) => c.state === "writing" && !c.left);
    current = phase === "running" ? (live[live.length - 1]?.id ?? claims[claims.length - 1]?.id ?? null) : null;
    for (const c of claims) {
      let d = drawn.get(c.id);
      const sameHints = d && JSON.stringify(d.claim.hints) === JSON.stringify(c.hints);
      if (!d || !sameHints || phase !== "running") {
        if (d) { for (const f of d.fields) f.remove(); d.chip?.remove(); }
        const els = c.hints.scope === "part" ? resolve(c.hints) : [];
        if (c.hints.scope === "part" && !els.length) { drawn.delete(c.id); continue; }
        d = { claim: c, els, fields: [], chip: null, name: els[0] ? nameOf(els[0]) : "it" };
        const count = c.hints.scope === "part" ? els.length : c.hints.scope === "how" ? 0 : 1;
        for (let i = 0; i < count; i++) {
          const f = el("div", "mw-field");
          f.setAttribute("aria-hidden", "true");
          f.append(el("i", "mw-dots"));
          corners(f);
          layer.append(f);
          d.fields.push(f);
        }
        drawn.set(c.id, d);
      }
      d.claim = c;
      for (const f of d.fields) {
        f.dataset.state = c.state;
        if (c.left) f.dataset.left = ""; else delete f.dataset.left;
        if (phase === "running") delete f.dataset.phase; else f.dataset.phase = phase;
      }
      d.chip?.remove();
      d.chip = null;
      if (c.id !== current) { d.chip = chipFor(d, true); layer.append(d.chip); }
    }
    const cur = current ? drawn.get(current) : undefined;
    if (cur && phase === "running") {
      makeTag();
      if (tagLine) { tagLine.replaceChildren(chipFor(cur, false)); }
    } else dropTag();
    schedule();
  };

  const still = () => win.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  win.addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== win.parent || !m || m.mini_preview_cmd !== 1 || m.channel !== cfg.channel || m.type !== "watch") return;
    const next = m.phase === "done" || m.phase === "stopped" ? m.phase : m.phase === "running" ? "running" : "off";
    const list: FClaim[] = Array.isArray(m.claims) ? m.claims.slice(-8).filter((c: FClaim) =>
      c && typeof c.id === "string" && c.hints && typeof c.hints.scope === "string" && Array.isArray(c.hints.ids) && Array.isArray(c.hints.selectors) && Array.isArray(c.hints.texts)) : [];
    if (next === "off" || !list.length) { phase = "running"; clear(); return; }
    phase = next;
    if (phase !== "running") clearAt = Date.now() + (phase === "done" ? (still() ? 2800 : 3200) : 700);
    draw(list);
  });
}
