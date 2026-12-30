// The script that runs in a piece's own page (docs/design/live-pieces.md). It hides everything but the part, brings the part to the
// corner of the view and gives it the view's width, shows what the part opens beside itself (suggestions, a menu), says how tall that
// is, and hands Mini the address when a press would leave the page. It never runs in the page a piece is shown on.
import { COMMON, FIND } from "../core/siteCardScript";
import type { Piece } from "./piece";
import { isWebUrl } from "../core/url";

export interface PieceState {
  /** `secret`: the part holds a password or card field, so it isn't shown. */
  state: "waiting" | "shown" | "missing" | "secret";
  /** The height it takes now, and the width it can't go under. */
  h: number; w: number;
  /** How wide its view is, in the page's own measure. Out of sight it may still be wider than its place. */
  room: number;
  /** The person pressed something that leads here. `left`: the page has already changed its own address to it. */
  go?: string; left?: boolean;
  /** Milliseconds since the person last pressed or typed in it, and since anything in it changed. */
  touched: number; still: number;
  /** The pointer or the keyboard is in it. */
  near: boolean;
  /** Something is typed and not sent, or it plays sound: it must not be closed to save memory. */
  busy: boolean;
}

/** Set the page up as a piece. Safe to run again on the same document. */
export function pieceScript(piece: Pick<Piece, "find" | "size">, waitMs = 15_000): string {
  return `(function(p, wait){
  if (window.__miniPiece) return true;
  var f = p.find;
  ${COMMON}
  ${FIND}
  var T0 = Date.now(), home = location.href.split("#")[0];
  var st = window.__miniPiece = { state: "waiting", w: 0, h: 0, go: null, left: false, touched: 0, changed: T0, near: false, sent: 0 };
  var root = document.documentElement, css = document.createElement("style");
  // Visibility and not display: what the page itself hides in the part stays hidden, and the page's own scripts still find their boxes.
  var RULES = "html[data-mini-piece]{overflow:hidden!important;scrollbar-width:none!important}" +
    "[data-mini-piece=path],[data-mini-piece=away],[data-mini-piece=away] *{visibility:hidden!important}[data-mini-piece=part]{visibility:visible!important}" +
    "[data-mini-piece=path]{clip-path:none!important;overflow:visible!important;contain:none!important}" +
    "[data-mini-piece-main]{width:100vw!important;min-width:0!important;max-width:none!important;margin:0!important;flex:none!important;box-sizing:border-box!important}" +
    "[data-mini-piece-cap]{max-height:100vh!important;overflow:auto!important}" +
    "[data-mini-piece-main=fill]{height:100vh!important;max-height:none!important;min-height:0!important}";
  var target = null, until = T0 + wait, dx = 0, dy = 0, ground = "";
  var SECRET = "input[type=password],input[autocomplete^=cc-],input[autocomplete=one-time-code]";
  var solid = function(c){ return c && c !== "transparent" && !/^rgba\\(.*,\\s*0\\)$/.test(c); };
  // What the part says it opens: the page's own words for it, made for screen readers.
  var opens = function(el){
    var out = [], from = [el].concat([].slice.call(el.querySelectorAll("[aria-controls],[aria-owns]")));
    for (var i = 0; i < from.length && i < 200; i++) ["aria-controls", "aria-owns"].forEach(function(a){
      (from[i].getAttribute(a) || "").split(/\\s+/).forEach(function(id){
        var t = id && document.getElementById(id);
        if (!t || el.contains(t) || t.contains(el) || out.indexOf(t) >= 0) return;
        // The whole panel it stands in, up to the box it shares with the part.
        while (t.parentElement && !t.parentElement.contains(el)) t = t.parentElement;
        if (out.indexOf(t) < 0) out.push(t);
      });
    });
    return out;
  };
  var marked = [];
  var mark = function(now){
    var want = new Map();
    now.forEach(function(x){ want.set(x, "part"); });
    now.forEach(function(x){
      for (var up = x.parentElement; up; up = up.parentElement) {
        if (!want.has(up)) want.set(up, "path");
        for (var k = up.firstElementChild; k; k = k.nextElementSibling) if (!want.has(k) && !now.some(function(q){ return k.contains(q); })) want.set(k, "away");
      }
    });
    marked.forEach(function(el){ if (!want.has(el)) el.removeAttribute("data-mini-piece"); });
    want.forEach(function(v, el){ if (el.getAttribute("data-mini-piece") !== v) el.setAttribute("data-mini-piece", v); });
    marked = Array.from(want.keys());
  };
  var move = function(x, y){
    x = Math.round(x); y = Math.round(y);
    if (x === dx && y === dy) return;
    dx = x; dy = y;
    root.style.setProperty("transform", "translate(" + x + "px," + y + "px)", "important");
    root.style.setProperty("transform-origin", "0 0", "important");
  };
  var clear = function(){
    mark([]); dx = dy = 0;
    if (target) { target.removeAttribute("data-mini-piece-main"); target.removeAttribute("data-mini-piece-cap"); }
    root.style.removeProperty("transform"); root.style.removeProperty("transform-origin");
    if (ground) { root.style.removeProperty("background-color"); ground = ""; }
  };
  var tick = function(){
    if (!target || !target.isConnected) {
      var had = target, next = find(f);
      if (!next) {
        if (had) { clear(); target = null; until = Date.now() + wait; }
        st.state = Date.now() > until ? "missing" : "waiting";
        return;
      }
      if (had) had.removeAttribute("data-mini-piece-main");
      target = next;
    }
    // A password or a card number is never typed in a part taken off its own page.
    if (target.matches(SECRET) || target.querySelector(SECRET)) { clear(); target = null; st.state = "secret"; return; }
    var now = [target].concat(opens(target));
    if (!css.isConnected) { css.textContent = RULES; (document.head || root).appendChild(css); }
    if (!ground) {
      // A see-through part keeps the ground it stood on.
      for (var a = target; a && !ground; a = a.parentElement) { var c = getComputedStyle(a).backgroundColor; if (solid(c)) ground = c; }
      ground = ground || "Canvas"; root.style.setProperty("background-color", ground, "important");
    }
    mark(now);
    // A video or a drawing fills its place; anything else is as tall as it needs.
    var media = target.matches("video,canvas,iframe,img") || target.querySelector("video,canvas,iframe"), kind = media ? "fill" : "";
    if (target.getAttribute("data-mini-piece-main") !== kind) target.setAttribute("data-mini-piece-main", kind);
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    var r = target.getBoundingClientRect();
    if (Math.abs(r.left) > 1 || Math.abs(r.top) > 1) { move(dx - r.left, dy - r.top); r = target.getBoundingClientRect(); }
    var b = r.bottom;
    for (var i = 1; i < now.length; i++) { var q = now[i].getBoundingClientRect(); if (q.width > 0 && q.height > 0) b = Math.max(b, q.bottom); }
    st.h = media ? Math.round(innerWidth * p.size.h / p.size.w) : Math.ceil(Math.max(b - r.top, target.hasAttribute("data-mini-piece-cap") ? target.scrollHeight : 0));
    st.w = media ? 0 : Math.ceil(target.scrollWidth);
    st.state = "shown";
    // The site went to another of its addresses by itself after the person sent something: a search in a page that never reloads.
    var here = location.href.split("#")[0];
    if (here !== home) { if (st.sent && Date.now() - st.sent < 8000) { st.go = location.href; st.left = true; st.sent = 0; } home = here; }
  };
  // Last in line, on the window: a press the page answers itself (its next page of a list, its own search) is left to it. Only one the
  // browser would follow is taken, and only when nothing is sent with it: a form that posts goes through as it is.
  var web = function(u){ return /^https?:$/.test(u.protocol) && u.href.split("#")[0] !== location.href.split("#")[0]; };
  var onClick = function(e){
    if (e.defaultPrevented || e.button !== 0) return;
    var a = e.target && e.target.closest && e.target.closest("a[href]"); if (!a) return;
    try { var u = new URL(a.getAttribute("href"), document.baseURI); if (web(u)) { e.preventDefault(); st.go = u.href; } } catch (x) {}
  };
  var onSubmit = function(e){
    st.sent = Date.now();
    if (e.defaultPrevented) return;
    var form = e.target, by = e.submitter, how = (by && by.getAttribute("formmethod")) || form.getAttribute("method") || "get";
    if (how.toLowerCase() !== "get") return;
    try {
      var u = new URL((by && by.getAttribute("formaction")) || form.getAttribute("action") || location.href, document.baseURI), q = new URLSearchParams();
      new FormData(form).forEach(function(v, k){ if (typeof v === "string") q.append(k, v); });
      if (by && by.name) q.append(by.name, by.value);
      u.search = q.toString(); u.hash = "";
      if (web(u)) { e.preventDefault(); st.go = u.href; }
    } catch (x) {}
  };
  var onTouch = function(e){ if (!e.isTrusted) return; st.touched = Date.now(); if (e.type === "keydown" && e.key === "Enter" && !e.isComposing) st.sent = Date.now(); };
  var onOver = function(){ st.near = true; }, onOut = function(e){ if (!e.relatedTarget) st.near = false; };
  addEventListener("click", onClick); addEventListener("submit", onSubmit);
  addEventListener("pointerdown", onTouch, true); addEventListener("keydown", onTouch, true);
  addEventListener("mouseover", onOver, true); document.addEventListener("mouseout", onOut, true);
  tick();
  var seen = new MutationObserver(function(list){
    if (target) for (var i = 0; i < list.length; i++) if (target.contains(list[i].target)) { st.changed = Date.now(); break; }
    clearTimeout(st.soon); st.soon = setTimeout(tick, 16);
  });
  seen.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-controls", "aria-owns", "aria-expanded"] });
  addEventListener("resize", tick);
  st.timer = setInterval(tick, 400); st.tick = tick;
  st.cap = function(on){ if (target) { if (on) target.setAttribute("data-mini-piece-cap", ""); else target.removeAttribute("data-mini-piece-cap"); } };
  st.busy = function(){
    if (!target) return false;
    var all = target.querySelectorAll("input,textarea,[contenteditable]"), i;
    if (target.matches("input,textarea,[contenteditable]")) all = [target].concat([].slice.call(all));
    for (i = 0; i < all.length && i < 50; i++) if (!/^(hidden|submit|button|checkbox|radio|image|reset)$/.test(all[i].type || "") && (typeof all[i].value === "string" ? all[i].value !== (all[i].defaultValue || "") : (all[i].textContent || "").trim())) return true;
    var play = document.querySelectorAll("video,audio");
    for (i = 0; i < play.length && i < 20; i++) if (!play[i].paused && !play[i].muted) return true;
    return false;
  };
  st.stop = function(){
    clearInterval(st.timer); clearTimeout(st.soon); seen.disconnect(); clear(); css.remove();
    removeEventListener("click", onClick); removeEventListener("submit", onSubmit); removeEventListener("resize", tick);
    removeEventListener("pointerdown", onTouch, true); removeEventListener("keydown", onTouch, true);
    removeEventListener("mouseover", onOver, true); document.removeEventListener("mouseout", onOut, true);
    delete window.__miniPiece;
  };
  return true;
})(${JSON.stringify({ find: piece.find, size: piece.size })}, ${waitMs})`;
}

/** How the piece is, and once each, where it would go. Sizes, times and an address: nothing the page says. */
export const PIECE_STATE = `(function(){ var s = window.__miniPiece; if (!s) return null; var go = s.go, left = s.left, now = Date.now(); s.go = null; s.left = false;
  return { state: s.state, w: s.w, h: s.h, room: innerWidth, go: go, left: left, touched: s.touched ? now - s.touched : -1, still: now - s.changed, near: s.near || (document.hasFocus() && !!document.activeElement && document.activeElement !== document.body), busy: s.busy() }; })()`;

/** Whether the part is taller than its place, and so scrolls in it. */
export const pieceCap = (on: boolean): string => `(function(){ var s = window.__miniPiece; if (s) s.cap(${on}); return true; })()`;

/** The answer, checked: a page can put anything in its place. */
export function readPieceState(v: unknown): PieceState | null {
  const s = v as Record<string, unknown> | null;
  if (!s || typeof s !== "object" || (s.state !== "waiting" && s.state !== "shown" && s.state !== "missing" && s.state !== "secret")) return null;
  const n = (x: unknown, most: number, or = 0) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.min(most, Math.round(x)) : or);
  const go = typeof s.go === "string" && s.go.length <= 8192 && isWebUrl(s.go) ? s.go : undefined;
  return {
    state: s.state, w: n(s.w, 4000), h: n(s.h, 4000), room: n(s.room, 10_000), touched: n(s.touched, Number.MAX_SAFE_INTEGER, Number.POSITIVE_INFINITY), still: n(s.still, Number.MAX_SAFE_INTEGER),
    near: s.near === true, busy: s.busy === true, ...(go ? { go, ...(s.left === true ? { left: true } : {}) } : {}),
  };
}
