// Picking several parts of a page at once: the page script and what it answers. The live half is ../partsPicker.ts. It knows nothing
// of what the parts are for; live cards (Labs) are the first to use it.
//
// The person points and clicks: a click takes the part under the pointer, a click on a part already taken lets it go, Up widens,
// Enter is done and Escape stops. The outlines are the only thing added to the page, in one element that takes no clicks, and
// they leave with the pick. A form field or an editor is never taken: what somebody types is not for showing elsewhere.
import { PATH_FN, validSelector } from "../elementView";
import { COMMON } from "./siteCardScript";
import { line } from "./siteCards";

/** How long the outlines stay after the Browser stopped asking (it was closed, or its view went away). */
export const PICKER_IDLE_MS = 8000;
/** How much of a part's words is said back, for its name in the Browser. */
export const PICKED_WORDS = 60;

export interface PickedPart { /** Where it is, as `validSelector` accepts. */ path: string; /** Its first words as the page shows them; "" for a picture. */ says: string }
/** Why a click took nothing: people type there, it shows nothing, or no more fit. */
export type PickRefusal = "typed" | "empty" | "full";
export interface PickerState {
  parts: PickedPart[];
  /** Set once the person pressed Enter ("done") or Escape ("stopped") on the page. */
  end?: "done" | "stopped";
  /** Goes up with every refused click, so the same reason twice is said twice. */
  refused?: { why: PickRefusal; n: number };
}

const lit = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const whole = (n: number): number => (Number.isFinite(n) ? Math.round(n) : -1);

/**
 * Start picking. `at`: a point on the page whose part is taken at once (a right-click), or the part around the words selected there.
 * Answers true once the outlines are up.
 */
export function partsPickerScript(o: { max: number; tip: string; at?: { x: number; y: number } }): string {
  return `(function(o){
  try {${COMMON}
  ${PATH_FN}
  if (window.__miniParts && window.__miniParts.stop) window.__miniParts.stop();
  var root = document.documentElement, host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;margin:0;padding:0;border:0;background:none"; /* style-ok: drawn inside a website, which has none of the tokens */
  var top = host.attachShadow ? host.attachShadow({ mode: "closed" }) : host;
  var LINE = "position:fixed;left:0;top:0;box-sizing:border-box;border-radius:6px;pointer-events:none;"; /* style-ok: drawn inside a website, which has none of the tokens */
  var over = document.createElement("div");
  over.style.cssText = LINE + "border:2px dashed #3b82f6;background:rgba(59,130,246,.10);display:none"; /* style-ok: drawn inside a website, which has none of the tokens */
  var tip = document.createElement("div");
  tip.textContent = o.tip;
  tip.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);max-width:90vw;padding:6px 12px;border-radius:999px;background:rgba(17,24,39,.92);color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none"; /* style-ok: drawn inside a website, which has none of the tokens */
  top.appendChild(over); top.appendChild(tip); root.appendChild(host);
  var st = window.__miniParts = { asked: Date.now() }, picks = [], cur = null, raf = 0, ended = "", refused = null, no = 0;
  var EVENTS = ["mousemove","click","auxclick","dblclick","contextmenu","mousedown","mouseup","pointerdown","pointerup","keydown"];
  function usable(el){ return el && el.nodeType === 1 && el !== root && el !== document.body && el !== host ? el : null; }
  function place(box, el){
    var r = el.getBoundingClientRect();
    box.style.display = "block"; box.style.transform = "translate3d(" + r.left + "px," + r.top + "px,0)"; box.style.width = r.width + "px"; box.style.height = r.height + "px";
  }
  function draw(){
    for (var i = picks.length - 1; i >= 0; i--) if (!picks[i].el.isConnected) { picks[i].box.remove(); picks.splice(i, 1); }
    for (var k = 0; k < picks.length; k++) { place(picks[k].box, picks[k].el); picks[k].num.textContent = String(k + 1); }
    if (cur && cur.isConnected && !picks.some(function(p){ return p.el === cur; })) place(over, cur); else over.style.display = "none";
  }
  function soon(){ if (!raf) raf = requestAnimationFrame(function(){ raf = 0; draw(); }); }
  function refuse(why){ refused = { why: why, n: ++no }; }
  function letGo(i){ picks[i].box.remove(); picks.splice(i, 1); }
  function take(el, i){
    if (typed(el)) return refuse("typed");
    if (!textOf(el, 40) && !el.matches("img,canvas,video,svg,picture") && !el.querySelector("img,canvas,video,svg")) return refuse("empty");
    // A part around ones already taken stands in their place.
    var keep = picks.filter(function(p){ return !el.contains(p.el); });
    if (keep.length >= o.max) return refuse("full");
    for (var k = picks.length - 1; k >= 0; k--) if (el.contains(picks[k].el)) { if (i === undefined) i = k; letGo(k); }
    var box = document.createElement("div"), num = document.createElement("span");
    box.style.cssText = LINE + "border:2px solid #2563eb;background:rgba(37,99,235,.12)"; /* style-ok: drawn inside a website, which has none of the tokens */
    num.style.cssText = "position:absolute;left:-2px;top:-2px;min-width:18px;padding:0 5px;border-radius:6px 0 6px 0;background:#2563eb;color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center"; /* style-ok: drawn inside a website, which has none of the tokens */
    box.appendChild(num); top.appendChild(box);
    picks.splice(i === undefined ? picks.length : Math.min(i, picks.length), 0, { el: el, box: box, num: num });
  }
  function toggle(el){
    for (var i = 0; i < picks.length; i++) if (picks[i].el.contains(el)) { letGo(i); draw(); return; }
    take(el); draw();
  }
  function wider(i){
    var p = picks[i], up = p && usable(p.el.parentElement);
    if (up) take(up, i);
    draw();
  }
  function on(e){
    if (e.type === "mousemove") { cur = usable(document.elementFromPoint(e.clientX, e.clientY)); soon(); return; }
    if (e.type === "keydown") {
      var k = e.key;
      if (k !== "Escape" && k !== "Enter" && k !== "ArrowUp") return;
      if (k === "Escape") end("stopped"); else if (k === "Enter") { if (picks.length) end("done"); }
      else if (cur && !picks.some(function(p){ return p.el === cur; })) { cur = usable(cur.parentElement) || cur; draw(); }
      else if (picks.length) wider(picks.length - 1);
    } else if (e.type === "click") { var el = cur || usable(document.elementFromPoint(e.clientX, e.clientY)); if (el) toggle(el); }
    e.preventDefault(); e.stopImmediatePropagation();
  }
  var beat = setInterval(function(){ if (Date.now() - st.asked > ${PICKER_IDLE_MS}) stop(); else draw(); }, 400);
  function clear(){
    clearInterval(beat); if (raf) { cancelAnimationFrame(raf); raf = 0; }
    EVENTS.forEach(function(t){ window.removeEventListener(t, on, true); });
    window.removeEventListener("scroll", soon, true); window.removeEventListener("resize", soon, true);
    host.remove();
  }
  function end(how){ ended = how; clear(); }
  function stop(){ if (!ended) clear(); if (window.__miniParts === st) delete window.__miniParts; }
  EVENTS.forEach(function(t){ window.addEventListener(t, on, { capture: true, passive: false }); });
  window.addEventListener("scroll", soon, { capture: true, passive: true }); window.addEventListener("resize", soon, { capture: true, passive: true });
  st.stop = stop;
  st.say = function(){
    st.asked = Date.now();
    return { parts: picks.filter(function(p){ return p.el.isConnected; }).map(function(p){ return { path: path(p.el), says: textOf(p.el, ${PICKED_WORDS}) }; }), end: ended || null, refused: refused };
  };
  st.drop = function(p){ for (var i = 0; i < picks.length; i++) if (path(picks[i].el) === p) { letGo(i); draw(); return; } };
  st.widen = function(){ if (picks.length) wider(picks.length - 1); };
  if (o.at) {
    var hit = usable(document.elementFromPoint(o.at.x, o.at.y)), sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      var c = sel.getRangeAt(0).commonAncestorContainer; c = usable(c.nodeType === 1 ? c : c.parentElement);
      if (c && hit && c.contains(hit)) hit = c;
      sel.removeAllRanges();
    }
    if (hit) take(hit);
    draw();
  }
  return true;
  } catch (e) { return false; }
})(${lit({ max: Math.max(1, Math.floor(o.max)), tip: o.tip, ...(o.at ? { at: { x: whole(o.at.x), y: whole(o.at.y) } } : {}) })})`;
}

const call = (what: string): string => `(function(){ var s = window.__miniParts; return s && s.${what}; })()`;
/** What is taken now; null once nothing is being picked (the page went away, or it was stopped). */
export const PICKER_SAY = `(function(){ var s = window.__miniParts; return s && s.say ? s.say() : null; })()`;
/** Take the outlines away and forget the pick. */
export const PICKER_STOP = call("stop && s.stop()");
/** The part taken last becomes the one around it. */
export const PICKER_WIDEN = call("widen && s.widen()");
export const pickerDropScript = (path: string): string => call(`drop && s.drop(${lit(path)})`);

/** The page's answer, checked: a page can change anything the script touches. Null when nothing is being picked there any more. */
export function parsePicker(raw: unknown, max: number): PickerState | null {
  const r = raw as { parts?: unknown; end?: unknown; refused?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.parts)) return null;
  const parts: PickedPart[] = [];
  for (const p of r.parts.slice(0, max) as unknown[]) {
    const x = p as Partial<PickedPart> | null;
    if (x && typeof x === "object" && validSelector(x.path) && !parts.some((q) => q.path === x.path)) parts.push({ path: x.path, says: line(x.says, PICKED_WORDS) });
  }
  const no = r.refused as { why?: unknown; n?: unknown } | null, why = (["typed", "empty", "full"] as const).find((w) => w === no?.why);
  return {
    parts, ...(r.end === "done" || r.end === "stopped" ? { end: r.end } : {}),
    ...(why && typeof no?.n === "number" && Number.isFinite(no.n) ? { refused: { why, n: no.n } } : {}),
  };
}
