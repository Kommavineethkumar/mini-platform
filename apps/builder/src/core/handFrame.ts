// The half of Click to edit that runs in the previewed app (core/hand.ts). `bootHand` is serialised into the preview document beside the
// pointer (core/point.ts), which tells it which part was picked. It says what the part is made of, shows changes on the running page at
// once, and puts the page back as it was. It opens nothing up: the frame stays the same sandbox, it only reads and draws its own page.
// `readPart` checks what comes back, since it comes from a page Builder does not trust.
import { type At, isAt, type HandLook, MAX_HAND_WORDS } from "./hand";

export interface PartText { src: number | null; n: number; text: string }
export interface PartField {
  /** The kind of input ("text", "email", "checkbox", "select", …). */
  type: string;
  hint: string;
  value: string;
  required: boolean;
  checked: boolean;
  numeric: string;
  /** It is in a form that checks its fields before it sends them. */
  checks: boolean;
  label?: PartText;
  options: { src: number | null; text: string; at: boolean }[];
}
/** What a picked part is made of, as the page says. */
export interface Part {
  kind: string;
  name: string;
  path: string;
  at: At;
  /** How many parts the same look falls on. */
  count: number;
  texts: PartText[];
  /** It holds more pieces of text than are shown. */
  more: boolean;
  label: string;
  /** Its look now, as drawn. */
  now: Required<Pick<HandLook, "size" | "weight" | "pad" | "around" | "corners" | "align">> & { color: string; background: string };
  flex: boolean;
  inline: boolean;
  field?: PartField;
  /** The part it is in, by its plain name; "" at the top. */
  up: string;
  down: boolean;
  /** The parts of the page beside it that show, by their tags, and whether they stand side by side. */
  prev: number | null;
  next: number | null;
  row: boolean;
  /** Where it is in the frame. */
  box: { x: number; y: number; w: number; h: number };
  /** The app's own colours as drawn now, in the order Builder asked for them. */
  palette: string[];
  /** Picked with the keyboard, or pressed twice to type at once. */
  key: boolean;
  typing: boolean;
}

const COLOUR = /^(?:(?:rgba?|hsla?|color|oklab|oklch|lab|lch)\([\d\s.,%/a-z+-]{1,80}\)|transparent)$/i;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);
const colour = (v: unknown) => (typeof v === "string" && COLOUR.test(v) ? v : "transparent");
const src = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const text = (v: unknown): PartText | undefined => {
  const o = v as { src?: unknown; n?: unknown; text?: unknown } | null;
  const words = str(o?.text, MAX_HAND_WORDS);
  return typeof o === "object" && words ? { src: src(o?.src), n: num(o?.n, 0, 50), text: words } : undefined;
};
const KINDS = /^[a-z][a-z ]{0,19}$/;

/** Reads the `part` of a `pointed` message; anything malformed is dropped or put in its range. */
export function readPart(v: unknown): Part | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>, at = { src: src((o.at as At | null)?.src), rel: (o.at as At | null)?.rel };
  if (!isAt(at) || typeof o.kind !== "string" || !KINDS.test(o.kind) || typeof o.path !== "string" || !o.path || o.path.length > 600) return null;
  const now = (o.now ?? {}) as Record<string, unknown>, box = (o.box ?? {}) as Record<string, unknown>, f = o.field as Record<string, unknown> | undefined;
  const label = f ? text(f.label) : undefined;
  return {
    kind: o.kind, name: str(o.name, 40), path: o.path, at, count: Math.round(num(o.count, 1, 10_000)),
    texts: (Array.isArray(o.texts) ? o.texts.slice(0, 4) : []).map(text).filter((t): t is PartText => t !== undefined), more: o.more === true, label: str(o.label, MAX_HAND_WORDS),
    now: {
      color: colour(now.color), background: colour(now.background), size: Math.round(num(now.size, 1, 300)), weight: Math.round(num(now.weight, 100, 900)), pad: Math.round(num(now.pad, 0, 400)),
      around: Math.round(num(now.around, 0, 400)), corners: Math.round(num(now.corners, 0, 999)), align: now.align === "center" || now.align === "end" ? now.align : "start",
    },
    flex: o.flex === true, inline: o.inline === true, up: str(o.up, 60), down: o.down === true, prev: src(o.prev), next: src(o.next), row: o.row === true,
    ...(f && typeof f === "object" ? { field: {
      type: str(f.type, 20), hint: str(f.hint, MAX_HAND_WORDS), value: str(f.value, MAX_HAND_WORDS), required: f.required === true, checked: f.checked === true, numeric: str(f.numeric, 20), checks: f.checks === true,
      ...(label ? { label } : {}),
      options: (Array.isArray(f.options) ? f.options.slice(0, 30) : []).map((x) => ({ src: src((x as { src?: unknown } | null)?.src), text: str((x as { text?: unknown } | null)?.text, 80), at: (x as { at?: unknown } | null)?.at === true })).filter((x) => x.text),
    } } : {}),
    box: { x: num(box.x, -5000, 20_000), y: num(box.y, -5000, 20_000), w: num(box.w, 0, 20_000), h: num(box.h, 0, 20_000) },
    palette: (Array.isArray(o.palette) ? o.palette.slice(0, 14) : []).map(colour), key: o.key === true, typing: o.typing === true,
  };
}

/** What the pointer asks of this half. */
export interface HandHere {
  part: (el: Element, name: (el: Element) => { kind: string; text: string }, how: { key: boolean; typing: boolean }, can: (el: Element) => boolean) => Record<string, unknown> | undefined;
  step: (el: Element, way: string, can: (el: Element) => boolean) => Element | null;
  /** The element of a tag of the page. */
  at: (src: number) => Element | undefined;
}

/** Serialised into the preview document. It must not close over anything. */
export function bootHand(win: Window, cfg: { channel: string; attr: string; block: string; mark: string; palette: string[] }): HandHere {
  const doc = win.document;
  // Which element is which tag of the page: noted as the page is read, before its script runs, and taken off the element again.
  // What the script draws later has no tag of its own.
  const tags = new WeakMap<Element, number>(), els = new Map<number, Element>();
  const note = (el: Element) => {
    const at = el.getAttribute(cfg.attr);
    if (at === null) return;
    el.removeAttribute(cfg.attr);
    if (/^\d+$/.test(at)) { tags.set(el, Number(at)); els.set(Number(at), el); }
  };
  const sweep = () => { for (const el of Array.from(doc.querySelectorAll(`[${cfg.attr}]`))) note(el); };
  const Obs = (win as unknown as { MutationObserver: typeof MutationObserver }).MutationObserver;
  const reading = new Obs(sweep);
  reading.observe(doc, { childList: true, subtree: true });
  const read = () => { sweep(); reading.disconnect(); };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", read, true); else read();

  const squash = (s: string | null) => (s || "").replace(/\s+/g, " ").trim();
  const ours = (el: Element) => el.closest("[data-mini-point],[data-mini-words]") !== null;
  const pieces = (el: Element) => Array.from(el.childNodes).filter((n) => n.nodeType === 3 && squash(n.nodeValue));

  /** Where the part is: its own tag, or the nearest tag it is drawn in and the steps from there to parts of its kind. */
  const placeOf = (el: Element): { src: number | null; rel: string } => {
    const steps: string[] = [];
    let node: Element | null = el;
    for (; node && node !== doc.body; node = node.parentElement) {
      const own = tags.get(node);
      if (own !== undefined) return { src: own, rel: steps.join("") };
      const tag = node.tagName.toLowerCase();
      if (!/^[a-z][a-z0-9-]*$/.test(tag)) return { src: null, rel: "" };
      const classes = Array.from(node.classList).filter((c) => /^[A-Za-z_][\w-]{0,40}$/.test(c) && !/^(is-|has-)|^(active|selected|open|done|on|off|hidden|current|late|overdue|checked)$/.test(c)).slice(0, 2);
      const sig = tag + classes.map((c) => `.${c}`).join("");
      const same = node.parentElement ? Array.from(node.parentElement.children).filter((c) => c.matches(sig)) : [];
      // Rows repeat; cells and plain words beside each other are told apart by their place in the row.
      const repeats = classes.length > 0 || ["li", "tr", "article", "button", "option", "section", "div"].includes(tag);
      const kin = node.parentElement ? Array.from(node.parentElement.children).filter((c) => c.tagName === node?.tagName) : [];
      steps.unshift(` > ${sig}${same.length > 1 && !repeats ? `:nth-of-type(${kin.indexOf(node) + 1})` : ""}`);
    }
    return { src: null, rel: steps.join("") };
  };
  const alike = (el: Element, at: { src: number | null; rel: string }) => {
    if (!at.rel) return 1;
    const from = at.src === null ? doc.body : els.get(at.src);
    try { return Math.max(1, from ? from.querySelectorAll(`:scope${at.rel}`).length : 1); } catch { return el ? 1 : 1; }
  };
  const drawn = (value: string) => {
    const d = doc.createElement("i");
    d.setAttribute("data-mini-point", "");
    d.style.cssText = `position:absolute;visibility:hidden;color:transparent;color:${value}`; // style-ok: asks the page what its own colour looks like
    doc.body.append(d);
    const c = win.getComputedStyle(d).color;
    d.remove();
    return c;
  };
  const px = (v: string) => Number.parseFloat(v) || 0;
  // A size is given in the app's own px, whatever text size Mini is set to (app/textRoom.ts).
  const textScale = () => Number.parseFloat(doc.documentElement.style.getPropertyValue("--text-scale")) || 1;

  const step: HandHere["step"] = (el, way, can) => {
    if (way === "up") { for (let p = el.parentElement; p && p !== doc.body; p = p.parentElement) if (can(p)) return p; return null; }
    const seen = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !ours(e); };
    if (way === "down") return Array.from(el.querySelectorAll("*")).find((c) => can(c) && seen(c)) ?? null;
    const up = step(el, "up", can) ?? doc.body;
    // The parts right inside the one it is in: none that is inside another of them.
    const all = Array.from(up.querySelectorAll("*")).filter((c) => can(c) && seen(c)), near = all.filter((c) => (step(c, "up", can) ?? doc.body) === up);
    const i = near.indexOf(el);
    return i < 0 ? null : near[i + (way === "next" ? 1 : -1)] ?? null;
  };

  const part: HandHere["part"] = (el, name, how, can) => {
    if (ours(el)) return undefined;
    const at = placeOf(el), said = name(el), cs = win.getComputedStyle(el), r = el.getBoundingClientRect();
    const texts: { src: number | null; n: number; text: string }[] = [];
    let more = false;
    const walk = (n: Element) => {
      if (/^(SCRIPT|STYLE|SELECT|TEXTAREA|SVG|OPTION)$/i.test(n.tagName) || ours(n)) return;
      const own = pieces(n);
      own.forEach((t, i) => { if (texts.length < 4) texts.push({ src: tags.get(n) ?? null, n: i, text: squash(t.nodeValue).slice(0, 300) }); else more = true; });
      for (const c of Array.from(n.children)) walk(c);
    };
    walk(el);
    const up = step(el, "up", can);
    const upName = up ? name(up) : null;
    const tag = el.tagName.toLowerCase();
    let field: Record<string, unknown> | undefined;
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const i = el as HTMLInputElement;
      const l = i.labels?.[0] ?? null;
      const inLabel = l ? [l, ...Array.from(l.querySelectorAll("*"))].filter((x) => !el.contains(x)).map((x) => ({ x, t: pieces(x)[0] })).find((x) => x.t) : undefined;
      field = {
        type: tag === "input" ? i.type : tag, hint: i.placeholder || "", value: tag === "select" ? "" : i.type === "checkbox" || i.type === "radio" || i.type === "password" || i.type === "file" ? "" : i.defaultValue, required: i.required === true, checked: i.defaultChecked === true,
        numeric: i.getAttribute("inputmode") || "", checks: Boolean(i.form && !i.form.noValidate),
        ...(inLabel ? { label: { src: tags.get(inLabel.x) ?? null, n: 0, text: squash(inLabel.t?.nodeValue ?? "") } } : {}),
        options: tag === "select" ? Array.from((el as HTMLSelectElement).options).slice(0, 30).map((o) => ({ src: tags.get(o) ?? null, text: squash(o.textContent), at: o.defaultSelected })) : [],
      };
    }
    const align = cs.textAlign;
    // The ones beside it that show and are the page's own: what the script drew, and what is hidden now, is passed over.
    const line = el.parentElement ? Array.from(el.parentElement.children).filter((c) => c === el || (tags.has(c) && !ours(c) && c.getBoundingClientRect().height > 0)) : [];
    const mine = line.indexOf(el), before = line[mine - 1], after = line[mine + 1], near = (after ?? before)?.getBoundingClientRect();
    const row = near !== undefined && (after ? near.left >= r.right - 1 : near.right <= r.left + 1) && near.top < r.bottom && near.bottom > r.top;
    return {
      kind: said.kind, name: said.text, at, count: alike(el, at), texts, more, label: el.getAttribute("aria-label") || el.getAttribute("alt") || "",
      now: { color: cs.color, background: cs.backgroundColor, size: px(String(Number.parseFloat(cs.fontSize) / textScale())), weight: Number(cs.fontWeight) || 400, pad: px(cs.paddingLeft), around: px(cs.marginTop), corners: Math.min(999, px(cs.borderTopLeftRadius)), align: align === "center" ? "center" : align === "right" || align === "end" ? "end" : "start" },
      flex: /flex/.test(cs.display) && !/column/.test(cs.flexDirection), inline: cs.display === "inline", up: up && upName ? `${upName.kind}${upName.text && upName.kind !== "area" ? `: ${upName.text}` : ""}`.slice(0, 60) : "", down: step(el, "down", can) !== null,
      prev: before ? tags.get(before) ?? null : null, next: after ? tags.get(after) ?? null : null, row,
      ...(field ? { field } : {}), box: { x: r.left, y: r.top, w: r.width, h: r.height }, palette: cfg.palette.map((p) => drawn(`var(${p})`)), key: how.key, typing: how.typing,
    };
  };

  // Changes on the page as it runs. Every message holds all of them, so what the last one did is taken back first.
  let undo: (() => void)[] = [];
  let sheet: HTMLStyleElement | null = null, kept = "";
  const SAFE: Record<string, true> = { placeholder: true, "aria-label": true, alt: true, title: true, value: true, required: true, checked: true, type: true, inputmode: true };
  const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, 200).filter((x) => typeof x === "object" && x !== null) : []);
  const put = (d: Record<string, unknown>) => {
    for (const back of undo.reverse()) back();
    undo = [];
    if (!sheet?.isConnected) {
      sheet = doc.querySelector<HTMLStyleElement>(`style[${cfg.block}]`);
      if (sheet) kept = sheet.textContent ?? "";
      else { sheet = doc.createElement("style"); sheet.setAttribute(cfg.block, ""); (doc.head ?? doc.documentElement).append(sheet); kept = ""; }
    }
    if (typeof d.css !== "string") { sheet.textContent = kept; return; }
    if (d.css.length <= 60_000 && !/[<@]/.test(d.css)) sheet.textContent = d.css.replace(/(font-size:\s*)([\d.]+px)/g, "$1calc($2*var(--text-scale,1))");
    for (const m of list(d.marks)) {
      const el = els.get(m.src as number);
      if (!el || typeof m.mark !== "string" || !/^[A-Za-z][\w-]*$/.test(m.mark) || el.hasAttribute(cfg.mark)) continue;
      el.setAttribute(cfg.mark, m.mark);
      undo.push(() => el.removeAttribute(cfg.mark));
    }
    const write = (t: Node, after: string) => {
      const was = t.nodeValue ?? "", now = `${/^\s*/.exec(was)?.[0] ?? ""}${after}${/\s*$/.exec(was)?.[0] ?? ""}`;
      t.nodeValue = now;
      undo.push(() => { if (t.nodeValue === now) t.nodeValue = was; });
    };
    // Found first and written after, so a piece keeps its place when one before it is written.
    const found = list(d.words).map((w) => { const el = els.get(w.src as number); return { t: el ? pieces(el)[w.n as number] : undefined, after: w.after }; });
    for (const f of found) if (f.t && typeof f.after === "string") write(f.t, f.after.slice(0, 300));
    for (const c of list(d.code)) {
      if (typeof c.before !== "string" || typeof c.after !== "string" || !c.before) continue;
      const w = doc.createTreeWalker(doc.body, 4), hits: Node[] = [];
      for (let t = w.nextNode(); t; t = w.nextNode()) if (squash(t.nodeValue) === c.before && !/^(SCRIPT|STYLE)$/.test(t.parentElement?.tagName ?? "") && !(t.parentElement && ours(t.parentElement))) hits.push(t);
      for (const t of hits) write(t, c.after.slice(0, 300));
    }
    for (const a of list(d.attrs)) {
      const el = els.get(a.src as number) as HTMLInputElement | undefined, name = a.name as string;
      if (!el || SAFE[name] !== true || (a.value !== null && typeof a.value !== "string")) continue;
      const was = el.getAttribute(name), held = el.value;
      if (a.value === null) el.removeAttribute(name); else el.setAttribute(name, a.value as string);
      if (name === "value" && el.tagName === "INPUT") el.value = typeof a.value === "string" ? a.value : "";
      undo.push(() => { if (was === null) el.removeAttribute(name); else el.setAttribute(name, was); if (name === "value" && el.tagName === "INPUT") el.value = held; });
    }
  };
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as Record<string, unknown> | null;
    if (e.source === win.parent && d && d.mini_preview_cmd === 1 && d.channel === cfg.channel && d.type === "hand") put(d);
  });
  return { part, step, at: (n) => els.get(n) };
}
