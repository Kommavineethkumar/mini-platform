// Make a how-to guide (Labs, `labsGuide`): the ear in the page. Pure: the scripts run in the page (live.ts), their answers are untrusted
// and are only ever read as text and numbers (`readPoll`, `readCovers`).
//
// The host has no channel from a page to an app, only `eval` (lasso.ts says the same). So a small listener is put in the page, keeps
// what was pressed in a queue, and is asked for it. It holds a press until it is told that the press arrived; the queue is also in the
// site's own sessionStorage, so a press that leaves the page is still there on the site's next page. Both are taken away when the
// guide stops.
//
// What is typed is never read. The queue says which field it was, by its label. Of a choice in a list it says the page's own words for it.
import type { Rect } from "../markup/model";

export type PressKind = "press" | "maybe" | "type" | "pick" | "check" | "enter" | "frame";
export type FieldKind = "" | "text" | "long" | "email" | "tel" | "search" | "name" | "password" | "code" | "card" | "date" | "file" | "range";
/** One thing the person did on the page, as the page tells it. */
export interface Press {
  id: string; kind: PressKind; t: number;
  /** What the thing is called, and what kind of thing it is. */
  name: string; role: string; field: FieldKind;
  /** The one of several with the same name: the heading beside it, or the question a choice answers. */
  near: string;
  /** What was picked in a list. */
  picked: string;
  /** Page pixels; `fixed`: it stays put while the page scrolls. */
  rect: Rect; fixed: boolean;
  sx: number; sy: number; vw: number; vh: number;
  /** How often the page had changed when it was pressed. */
  n: number;
  /** Where a link goes, when that is another site; and whether it opens another tab. */
  host: string; newTab: boolean;
  /** Ticked, opened or switched on: after the press for a tick, before it for the rest. */
  on: boolean | null;
  /** `name` is words that can be seen on the page. */
  seen: boolean;
  doc: string; url: string;
}
export interface Poll {
  doc: string; url: string; title: string;
  /** The page's own heading. */
  head: string;
  /** The page's clock now, and when the page was asked for. */
  now: number; born: number;
  n: number; quiet: number; ready: boolean; hot: boolean;
  sx: number; sy: number; vw: number; vh: number;
  presses: Press[];
  /** The link or button under the pointer: what was most likely pressed when the next page is another site's and the press never arrived. */
  over: Press | null;
}

export const MAX_QUEUE = 60;
const HOOK = "__miniGuide";
const safeId = (s: string) => s.replace(/[^\w:.-]/g, "").slice(0, 80);

/** Shared by both scripts: up through shadow roots, and whether a field holds a password, a card or a code (never what is in it). */
const COMMON = String.raw`
  const up = (e) => e.parentElement || (e.getRootNode && e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  const attr = (e, a) => String((e.getAttribute && e.getAttribute(a)) || "");
  const secret = (e) => {
    const t = String(e.type || "").toLowerCase(), auto = attr(e, "autocomplete").toLowerCase();
    if (t === "password" || /\b(current|new)-password\b/.test(auto)) return "password";
    if (/\bcc-/.test(auto)) return "card";
    if (/\bone-time-code\b/.test(auto)) return "code";
    if (e.tagName === "SELECT" || t === "checkbox" || t === "radio" || t === "hidden") return "";
    const says = [e.id, attr(e, "name"), attr(e, "aria-label"), attr(e, "placeholder"), e.labels && e.labels[0] ? e.labels[0].textContent : ""].join(" ").toLowerCase().slice(0, 400);
    if (/passw|passphrase|passcode|\bpwd\b/.test(says)) return "password";
    if (/card.{0,3}(no\b|num)|cardnumber|\bcvv2?\b|\bcvc2?\b|\bcsc\b|security code|\biban\b|account.{0,3}num/.test(says)) return "card";
    if (/\b(otp|totp|2fa|mfa)\b|one.?time|\bpin\b|pin.?code|(verification|sms|login|auth\w*).?code/.test(says)) return "code";
    return "";
  };`;

/**
 * Ask the listener, telling it what arrived. Null when there is none in this page (a new page): then `listenScript` puts it there.
 */
export const pollScript = (id: string, got: readonly string[]): string =>
  `(()=>{const g=window.${HOOK};return g&&g.id===${JSON.stringify(safeId(id))}?g.poll(${JSON.stringify(got.map(safeId))}):null})()`;
/** Take the listener and its queue away. */
export const quietScript = (id: string): string =>
  `(()=>{const g=window.${HOOK};if(g)g.off();try{sessionStorage.removeItem(${JSON.stringify(`mini-guide-${safeId(id)}`)})}catch{}return true})()`;

export function listenScript(id: string, got: readonly string[]): string {
  return String.raw`(() => {
  const ID = ${JSON.stringify(safeId(id))}, STORE = "mini-guide-" + ID, MAX = ${MAX_QUEUE};
  const had = window.${HOOK};
  if (had) { if (had.id === ID) return had.poll(${JSON.stringify(got.map(safeId))}); had.off(); }${COMMON}
  const DOC = Math.random().toString(36).slice(2, 10), done = new AbortController(), on = (o, t, f) => o.addEventListener(t, f, { capture: true, passive: true, signal: done.signal });
  const r1 = (v) => Math.round(v * 10) / 10;
  let q = [], seq = 0, n = 0, mut = 0, at = Date.now(), moved = 0;
  try { const was = JSON.parse(sessionStorage.getItem(STORE) || "[]"); if (Array.isArray(was)) q = was.slice(-MAX); } catch {}
  const keep = () => { try { if (q.length) sessionStorage.setItem(STORE, JSON.stringify(q)); else sessionStorage.removeItem(STORE); } catch {} };
  const bump = () => { n++; at = Date.now(); };

  // ---- what a thing is called
  const words = (el, max) => {
    let out = "", left = 400;
    const go = (x) => {
      if (left-- < 0 || out.length > max) return;
      if (x.nodeType === 3) { out += x.data; return; }
      if (x.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|SELECT|INPUT|IFRAME|svg)$/.test(x.tagName) || x.isContentEditable || attr(x, "aria-hidden") === "true") return;
      const st = getComputedStyle(x);
      if (st.display === "none" || st.visibility === "hidden") return;
      const apart = !/^(inline|contents)/.test(st.display) || x.tagName === "BR";
      if (apart) out += " ";
      for (const k of (x.shadowRoot || x).childNodes) go(k);
      if (apart) out += " ";
    };
    if (el) go(el);
    return out.replace(/\s+/g, " ").trim().slice(0, max);
  };
  const letters = (s) => /[\p{L}\p{N}]/u.test(s);
  const byId = (el, a) => attr(el, a).split(/\s+/).filter(Boolean).slice(0, 4).map((i) => { const x = el.getRootNode().getElementById ? el.getRootNode().getElementById(i) : null; return x ? words(x, 160) : ""; }).join(" ").trim();
  const HEAD = "h1,h2,h3,h4,h5,h6,[role=heading],th,legend,caption,strong,b";
  const nameOf = (el, field) => {
    if (field) {
      const own = byId(el, "aria-labelledby") || [...(el.labels || [])].map((l) => words(l, 160)).filter(Boolean).join(" ") || attr(el, "aria-label") || attr(el, "placeholder") || attr(el, "title");
      return [own.slice(0, 160), false];
    }
    if (el.tagName === "INPUT") return [String(el.type === "image" ? attr(el, "alt") : el.value || (el.type === "submit" ? "Submit" : el.type)).slice(0, 160), true];
    const text = words(el, 200);
    if (letters(text)) {
      // A whole card can be one link: its heading names it.
      const head = text.length > 60 && el.querySelector(HEAD), short = head ? words(head, 100) : "";
      return letters(short) ? [short, true] : [text, true];
    }
    const pic = el.querySelector && el.querySelector("img[alt],svg title,[aria-label]");
    return [(byId(el, "aria-labelledby") || attr(el, "aria-label") || attr(el, "title") || (pic ? attr(pic, "alt") || attr(pic, "aria-label") || pic.textContent : "") || text || "").slice(0, 160), false];
  };
  const seenRect = (r) => r.width > 0 && r.height > 0;
  /** Several things of the same name: the heading of the part that holds only this one. */
  const nearOf = (el, name) => {
    if (!name || !el.tagName) return "";
    const same = [...document.getElementsByTagName(el.tagName)].slice(0, 600).filter((x) => (x.textContent || x.value || "").replace(/\s+/g, " ").trim().slice(0, 160) === (el.textContent || el.value || "").replace(/\s+/g, " ").trim().slice(0, 160) && seenRect(x.getBoundingClientRect()));
    if (same.length < 2) return "";
    let box = el;
    for (let p = up(el); p && p !== document.body && !same.some((x) => x !== el && p.contains(x)); p = up(p)) box = p;
    if (box === el) return "";
    for (const h of box.querySelectorAll(HEAD)) { const t = words(h, 100); if (letters(t) && t !== name && !el.contains(h)) return t; }
    const all = words(box, 200);
    const first = (box.tagName === "TR" && box.cells[0] ? words(box.cells[0], 80) : all.split(name)[0].trim().slice(0, 60));
    return letters(first) && first !== name ? first : "";
  };
  const groupOf = (el) => { const g = el.closest("fieldset,[role=radiogroup],[role=group]"); if (!g) return ""; const l = g.tagName === "FIELDSET" ? g.querySelector("legend") : null; return l ? words(l, 100) : byId(g, "aria-labelledby") || attr(g, "aria-label"); };

  // ---- what was pressed
  const ROLE = /^(button|link|tab|menuitem|menuitemcheckbox|menuitemradio|option|checkbox|radio|switch|combobox|textbox|searchbox|slider|spinbutton|treeitem|gridcell)$/;
  const TYPED = /^(text|email|tel|url|number|search|password|)$/, DATED = /^(date|time|month|week|datetime-local)$/;
  const editable = (e) => { if (!e.isContentEditable) return null; let r = e; while (up(r) && up(r).isContentEditable) r = up(r); return r === document.body || r === document.documentElement ? null : r; };
  const fieldOf = (e) => {
    if (e.isContentEditable && e.value === undefined) return "long";
    if (e.tagName !== "INPUT" && e.tagName !== "TEXTAREA" && e.tagName !== "SELECT") return "";
    const s = secret(e), t = String(e.type || "").toLowerCase(), auto = attr(e, "autocomplete").toLowerCase();
    if (s) return s;
    if (e.tagName === "SELECT") return "";
    if (e.tagName === "TEXTAREA") return "long";
    if (DATED.test(t)) return "date";
    if (t === "file" || t === "range") return t;
    if (!TYPED.test(t)) return "";
    if (t === "email" || /\bemail\b/.test(auto)) return "email";
    if (t === "tel" || /\btel\b/.test(auto)) return "tel";
    if (t === "search" || attr(e, "role") === "searchbox" || (e.closest && e.closest("[role=search]"))) return "search";
    if (/^(.* )?name$/.test(auto)) return "name";
    return "text";
  };
  /** The control at a place, or the thing the person sees as one. [element, sure] */
  const find = (target) => {
    let soft = null;
    for (let e = target; e && e !== document.documentElement; e = up(e)) {
      if (e.nodeType !== 1) continue;
      const root = editable(e);
      if (root) return [root, true];
      if (e.tagName === "LABEL" && e.control) return [e.control, true];
      if ((e.tagName === "A" && e.hasAttribute("href")) || /^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(e.tagName) || ROLE.test(attr(e, "role"))) return [e, true];
      if (!soft && e !== document.body && getComputedStyle(e).cursor === "pointer") { soft = e; while (up(soft) && up(soft) !== document.body && getComputedStyle(up(soft)).cursor === "pointer") soft = up(soft); }
    }
    return soft ? [soft, true] : [target, false];
  };
  const roleOf = (e) => {
    const r = attr(e, "role");
    if (r) return r;
    const t = String(e.type || "").toLowerCase();
    return e.tagName === "A" ? "link" : e.tagName === "SUMMARY" ? "summary" : e.tagName === "SELECT" ? "select" : e.tagName === "INPUT" && /^(checkbox|radio)$/.test(t) ? t : /^(BUTTON|INPUT)$/.test(e.tagName) ? "button" : "";
  };
  const stays = (e) => { for (let x = e; x && x !== document.body; x = up(x)) { const p = getComputedStyle(x).position; if (p === "fixed" || p === "sticky") return true; } return false; };
  const boxOf = (e) => {
    const rs = [e.getBoundingClientRect()];
    if (e.labels && /^(checkbox|radio)$/.test(e.type)) for (const l of e.labels) rs.push(l.getBoundingClientRect());
    const ok = rs.filter(seenRect);
    if (!ok.length) return [0, 0, 0, 0];
    const x = Math.min(...ok.map((r) => r.left)), y = Math.min(...ok.map((r) => r.top));
    return [x, y, Math.max(...ok.map((r) => r.right)) - x, Math.max(...ok.map((r) => r.bottom)) - y];
  };
  /** How things stood at a moment: taken at the press, because what comes after can change the page. */
  const now = (e) => {
    const b = boxOf(e), field = fieldOf(e), role = roleOf(e), typed = !!field || role === "select" || role === "checkbox" || role === "radio" || (e.tagName === "INPUT" && !/^(button|submit|reset|image)$/.test(e.type));
    const [name, seen] = nameOf(e, typed && (e.value !== undefined || e.isContentEditable));
    const state = ["aria-checked", "aria-expanded", "aria-pressed"].map((a) => attr(e, a)).find(Boolean) || (role === "summary" && up(e) && up(e).tagName === "DETAILS" ? String(up(e).open) : "");
    let host = "";
    if (role === "link" && e.href) { try { const u = new URL(e.href, location.href); if (/^https?:$/.test(u.protocol) && u.host !== location.host) host = u.host; } catch {} }
    return { t: Date.now(), n: name, r: role, f: field, c: role === "radio" ? groupOf(e) : typed ? "" : nearOf(e, name), p: "", b: [r1(b[0] + scrollX), r1(b[1] + scrollY), r1(b[2]), r1(b[3])], x: stays(e), sx: r1(scrollX), sy: r1(scrollY), vw: innerWidth, vh: innerHeight,
      m: n, h: host, w: role === "link" && /^_blank$/i.test(attr(e, "target")), o: state === "true" ? true : state === "false" ? false : null, v: seen, d: DOC, u: location.href };
  };
  const push = (k, e) => { if (done.signal.aborted) return; q.push({ ...e, k, i: DOC + ":" + ++seq }); if (q.length > MAX) q.shift(); keep(); };

  let over = null, under = null, held = null, focus = null, wrote = null, enterAt = 0, upAt = 0, frame = null;
  on(window, "pointerdown", (e) => {
    held = null; moved = Date.now();
    if (!e.isTrusted || e.button !== 0 || !e.isPrimary) return;
    const target = e.composedPath()[0];
    if (!target || target.nodeType !== 1) return;
    const [el, sure] = find(target);
    if (el.disabled || attr(el, "aria-disabled") === "true" || el === document.documentElement) return;
    held = { el, sure, x: e.clientX, y: e.clientY, mut, is: now(el) };
    // The focus that follows is of the page as it was here.
    if (fieldOf(el) || el.tagName === "SELECT") focus = { el, is: held.is };
  });
  on(window, "pointercancel", () => { held = null; });
  on(window, "pointerup", (e) => {
    const h = held; held = null;
    if (!h || !e.isTrusted || Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) return;
    upAt = Date.now();
    const { el, is } = h, native = el.value !== undefined && el.tagName !== "BUTTON";
    // Their own events say what became of these.
    if (is.r === "select" || (native && (is.r === "checkbox" || is.r === "radio")) || is.f === "file" || is.f === "range") return;
    const writes = is.f && is.f !== "date", opens = el.readOnly || attr(el, "aria-haspopup") || is.r === "combobox" || el.list;
    if (h.sure && (!writes || opens) && is.f !== "long") { push("press", is); return; }
    // A field that brings something up (a calendar), or a part of the page that is not marked as a control but does something.
    setTimeout(() => { if (mut > h.mut && wrote !== el && !done.signal.aborted) push("maybe", is); }, 320);
  });
  on(window, "click", (e) => {
    // From the keyboard: Enter or Space on a control. Enter in a field presses the form's button too, and was told already.
    if (!e.isTrusted || e.detail !== 0 || Date.now() - upAt < 700 || Date.now() - enterAt < 500) return;
    const [el, sure] = find(e.composedPath()[0]);
    if (!sure || el.disabled) return;
    const is = now(el);
    if (is.f || (el.value !== undefined && /^(select|checkbox|radio)$/.test(is.r))) return;
    push("press", is);
  });
  on(window, "focusin", (e) => { const el = e.composedPath()[0]; frame = null; wrote = null; if (el && el.nodeType === 1 && (!focus || focus.el !== el || Date.now() - focus.is.t > 1500) && (fieldOf(el) || el.tagName === "SELECT")) focus = { el, is: now(el) }; });
  const before = (el) => (focus && focus.el === el ? focus.is : now(el));
  on(window, "input", (e) => {
    bump();
    let el = e.composedPath()[0];
    if (!el || el.nodeType !== 1) return;
    el = editable(el) || el;
    const f = fieldOf(el);
    if (!f || f === "date" || f === "file" || f === "range" || wrote === el) return;
    wrote = el;
    push("type", before(el));
  });
  on(window, "change", (e) => {
    bump();
    const el = e.composedPath()[0];
    if (!e.isTrusted || !el || el.nodeType !== 1) return;
    if (el.tagName === "SELECT") {
      const some = el.selectedOptions, open = !secret(el) && !/\bbday|\bsex\b/.test(attr(el, "autocomplete"));
      push("pick", { ...before(el), p: open && some.length === 1 ? String(some[0].textContent).replace(/\s+/g, " ").trim().slice(0, 160) : "" });
    } else if (el.tagName === "INPUT" && /^(checkbox|radio)$/.test(el.type)) push("check", { ...now(el), t: Math.max(upAt, Date.now() - 400), o: el.checked, m: n - 1 });
    else { const f = fieldOf(el); if (f === "date" || f === "file" || f === "range") { if (wrote !== el) push("type", before(el)); wrote = el; } }
  });
  on(window, "keydown", (e) => {
    if (!e.isTrusted || e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.shiftKey || e.repeat) return;
    const el = e.composedPath()[0];
    if (!el || el.tagName !== "INPUT" || !fieldOf(el)) return;
    enterAt = Date.now();
    push("enter", { ...now(el), f: fieldOf(el) });
  });
  // A press inside a part from another place is not heard here; that the person went there is.
  on(window, "blur", () => setTimeout(() => {
    const el = document.activeElement;
    if (done.signal.aborted || !el || el.tagName !== "IFRAME" || frame === el) return;
    frame = el;
    push("frame", { ...now(el), n: (attr(el, "title") || attr(el, "aria-label")).slice(0, 160), r: "frame", v: false });
  }, 0));
  on(window, "pointermove", (e) => {
    moved = Date.now();
    const at = e.composedPath()[0];
    if (at === under) return;
    under = at; over = null;
    if (!e.isTrusted || !at || at.nodeType !== 1) return;
    const [el, sure] = find(at), role = sure ? roleOf(el) : "";
    if ((role === "link" && !/^_blank$/i.test(attr(el, "target"))) || (role === "button" && !el.disabled)) over = { el, n: -1, is: null };
  });
  on(document, "pointerout", (e) => { if (!e.relatedTarget) under = over = null; });
  // Looked at again only when the page has changed since.
  const beneath = () => { if (!over || !over.el.isConnected) return null; if (over.n !== n) { over.n = n; over.is = now(over.el); } return { ...over.is, k: "press", i: DOC + ":over" }; };
  on(window, "scroll", bump); on(window, "resize", bump); on(window, "transitionend", bump); on(window, "animationend", bump); on(document, "load", bump);
  const eyes = new MutationObserver(() => { mut++; bump(); });
  eyes.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

  const api = {
    id: ID,
    get n() { return n; }, doc: DOC,
    poll(got) {
      if (got.length) { q = q.filter((e) => !got.includes(e.i)); keep(); }
      return JSON.stringify({ d: DOC, u: location.href, l: String(document.title).slice(0, 300), h: words(document.querySelector("h1"), 100), t: Date.now(), o: performance.timeOrigin, n, a: Date.now() - at, k: document.readyState !== "loading", z: Date.now() - moved < 1200, g: [r1(scrollX), r1(scrollY), innerWidth, innerHeight], q, v: beneath() });
    },
    off() { done.abort(); eyes.disconnect(); q = []; keep(); try { delete window.${HOOK}; } catch {} },
  };
  Object.defineProperty(window, "${HOOK}", { value: api, configurable: true, enumerable: false });
  return api.poll([]);
})()`;
}

/**
 * What must or should be covered in a picture that words do not tell: fields for a password, a card or a code (`always`, also when
 * empty), filled fields of any kind, and parts of the page that come from elsewhere, which Mini cannot look into. Places only.
 */
export const COVERS_SCRIPT = `(() => {${COMMON}
  const r1 = (v) => Math.round(v * 10) / 10, out = { always: [], filled: [], frames: [] };
  let left = 4000;
  const put = (list, r) => { if (r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && list.length < 200) list.push([r1(r.left + scrollX), r1(r.top + scrollY), r1(r.width), r1(r.height)]); };
  const look = (root) => {
    for (const e of root.querySelectorAll("*")) {
      if (left-- < 0) return;
      if (e.shadowRoot) look(e.shadowRoot);
      if (e.tagName === "IFRAME") {
        const r = e.getBoundingClientRect(), says = [attr(e, "src"), attr(e, "name"), attr(e, "title")].join(" ");
        if (r.width < 24 || r.height < 16) continue;
        put(/stripe|adyen|braintree|paypal|checkout|payment|card|klarna|worldpay|secure.?(field|input)/i.test(says) ? out.always : out.frames, r);
      } else if (e.tagName === "INPUT" || e.tagName === "TEXTAREA" || e.tagName === "SELECT") {
        if (secret(e)) put(out.always, e.getBoundingClientRect());
        else if (e.tagName !== "SELECT" && !/^(checkbox|radio|button|submit|reset|image|hidden|range|color|file)$/.test(e.type) && e.value) put(out.filled, e.getBoundingClientRect());
      }
    }
  };
  look(document);
  const g = window.${HOOK};
  return JSON.stringify({ ...out, doc: g ? g.doc : "", n: g ? g.n : -1 });
})()`;

// ---------------------------------------------------------------- reading the answers

const json = (raw: unknown): Record<string, unknown> | null => {
  let v: unknown = raw;
  if (typeof raw === "string") { if (raw.length > 2_000_000) return null; try { v = JSON.parse(raw); } catch { return null; } }
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
};
const num = (v: unknown, most = 1e7): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= most;
const TIME = 1e14;
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const rectOf = (v: unknown): Rect | null => (Array.isArray(v) && v.length === 4 && v.every((x) => num(x)) && v[2] >= 0 && v[3] >= 0 ? { x: v[0], y: v[1], w: v[2], h: v[3] } : null);
const KINDS: readonly string[] = ["press", "maybe", "type", "pick", "check", "enter", "frame"] satisfies PressKind[];
const FIELDS: readonly string[] = ["", "text", "long", "email", "tel", "search", "name", "password", "code", "card", "date", "file", "range"] satisfies FieldKind[];

function readPress(v: unknown): Press | null {
  const e = json(v);
  if (!e || !KINDS.includes(str(e.k, 10)) || !num(e.t, TIME) || ![e.sx, e.sy, e.vw, e.vh, e.m].every((x) => num(x))) return null;
  const rect = rectOf(e.b), id = safeId(str(e.i, 80));
  if (!rect || !id) return null;
  return {
    id, kind: e.k as PressKind, t: e.t, name: str(e.n, 200), role: str(e.r, 30), field: FIELDS.includes(str(e.f, 10)) ? str(e.f, 10) as FieldKind : "", near: str(e.c, 200), picked: str(e.p, 200),
    rect, fixed: e.x === true, sx: e.sx as number, sy: e.sy as number, vw: e.vw as number, vh: e.vh as number, n: e.m as number,
    host: str(e.h, 200), newTab: e.w === true, on: typeof e.o === "boolean" ? e.o : null, seen: e.v === true, doc: safeId(str(e.d, 40)), url: str(e.u, 4000),
  };
}
/** The listener's answer, read defensively. Null when there was none. */
export function readPoll(raw: unknown): Poll | null {
  const v = json(raw);
  if (!v || !num(v.t, TIME) || !num(v.o, TIME) || !num(v.n) || !num(v.a, TIME) || !Array.isArray(v.g) || v.g.length !== 4 || !v.g.every((x) => num(x))) return null;
  const doc = safeId(str(v.d, 40)), [sx, sy, vw, vh] = v.g as [number, number, number, number];
  if (!doc) return null;
  return {
    doc, url: str(v.u, 4000), title: str(v.l, 300), head: str(v.h, 200), now: v.t, born: v.o, n: v.n, quiet: Math.max(0, v.a), ready: v.k === true, hot: v.z === true, sx, sy, vw, vh,
    presses: (Array.isArray(v.q) ? v.q.slice(0, MAX_QUEUE) : []).flatMap((e) => readPress(e) ?? []),
    over: readPress(v.v),
  };
}
export interface Covers { always: Rect[]; filled: Rect[]; frames: Rect[]; doc: string; n: number }
export function readCovers(raw: unknown): Covers | null {
  const v = json(raw);
  if (!v || !num(v.n)) return null;
  const list = (x: unknown) => (Array.isArray(x) ? x.slice(0, 200).flatMap((r) => rectOf(r) ?? []) : []);
  return { always: list(v.always), filled: list(v.filled), frames: list(v.frames), doc: safeId(str(v.doc, 40)), n: v.n };
}
