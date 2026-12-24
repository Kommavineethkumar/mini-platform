// PROOF (docs/design/live-pieces.md): the script that runs in a piece's own page. It hides everything but the part, shows what the
// part opens beside itself (suggestions, a menu), says how large that is, and hands Mini the address when a press would leave the page.
// It never runs in the page the piece is shown on.
import { COMMON, FIND } from "../core/siteCardScript";
import type { Piece, Size } from "./piece";
import { isWebUrl } from "../core/url";

export interface PieceState extends Size { state: "waiting" | "shown" | "missing"; go?: string }

/** Set the page up as a piece. Safe to run again on the same document. */
export function pieceScript(find: Piece["find"], waitMs = 15_000): string {
  return `(function(f, wait){
  if (window.__miniPiece) return true;
  ${COMMON}
  ${FIND}
  var st = window.__miniPiece = { state: "waiting", w: 0, h: 0, go: null };
  var css = document.createElement("style");
  // Visibility and not display: the part keeps the place and the size the page gave it. What the page itself hides in it stays hidden.
  css.textContent = "[data-mini-piece=path],[data-mini-piece=away],[data-mini-piece=away] *{visibility:hidden!important}[data-mini-piece=part]{visibility:visible!important}";
  var target = null, until = Date.now() + wait;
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
    now.forEach(function(p){ want.set(p, "part"); });
    now.forEach(function(p){
      for (var up = p.parentElement; up; up = up.parentElement) {
        if (!want.has(up)) want.set(up, "path");
        for (var k = up.firstElementChild; k; k = k.nextElementSibling) if (!want.has(k) && !now.some(function(q){ return k.contains(q); })) want.set(k, "away");
      }
    });
    marked.forEach(function(el){ if (!want.has(el)) el.removeAttribute("data-mini-piece"); });
    want.forEach(function(v, el){ if (el.getAttribute("data-mini-piece") !== v) el.setAttribute("data-mini-piece", v); });
    marked = Array.from(want.keys());
  };
  var tick = function(){
    if (!target || !target.isConnected) {
      var had = target; target = find(f);
      if (!target) {
        mark([]); // the page as it is, not an empty box
        if (had) until = Date.now() + wait;
        st.state = Date.now() > until ? "missing" : "waiting";
        return;
      }
    }
    var now = [target].concat(opens(target));
    if (!css.isConnected) (document.head || document.documentElement).appendChild(css);
    mark(now);
    var a = target.getBoundingClientRect(), l = a.left, t = a.top, r = a.right, b = a.bottom;
    for (var i = 1; i < now.length; i++) {
      var c = now[i].getBoundingClientRect();
      if (c.width > 0 && c.height > 0) { l = Math.min(l, c.left); t = Math.min(t, c.top); r = Math.max(r, c.right); b = Math.max(b, c.bottom); }
    }
    st.w = Math.ceil(r - l); st.h = Math.ceil(b - t); st.state = "shown";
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
  addEventListener("click", onClick); addEventListener("submit", onSubmit);
  tick();
  var seen = new MutationObserver(function(){ clearTimeout(st.soon); st.soon = setTimeout(tick, 16); });
  seen.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-controls", "aria-owns", "aria-expanded"] });
  st.timer = setInterval(tick, 400); st.tick = tick;
  st.stop = function(){ clearInterval(st.timer); clearTimeout(st.soon); seen.disconnect(); removeEventListener("click", onClick); removeEventListener("submit", onSubmit); delete window.__miniPiece; };
  return true;
})(${JSON.stringify(find)}, ${waitMs})`;
}

/** How the piece is, and once each, where it would go. Sizes and an address: nothing the page says and nothing typed but in that address. */
export const PIECE_STATE = `(function(){ var s = window.__miniPiece; if (!s) return null; var go = s.go; s.go = null; return { state: s.state, w: s.w, h: s.h, go: go }; })()`;

/** The answer, checked: a page can put anything in its place. */
export function readPieceState(v: unknown): PieceState | null {
  const s = v as Record<string, unknown> | null;
  if (!s || typeof s !== "object" || (s.state !== "waiting" && s.state !== "shown" && s.state !== "missing")) return null;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.min(4000, Math.round(x))) : 0);
  return { state: s.state, w: n(s.w), h: n(s.h), ...(typeof s.go === "string" && s.go.length <= 8192 && isWebUrl(s.go) ? { go: s.go } : {}) };
}
