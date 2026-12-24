// Picking several parts of a page at once: the page script and what it answers. The live half is ../partsPicker.ts. It knows nothing
// of what the parts are for; live cards (Labs) are the first to use it.
//
// The person points and clicks: a click takes the part under the pointer, a click on a part already taken lets it go, Up widens,
// Enter is done and Escape stops. Without a pointer, the arrows walk from part to part (Up and Down out and in, Left and Right to the
// one before and after), Space takes the one outlined, and each is said to a screen reader. The outlines are the only thing added to the page, in one element that takes no clicks, and
// they leave with the pick. A form field or an editor is never taken: what somebody types is not for showing elsewhere.
import { PATH_FN, validSelector } from "./elementPath";
import { outlineScript } from "./pagePartTree";
import { COMMON } from "./siteCardScript";
import { line } from "./siteCards";

/** How long the outlines stay after the Browser stopped asking (it was closed, or its view went away). */
export const PICKER_IDLE_MS = 8000;
/** How much of a part's words is said back, for its name in the Browser. */
export const PICKED_WORDS = 60;

export interface PickedPart { /** Where it is, as `validSelector` accepts. */ path: string; /** Its first words as the page shows them; "" for a picture. */ says: string }
/** Why a click took nothing: people type there, it shows nothing, no more fit, or it is another site's page shown inside this one. */
export type PickRefusal = "typed" | "empty" | "full" | "frame";
export interface PickerState {
  parts: PickedPart[];
  /** Set once the person pressed Enter ("done") or Escape ("stopped") on the page. */
  end?: "done" | "stopped";
  /** Goes up with every refused click, so the same reason twice is said twice. */
  refused?: { why: PickRefusal; n: number };
  /** Picking one after another (`each`): the part pressed last, for the caller to act on. `n` goes up with every press. */
  hand?: { path: string; n: number };
  /** `each`: the first words of the part outlined with the keyboard, to be read out. */
  over?: string;
}

const lit = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const whole = (n: number): number => (Number.isFinite(n) ? Math.round(n) : -1);

/**
 * Start picking. `at`: a point on the page whose part is taken at once (a right-click), or the part around the words selected there.
 * `deep`: also what stands inside the page's own components and frames; a part's `path` is then only its name here, to let it go by.
 * `one`: a part that is taken stands in the place of the one before. Answers true once the outlines are up.
 *
 * `each`: a press takes nothing and hands its part to the caller at once, which acts on it while picking goes on. Any part will do
 * then, also one with a field in it or with no words, and a part from another site (an embed), which would keep the pointer to itself.
 * The arrow keys go to the part around (Up), the one inside (Down) and the ones beside (Left, Right). Not together with `deep` or `one`.
 */
export function partsPickerScript(o: { max: number; tip: string; at?: { x: number; y: number }; deep?: boolean; one?: boolean; each?: boolean }): string {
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
  tip.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:max-content;max-width:90vw;box-sizing:border-box;padding:6px 12px;border-radius:999px;background:rgba(17,24,39,.92);color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none"; /* style-ok: drawn inside a website, which has none of the tokens */
  var voice = document.createElement("div");
  voice.setAttribute("aria-live", "polite"); voice.setAttribute("role", "status");
  voice.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)"; /* style-ok: drawn inside a website, which has none of the tokens */
  top.appendChild(over); top.appendChild(tip); top.appendChild(voice); root.appendChild(host);
  var st = window.__miniParts = { asked: Date.now() }, picks = [], cur = null, byKey = false, raf = 0, ended = "", refused = null, no = 0, made = 0, frames = [], shields = [], lastX = -1, lastY = -1;
  var veil = null, inner = [], hand = null, over1 = "";
  if (o.each) {
    // Over the page, so that an embed can't keep the pointer; what is under it is asked for with the veil out of the way.
    veil = document.createElement("div");
    veil.style.cssText = "position:fixed;inset:0;pointer-events:auto;cursor:pointer;background:none"; /* style-ok: drawn inside a website, which has none of the tokens */
    top.insertBefore(veil, over);
    if (!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) over.style.transition = "transform .12s ease-out,width .12s ease-out,height .12s ease-out"; /* style-ok: drawn inside a website, which has none of the tokens */
  }
  function sized(el){ var r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; }
  function go(k){
    if (!cur || !cur.isConnected) { cur = usable(under(window.innerWidth / 2, window.innerHeight / 2)); inner = []; }
    else if (k === "ArrowUp") { var up = usable(cur.parentElement); if (up) { inner.push(cur); cur = up; } }
    else if (k === "ArrowDown") { var d = inner.pop(); if (!d || !d.isConnected) d = [].slice.call(cur.children, 0, 200).filter(sized)[0]; if (usable(d)) cur = d; }
    else { var on = k === "ArrowRight", n = cur, i = 0; do { n = on ? n.nextElementSibling : n.previousElementSibling; } while (n && i++ < 200 && !(usable(n) && sized(n))); if (n && usable(n)) { cur = n; inner = []; } }
    if (cur) { byKey = true; if (cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "nearest" }); over1 = textOf(cur, 60) || cur.localName; }
    draw();
  }
  function give(el){ var p = path(el); if (!p) return; hand = { path: p, n: ++no }; cur = null; inner = []; over1 = ""; draw(); }
  var EVENTS = ["mousemove","click","auxclick","dblclick","contextmenu","mousedown","mouseup","pointerdown","pointerup","keydown"];
  function usable(el){ return el && el.nodeType === 1 && el !== host && el !== el.ownerDocument.documentElement && el !== el.ownerDocument.body ? el : null; }
  // What is inside a component or a frame of this site has its own root: these three see the page as one.
  function innerOf(f){ if (!o.deep || !/^i?frame$/.test(f.localName || "")) return null; try { return f.contentDocument && f.contentDocument.body ? f.contentDocument : null; } catch (e) { return null; } }
  function parentOf(el){
    if (el.parentElement && usable(el.parentElement)) return el.parentElement;
    if (!o.deep) return el.parentElement;
    var r = el.getRootNode(); if (r.host) return r.host;
    try { return el.ownerDocument !== document && el.ownerDocument.defaultView.frameElement || null; } catch (e) { return null; }
  }
  function holds(a, el){ if (a.contains(el)) return true; if (!o.deep) return false; for (var n = el; n; n = parentOf(n)) if (n === a) return true; return false; }
  function rectOf(el){
    var r = el.getBoundingClientRect(), x = r.left, y = r.top;
    try { for (var w = el.ownerDocument.defaultView; o.deep && w && w !== window; w = w.parent) { var f = w.frameElement.getBoundingClientRect(); x += f.left + w.frameElement.clientLeft; y += f.top + w.frameElement.clientTop; } } catch (e) {}
    return { left: x, top: y, width: r.width, height: r.height };
  }
  function under(x, y){
    if (veil) veil.style.pointerEvents = "none";
    var el = document.elementFromPoint(x, y);
    if (veil) veil.style.pointerEvents = "auto";
    for (var i = 0; o.deep && el && i < 12; i++) {
      var next = null, d = innerOf(el);
      if (d) { var r = rectOf(el); next = d.elementFromPoint(x - r.left - el.clientLeft, y - r.top - el.clientTop); if (next === d.documentElement || next === d.body) next = null; }
      else if (el.shadowRoot && el.shadowRoot.elementFromPoint) { next = el.shadowRoot.elementFromPoint(x, y); if (next && next.getRootNode() !== el.shadowRoot) next = null; }
      if (!next || next === el) break;
      el = next;
    }
    return usable(el);
  }
  function shown(el, n){
    var t = textOf(el, n);
    if (t || !o.deep || typed(el)) return t;
    var d = innerOf(el), from = d ? d.body : el.shadowRoot || el;
    for (var c = from.firstElementChild; c && t.length < n; c = c.nextElementSibling) if (!c.matches(HIDDEN) || innerOf(c)) t += (t ? " " : "") + (textOf(c, n) || (c.shadowRoot || innerOf(c) || c.firstElementChild ? shown(c, n) : ""));
    return t.slice(0, n);
  }
  function pictured(el){ return el.matches("img,canvas,video,svg,picture") || !!el.querySelector("img,canvas,video,svg"); }
  function place(box, el){
    var r = rectOf(el);
    box.style.display = "block"; box.style.transform = "translate3d(" + r.left + "px," + r.top + "px,0)"; box.style.width = r.width + "px"; box.style.height = r.height + "px";
  }
  // Another site's page inside this one can't be read, and would keep the press for itself: a press on it is met here, to say so.
  function guard(){
    if (!o.deep) return;
    var all = document.querySelectorAll("iframe,frame"), k = 0;
    for (var i = 0; i < all.length && k < 30; i++) {
      var d = innerOf(all[i]);
      if (d) { hook(d.defaultView); continue; }
      if (all[i].getBoundingClientRect().width < 40) continue;
      if (!shields[k]) { shields[k] = document.createElement("div"); shields[k].style.cssText = "position:fixed;left:0;top:0;pointer-events:auto"; top.insertBefore(shields[k], over); } /* style-ok: drawn inside a website, which has none of the tokens */
      place(shields[k++], all[i]);
    }
    for (; k < shields.length; k++) shields[k].style.display = "none";
  }
  function draw(){
    guard();
    for (var i = picks.length - 1; i >= 0; i--) if (!picks[i].el.isConnected) { picks[i].box.remove(); picks.splice(i, 1); }
    for (var k = 0; k < picks.length; k++) { place(picks[k].box, picks[k].el); picks[k].num.textContent = String(k + 1); }
    if (cur && cur.isConnected && !picks.some(function(p){ return p.el === cur; })) place(over, cur); else over.style.display = "none";
    over.style.outline = byKey ? "2px solid #fff" : "none"; /* style-ok: drawn inside a website, which has none of the tokens */
  }
  function soon(){ if (!raf) raf = requestAnimationFrame(function(){ raf = 0; draw(); }); }
  function refuse(why){ refused = { why: why, n: ++no }; }
  function letGo(i){ picks[i].box.remove(); picks.splice(i, 1); }
  function take(el, i){
    if (typed(el)) return refuse("typed");
    if (!shown(el, 40) && !pictured(el)) return refuse("empty");
    // A part around ones already taken stands in their place.
    var keep = o.one ? [] : picks.filter(function(p){ return !holds(el, p.el); });
    if (keep.length >= o.max) return refuse("full");
    for (var k = picks.length - 1; k >= 0; k--) if (o.one || holds(el, picks[k].el)) { if (i === undefined) i = k; letGo(k); }
    var box = document.createElement("div"), num = document.createElement("span");
    box.style.cssText = LINE + "border:2px solid #2563eb;background:rgba(37,99,235,.12)"; /* style-ok: drawn inside a website, which has none of the tokens */
    num.style.cssText = "position:absolute;left:-2px;top:-2px;min-width:18px;padding:0 5px;border-radius:6px 0 6px 0;background:#2563eb;color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center"; /* style-ok: drawn inside a website, which has none of the tokens */
    if (!o.one) box.appendChild(num); top.appendChild(box);
    picks.splice(i === undefined ? picks.length : Math.min(i, picks.length), 0, { el: el, box: box, num: num, n: ++made });
    voice.textContent = "Picked: " + (shown(el, 80) || "a picture");
  }
  function toggle(el){
    // With room for one, a press inside it means that smaller part.
    for (var i = 0; i < picks.length; i++) if (o.one ? picks[i].el === el : holds(picks[i].el, el)) { letGo(i); draw(); return; }
    take(el); draw();
  }
  function wider(i){
    var p = picks[i], up = p && usable(parentOf(p.el));
    if (up) take(up, i);
    draw();
  }
  // Walking without a pointer: only what the page shows, and says or pictures something.
  function there(el){ if (!usable(el) || el.matches(HIDDEN) && !innerOf(el) || typed(el)) return false; var r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !!(shown(el, 10) || pictured(el)); }
  function kidsOf(el){ var d = innerOf(el), from = d ? d.body : el.shadowRoot || el; return Array.prototype.filter.call(from.children, there); }
  function beside(el, step){
    for (var n = el; n; n = usable(parentOf(n))) for (var s = step > 0 ? n.nextElementSibling : n.previousElementSibling; s; s = step > 0 ? s.nextElementSibling : s.previousElementSibling) if (there(s)) return s;
    return null;
  }
  function walk(k){
    var from = cur && cur.isConnected ? cur : picks.length ? picks[picks.length - 1].el : null, next = null;
    if (!from) { var m = document.querySelector("main,[role=main]"); next = m && there(m) ? m : kidsOf(document.body)[0]; next = next && kidsOf(next)[0] || next; }
    else if (k === "ArrowUp") next = usable(parentOf(from)); else if (k === "ArrowDown") { next = from; do { var in1 = kidsOf(next); next = in1[0]; } while (in1.length === 1 && kidsOf(next).length); }
    else next = beside(from, k === "ArrowRight" ? 1 : -1);
    if (!next) return;
    cur = next; byKey = true;
    if (cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "nearest" });
    voice.textContent = shown(cur, 80) || "A picture";
    draw();
  }
  function on(e){
    var x = e.clientX, y = e.clientY;
    if (e.view && e.view !== window) try { var f = rectOf(e.view.frameElement); x += f.left + e.view.frameElement.clientLeft; y += f.top + e.view.frameElement.clientTop; } catch (err) {}
    if (e.type === "mousemove") {
      // The page moving under a pointer that rests is not the pointer moving.
      if (byKey && e.screenX === lastX && e.screenY === lastY || o.each && e.movementX === 0 && e.movementY === 0) return;
      var hit1 = under(x, y);
      if (hit1 !== cur) { inner = []; over1 = ""; }
      lastX = e.screenX; lastY = e.screenY; cur = hit1; byKey = false; soon(); return;
    }
    if (e.type === "keydown") {
      if (o.each && !e.ctrlKey && !e.metaKey && !e.altKey && key1(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      var k = e.key, taken = cur && picks.some(function(p){ return p.el === cur; });
      if (!/^(?:Escape|Enter|Arrow(?:Up|Down|Left|Right)| )$/.test(k) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === "Escape") end("stopped");
      else if (k === " ") { if (byKey && cur) toggle(cur); }
      else if (k === "Enter") { if (byKey && cur && !taken && (o.one || !picks.length)) { var had = no; take(cur); draw(); if (!o.one || no !== had) k = ""; } if (k && picks.length) end("done"); }
      else if (k === "ArrowUp" && (taken || !cur) && picks.length) { wider(picks.length - 1); cur = byKey ? picks[picks.length - 1].el : cur; draw(); }
      else walk(k);
    } else if (e.type === "click") {
      if (shields.indexOf(e.composedPath && e.composedPath()[0]) >= 0 || (e.target === host && o.deep)) refuse("frame");
      else { var el = cur || under(x, y); if (el) { if (o.each) give(el); else toggle(el); } }
    }
    e.preventDefault(); e.stopImmediatePropagation();
  }
  function key1(k){
    if (/^Arrow(Up|Down|Left|Right)$/.test(k)) go(k);
    else if (k === "Enter" || k === " ") { if (cur && cur.isConnected) give(cur); }
    else if (k === "Escape") end("done");
    else return false;
    return true;
  }
  function hook(w){ if (frames.indexOf(w) >= 0) return; frames.push(w); try { EVENTS.forEach(function(t){ w.addEventListener(t, on, { capture: true, passive: false }); }); w.addEventListener("scroll", soon, { capture: true, passive: true }); } catch (e) {} }
  var beat = setInterval(function(){ if (Date.now() - st.asked > ${PICKER_IDLE_MS}) stop(); else draw(); }, 400);
  function clear(){
    clearInterval(beat); if (raf) { cancelAnimationFrame(raf); raf = 0; }
    EVENTS.forEach(function(t){ window.removeEventListener(t, on, true); });
    frames.forEach(function(w){ try { EVENTS.forEach(function(t){ w.removeEventListener(t, on, true); }); w.removeEventListener("scroll", soon, true); } catch (e) {} });
    window.removeEventListener("scroll", soon, true); window.removeEventListener("resize", soon, true);
    host.remove();
  }
  function end(how){ ended = how; clear(); }
  function stop(){ if (!ended) clear(); if (window.__miniParts === st) delete window.__miniParts; }
  EVENTS.forEach(function(t){ window.addEventListener(t, on, { capture: true, passive: false }); });
  window.addEventListener("scroll", soon, { capture: true, passive: true }); window.addEventListener("resize", soon, { capture: true, passive: true });
  function nameOf(p){ return o.deep ? "#mini-part-" + p.n : path(p.el); }
  st.stop = stop;
  st.outline = function(){ return ${outlineScript("picks[0] && picks[0].el")}; };
  st.say = function(){
    st.asked = Date.now();
    return { parts: picks.filter(function(p){ return p.el.isConnected; }).map(function(p){ return { path: nameOf(p), says: shown(p.el, ${PICKED_WORDS}) }; }), end: ended || null, refused: refused, hand: hand, over: over1 };
  };
  st.key = function(k){ if (o.each && !ended) key1(k); };
  st.drop = function(p){ for (var i = 0; i < picks.length; i++) if (nameOf(picks[i]) === p) { letGo(i); draw(); return; } };
  st.widen = function(){ if (picks.length) wider(picks.length - 1); };
  if (o.at) {
    var hit = under(o.at.x, o.at.y), sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      var c = sel.getRangeAt(0).commonAncestorContainer; c = usable(c.nodeType === 1 ? c : c.parentElement);
      if (c && hit && c.contains(hit)) hit = c;
      sel.removeAllRanges();
    }
    if (hit) take(hit);
  }
  draw();
  return true;
  } catch (e) { return false; }
})(${lit({ max: Math.max(1, Math.floor(o.max)), tip: o.tip, ...(o.deep ? { deep: 1 } : {}), ...(o.one ? { one: 1 } : {}), ...(o.each ? { each: 1 } : {}), ...(o.at ? { at: { x: whole(o.at.x), y: whole(o.at.y) } } : {}) })})`;
}

const call = (what: string): string => `(function(){ var s = window.__miniParts; return s && s.${what}; })()`;
/** What is taken now; null once nothing is being picked (the page went away, or it was stopped). */
export const PICKER_SAY = `(function(){ var s = window.__miniParts; return s && s.say ? s.say() : null; })()`;
/** The page with the first part marked in it, for `treeOfAnswer`; null when nothing is being picked. */
export const PICKER_OUTLINE = `(function(){ var s = window.__miniParts; return s && s.outline ? s.outline() : null; })()`;
/** Take the outlines away and forget the pick. */
export const PICKER_STOP = call("stop && s.stop()");
/** The part taken last becomes the one around it. */
export const PICKER_WIDEN = call("widen && s.widen()");
/** `each`: a key pressed in the Browser's own bar counts as pressed on the page. */
export const pickerKeyScript = (key: string): string => call(`key && s.key(${lit(key)})`);
export const pickerDropScript = (path: string): string => call(`drop && s.drop(${lit(path)})`);

/** The page's answer, checked: a page can change anything the script touches. Null when nothing is being picked there any more. */
export function parsePicker(raw: unknown, max: number): PickerState | null {
  const r = raw as { parts?: unknown; end?: unknown; refused?: unknown; hand?: unknown; over?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.parts)) return null;
  const parts: PickedPart[] = [];
  for (const p of r.parts.slice(0, max) as unknown[]) {
    const x = p as Partial<PickedPart> | null;
    if (x && typeof x === "object" && validSelector(x.path) && !parts.some((q) => q.path === x.path)) parts.push({ path: x.path, says: line(x.says, PICKED_WORDS) });
  }
  const hand = r.hand as { path?: unknown; n?: unknown } | null, over = line(r.over, PICKED_WORDS);
  const no = r.refused as { why?: unknown; n?: unknown } | null, why = (["typed", "empty", "full", "frame"] as const).find((w) => w === no?.why);
  return {
    parts, ...(r.end === "done" || r.end === "stopped" ? { end: r.end } : {}),
    ...(why && typeof no?.n === "number" && Number.isFinite(no.n) ? { refused: { why, n: no.n } } : {}),
    ...(hand && typeof hand === "object" && validSelector(hand.path) && typeof hand.n === "number" && Number.isFinite(hand.n) ? { hand: { path: hand.path, n: hand.n } } : {}),
    ...(over ? { over } : {}),
  };
}
