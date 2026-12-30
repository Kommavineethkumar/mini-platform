// Pop out part of a page. The person picks an element on the active tab's page; a new Browser window opens the same address and
// shows only that element, filling the window. It is the real page in the same data store (so a signed-in site stays signed in),
// not a copy: it runs its scripts, updates and takes input. It is a second load of the address, so state that lives only in the
// first page's memory (a half-typed form, a paused video's position) does not carry over.
//
// Two page scripts, both through `host.webview` eval (so desktop only, and never on private or agent tabs):
//   PICK     highlights the element under the pointer; a click chooses it, Up widens to the parent, Escape cancels. The other arrows go
//            into it and to the parts beside it, and Enter chooses, so no pointer is needed.
//   ISOLATE  finds the chosen element by its path and pins it over the page. Until it is found nothing is hidden, so a page that
//            no longer has that element (or a link followed inside the window) simply shows whole.
//
// The picker is its own step (`pickElement`): pointing a part out to the Agent (designPick.ts) runs the same one with its own hint,
// and the two share one `picking` flag, so only one pick runs at a time.
//
// Loaded on demand (Main.tsx, viewHandoff.ts); the window flag and the path check every view needs live in elementView.ts.
import { PATH_FN } from "./elementView";
import { evalIn, pages } from "./pages";
import { tabs } from "./state";
import { wv, type WebviewEvent } from "./webview";
import { openBrowserView } from "./mini";
import { isWebUrl } from "./core/url";
import { elementView, validSelector } from "./elementView";

// The picker's own tests reach the shared pieces through this module.
export { elementView, MAX_SELECTOR, validSelector } from "./elementView";

const PICK_POLL_MS = 150;
const PICK_TIMEOUT_MS = 60_000;

export type PickReply = { state: "picking" } | { state: "cancelled" } | { state: "picked"; selector: string };

/** What the poll script answered, checked. A page that navigated away mid-pick has no state left and reads as cancelled. */
export function parsePickReply(raw: unknown): PickReply {
  const r = raw as { done?: unknown; selector?: unknown } | null;
  if (!r || typeof r !== "object") return { state: "cancelled" };
  if (r.done !== true) return r.done === false ? { state: "picking" } : { state: "cancelled" };
  return validSelector(r.selector) ? { state: "picked", selector: r.selector } : { state: "cancelled" };
}

/** The hint the pop-out picker shows while the person chooses. */
const POP_TIP = "Click the part to pop out · or use the arrow keys and Enter · Esc to cancel";

/** Start picking in the page, showing `tip`. Answers true once the picker is up (also when one already is). */
export const pickScript = (tip: string): string => `(function(){
  if (window.__miniPopPick) return true;
  var st = window.__miniPopPick = { done: false };
  var box = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:2px solid #3b82f6;background:rgba(59,130,246,.16);border-radius:4px;left:0;top:0;display:none;will-change:transform,width,height;transition:transform .06s,width .06s,height .06s";
  var tip = document.createElement("div");
  tip.textContent = ${JSON.stringify(tip)};
  tip.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;left:50%;top:12px;transform:translateX(-50%);padding:6px 12px;border-radius:999px;background:rgba(17,24,39,.92);color:#fff;font:12px/1.3 -webkit-system-font,system-ui,sans-serif";
  var root = document.documentElement;
  root.appendChild(box); root.appendChild(tip);
  var cur = null, raf = 0;
  function usable(el){ return el && el.nodeType === 1 && el !== root && el !== document.body && el !== box && el !== tip ? el : null; }
  function draw(){
    if (!cur) { box.style.display = "none"; return; }
    var r = cur.getBoundingClientRect();
    box.style.display = "block";
    box.style.transform = "translate3d(" + r.left + "px," + r.top + "px,0)"; box.style.width = r.width + "px"; box.style.height = r.height + "px";
  }
  // With the keyboard only a part one could point at: one that is drawn.
  function drawn(el){ if (!usable(el)) return null; var r = el.getBoundingClientRect(); return r.width > 7 && r.height > 7 ? el : null; }
  function beside(el, next){
    for (var up = usable(el); up; up = usable(up.parentElement)) for (var k = up; (k = next ? k.nextElementSibling : k.previousElementSibling); ) if (drawn(k)) return k;
    return null;
  }
  function inside(el){ for (var k = el.firstElementChild; k; k = k.nextElementSibling) if (drawn(k)) return k; return null; }
  function step(key){
    var to = !cur || !cur.isConnected ? drawn(document.elementFromPoint(innerWidth / 2, innerHeight / 3)) || inside(document.body)
      : key === "ArrowUp" ? usable(cur.parentElement) : key === "ArrowDown" ? inside(cur) : beside(cur, key === "ArrowRight");
    if (!to) return;
    cur = to;
    var r = cur.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) cur.scrollIntoView({ block: "nearest" });
    draw();
  }
  function onScroll(){
    if (raf) return;
    raf = requestAnimationFrame(function(){ raf = 0; draw(); });
  }
  ${PATH_FN}
  function end(selector){
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    ["mousemove","click","mousedown","mouseup","pointerdown","pointerup","keydown"].forEach(function(t){ window.removeEventListener(t, on, true); });
    window.removeEventListener("scroll", onScroll, true);
    box.remove(); tip.remove();
    st.done = true; if (selector) st.selector = selector;
  }
  function on(e){
    if (e.type === "mousemove") { cur = usable(document.elementFromPoint(e.clientX, e.clientY)); draw(); return; }
    if (e.type === "keydown") {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); end(null); }
      else if (/^Arrow(Up|Down|Left|Right)$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); step(e.key); }
      else if (e.key === "Enter" && cur) { e.preventDefault(); e.stopImmediatePropagation(); end(path(cur)); }
      return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.type !== "click") return;
    var el = cur || usable(document.elementFromPoint(e.clientX, e.clientY));
    end(el ? path(el) : null);
  }
  ["mousemove","click","mousedown","mouseup","pointerdown","pointerup","keydown"].forEach(function(t){ window.addEventListener(t, on, true); });
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  st.cancel = function(){ if (!st.done) end(null); };
  return true;
})()`;

/** The pop-out picker. */
export const PICK_SCRIPT = pickScript(POP_TIP);

/** Read the pick. A finished pick is forgotten by the page once read. */
export const PICK_POLL_SCRIPT = `(function(){
  var s = window.__miniPopPick;
  if (!s) return null;
  if (!s.done) return { done: false };
  delete window.__miniPopPick;
  return { done: true, selector: s.selector || null };
})()`;

/** Stop a pick that is still running (the Browser gave up waiting). */
export const PICK_CANCEL_SCRIPT = `(function(){ var s = window.__miniPopPick; if (s && s.cancel) s.cancel(); delete window.__miniPopPick; return true; })()`;

/**
 * Show only the element at `selector`. Answers "shown", "waiting" (not in the page yet; it keeps looking for 15 s) or "missing".
 * Safe to run again on the same document: a second run reports the first one's state.
 */
export function isolateScript(selector: string): string {
  return `(function(sel){
  var cur = window.__miniPopIso;
  if (cur && cur.sel === sel) return cur.state;
  var st = window.__miniPopIso = { sel: sel, state: "waiting" };
  var css = document.createElement("style");
  css.textContent =
    "html[data-mini-pop-on]{visibility:hidden!important;overflow:hidden!important}" +
    "html[data-mini-pop-on] body{overflow:hidden!important}" +
    "[data-mini-pop-path]{transform:none!important;filter:none!important;backdrop-filter:none!important;perspective:none!important;contain:none!important;will-change:auto!important;clip-path:none!important;-webkit-mask:none!important;mask:none!important}" +
    "[data-mini-pop-target]{visibility:visible!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;min-width:0!important;min-height:0!important;margin:0!important;z-index:2147483647!important;overflow:auto!important;box-sizing:border-box!important;transform:none!important;object-fit:contain!important}";
  function find(){ try { return document.querySelector(sel); } catch (e) { return null; } }
  function clear(a){ a.forEach(function(el){ el.removeAttribute("data-mini-pop-path"); }); }
  function solid(c){ return c && c !== "transparent" && !/^rgba\\(.*,\\s*0\\)$/.test(c); }
  var marked = [], target = null;
  function show(el){
    if (!css.isConnected) (document.head || document.documentElement).appendChild(css);
    clear(marked); marked = [];
    if (target && target !== el) target.removeAttribute("data-mini-pop-target");
    // The element keeps its own background; a see-through one takes the nearest painted ancestor's, else the page default.
    var bg = null;
    for (var a = el; a && a.nodeType === 1 && !bg; a = a.parentElement) { var c = getComputedStyle(a).backgroundColor; if (solid(c)) bg = c; }
    if (!solid(getComputedStyle(el).backgroundColor)) el.style.setProperty("background-color", bg || "Canvas", "important");
    for (var p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) { p.setAttribute("data-mini-pop-path", ""); marked.push(p); }
    el.setAttribute("data-mini-pop-target", "");
    document.documentElement.setAttribute("data-mini-pop-on", "");
    target = el; st.state = "shown";
  }
  function hideNothing(){
    clear(marked); marked = [];
    if (target) target.removeAttribute("data-mini-pop-target");
    target = null;
    document.documentElement.removeAttribute("data-mini-pop-on");
  }
  var deadline = Date.now() + 15000;
  function tick(){
    if (target && target.isConnected) return;
    var el = find();
    if (el) { show(el); return; }
    // The page rebuilt itself without the element: show the page whole rather than a blank window.
    if (target) { hideNothing(); deadline = Date.now() + 15000; st.state = "waiting"; }
    else if (st.state === "waiting" && Date.now() > deadline) st.state = "missing";
  }
  tick();
  st.timer = setInterval(tick, 400);
  return st.state;
})(${JSON.stringify(selector)})`;
}

// ---------------------------------------------------------------- the window that shows one element

/** Tabs in this view that show one element, with its path. */
const shown = new Map<string, string>();
let listening = false;

function tabOfPage(wvId: string): string | undefined {
  for (const [tabId, info] of Object.entries(pages.peek())) if (info.wvId === wvId) return tabId;
  return undefined;
}

function onPageEvent(e: WebviewEvent) {
  if (e.event === "closed") { const t = tabOfPage(e.id); if (t) shown.delete(t); return; }
  // Each new document needs the script again; running it twice on one document is harmless.
  if (e.event !== "navigated" && e.event !== "loaded" && !(e.event === "loading" && e.loading === false)) return;
  const tabId = tabOfPage(e.id);
  const selector = tabId ? shown.get(tabId) : undefined;
  if (tabId && selector) void evalIn(tabId, isolateScript(selector)).catch(() => {});
}

/** This view shows `selector` of `tabId`'s page, now and after every load. */
export function showElementOnly(tabId: string, selector: string): void {
  if (!validSelector(selector)) return;
  shown.set(tabId, selector);
  elementView.value = true;
  if (!listening) { listening = true; wv.onEvent(onPageEvent); }
  void evalIn(tabId, isolateScript(selector)).catch(() => {}); // not open yet: the load events bring it
}

/** Tests: forget every element view. */
export function resetElementPopForTests() { shown.clear(); elementView.value = false; }

// ---------------------------------------------------------------- picking, in the window the person is looking at

export type PickOutcome = { state: "picked"; selector: string; url: string } | { state: "cancelled" } | { state: "unavailable" };
export type PopOutcome = "opened" | "cancelled" | "unavailable";
/** One pick at a time, whoever asked for it: popping a part out and pointing one out never run together. */
let picking = false;
/** Take the turn for another kind of pick (partsPicker.ts); call what it answers when done. Null while a pick is on. */
export function claimPick(): (() => void) | null {
  if (picking) return null;
  picking = true;
  let mine = true;
  return () => { if (mine) { mine = false; picking = false; } };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Let the person pick an element on `tabId`'s page. `picked` carries the element's path and the tab's address as it was then.
 * "unavailable": the tab is private, an agent's, not a website, its page cannot be scripted here (the browser preview), or
 * another pick is still running.
 */
export async function pickElement(tabId: string, opts: { tip?: string; timeoutMs?: number; pollMs?: number } = {}): Promise<PickOutcome> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || tab.private || tab.agent || !isWebUrl(tab.url) || picking) return { state: "unavailable" };
  const page = pages.peek()[tabId];
  const stillPickedPage = () => {
    const current = tabs.peek().tabs.find((t) => t.id === tabId);
    const live = pages.peek()[tabId];
    return !!current && !current.private && !current.agent && current.url === tab.url &&
      live?.wvId === page?.wvId && live?.loadStart === page?.loadStart && live?.loadCompletion === page?.loadCompletion;
  };
  /** The picker listens in the page until it is told to stop. A page that only changed its address, or finished loading, still has it. */
  const letGo = async () => { if (pages.peek()[tabId]?.wvId === page?.wvId) await evalIn(tabId, PICK_CANCEL_SCRIPT).catch(() => {}); };
  picking = true;
  try {
    try { await evalIn(tabId, opts.tip === undefined ? PICK_SCRIPT : pickScript(opts.tip)); } catch { return { state: "unavailable" }; }
    const until = Date.now() + (opts.timeoutMs ?? PICK_TIMEOUT_MS);
    while (Date.now() < until) {
      await sleep(opts.pollMs ?? PICK_POLL_MS);
      if (!stillPickedPage()) { void letGo(); return { state: "cancelled" }; }
      let reply: PickReply;
      try { reply = parsePickReply(await evalIn(tabId, PICK_POLL_SCRIPT)); } catch { return { state: "cancelled" }; } // the page went away
      if (!stillPickedPage()) { if (reply.state === "picking") void letGo(); return { state: "cancelled" }; }
      if (reply.state === "picking") continue;
      if (reply.state === "cancelled") return { state: "cancelled" };
      return { state: "picked", selector: reply.selector, url: tab.url };
    }
    await letGo();
    return { state: "cancelled" };
  } finally { picking = false; }
}

/**
 * Let the person pick an element on `tabId`'s page, then open it in a window of its own.
 * "unavailable": as `pickElement` says.
 */
export async function popOutElement(tabId: string, opts: { timeoutMs?: number; pollMs?: number } = {}): Promise<PopOutcome> {
  const pick = await pickElement(tabId, opts);
  if (pick.state !== "picked") return pick.state;
  openBrowserView({ view: "main", slot: "window", newInstance: true, params: { url: pick.url, popElement: pick.selector } });
  return "opened";
}
