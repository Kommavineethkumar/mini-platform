// Point it out to the Agent (Labs, the Browser's own switch `labsDesignPick`, off by default): the live half. The person picks a
// part of the page with the pop-out picker (elementPop.ts `pickElement`), a short script reads what that element is, the Browser
// takes a cropped picture of it, and the part joins a draft the person annotates in ui/DesignPickDialog.tsx. Sending hands the
// draft to the Agent as one `ask.agent` intent, which arrives there as a draft: nothing is sent for the person.
//
// The rules (limits, cleaning, the markdown block) are core/designPick.ts. The draft lives in memory only: it holds page HTML and
// pixels, and it is dropped when its tab closes or moves to another address, when the switch goes off, and when the person
// cancels. Private tabs, agent tabs and pages that are not websites are refused before anything is read.
//
// Loaded on first use (ui/Main.tsx), so none of this is in the first paint.
import { computed, effect, signal } from "@preact/signals";
import {
  DESIGN_LIMITS, SAFE_ATTRS, STYLE_KEYS, addPart, designAsk, parseDesignContext, pictureOf, removePart, setNote, type DesignAttachment, type DesignPart,
} from "./core/designPick";
import { isWebUrl } from "./core/url";
import { pickElement } from "./elementPop";
import { validSelector } from "./elementView";
import { toFrameRect } from "./lasso";
import { quietToast } from "./live";
import { mini } from "./mini";
import { capturePageRect, evalIn, pageContainerRect, visible } from "./pages";
import { settings, tabs, uid } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsDesignPick`, off by default). */
export const designPickOn = computed(() => settings.value.labsDesignPick === true);

export interface DesignDraft { tabId: string; url: string; title: string; parts: DesignPart[] }
/** The parts pointed at so far, for one tab at one address. Memory only. */
export const designDraft = signal<DesignDraft | null>(null);
/** True while the person is choosing a part on the page: the dialog steps aside, because it would cover the page. */
export const designPicking = signal(false);

export type PointOutcome = "added" | "cancelled" | "unavailable" | "full" | "unreadable";
export type SendOutcome = "sent" | "empty" | "changed" | "cancelled" | "failed" | "busy";

export const DESIGN_TIP = "Click the part to tell the Agent about · or use the arrow keys and Enter · Esc to cancel";
/** Page around the element that the picture also shows, in CSS px. */
const PICTURE_MARGIN = 8;

/**
 * Read the element at `selector`: an expression, as `evalIn` takes them, answering a plain object or null. It only reads: no
 * attribute, global or listener is written. What it answers is cleaned again by `parseDesignContext`, because a page can patch
 * every getter used here; the cleaning below keeps typed values and hidden fields from leaving an honest page at all.
 * `selector` must have passed `validSelector`; it is embedded as a JSON string.
 */
export function designContextScript(selector: string): string {
  return `(function(){
  try {
    var el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.nodeType !== 1) return null;
    var STYLES = ${JSON.stringify(STYLE_KEYS)};
    var cut = function(v, n){ return String(v == null ? "" : v).slice(0, n); };
    var tagOf = function(n){ return String(n.localName || "").toLowerCase(); };
    // Never drawn as text: an engine answers a script's or a style's source for its innerText.
    var NOT_SHOWN = /^(script|style|noscript|template|iframe|object|embed)$/;
    var editable = function(n){ return String(n.getAttribute("contenteditable")).toLowerCase() !== "false"; };
    // In an area the person writes in (a rich-text editor): what is there is theirs, like a typed value. The nearest marking decides.
    var typedIn = function(n){ var e = n.closest ? n.closest("[contenteditable]") : null; return !!e && editable(e); };
    var isField = function(n){ var t = tagOf(n); return t === "input" || t === "textarea" || t === "select" || typedIn(n); };
    var each = function(root, css, fn){ var list = root.querySelectorAll(css); for (var i = 0; i < list.length; i++) fn(list[i]); };
    var cleaned = function(n){
      var c = n.cloneNode(true);
      each(c, "script,style,noscript,iframe,object,embed,template,svg > *,input[type=password],input[type=hidden]", function(x){ if (x.parentNode) x.parentNode.removeChild(x); });
      each(c, "[contenteditable]", function(x){ if (editable(x)) x.textContent = ""; });
      if (typedIn(n)) c.textContent = "";
      return c;
    };
    var textOf = function(n, max){
      if (isField(n) || NOT_SHOWN.test(tagOf(n))) return "";
      // What is drawn, where the engine can say. A draft in a text box is the person's, so a part holding one is read from a copy without it.
      var shown = n.innerText;
      if (typeof shown === "string" && !n.querySelector("textarea,[contenteditable]")) return cut(shown, max);
      var copy = cleaned(n);
      each(copy, "textarea", function(x){ x.textContent = ""; });
      return cut(copy.textContent, max);
    };
    var r = el.getBoundingClientRect();
    var steps = [];
    for (var a = el, depth = 0; a && a.nodeType === 1 && depth < 9; a = a.parentElement, depth++) {
      var step = tagOf(a);
      if (a.id) step += "#" + a.id;
      else {
        var names = String(a.getAttribute("class") || "").split(/\\s+/), kept = 0;
        for (var k = 0; k < names.length && kept < 2; k++) {
          var cn = names[k];
          if (!cn || cn.length > 40 || (/^[A-Za-z0-9_-]{12,}$/.test(cn) && /\\d/.test(cn) && /[A-Z]/.test(cn))) continue;
          step += "." + cn; kept++;
        }
      }
      steps.unshift(cut(step, 120));
    }
    var nearby = [];
    var near = function(n){ if (!n || n === el || isField(n)) return; var t = textOf(n, 300).replace(/\\s+/g, " ").trim(); if (t) nearby.push(t); };
    near(el.previousElementSibling);
    near(el.nextElementSibling);
    if (el.parentElement) near(el.parentElement.querySelector("h1,h2,h3,h4,h5,h6,label,legend"));
    var attrs = {};
    for (var i = 0; i < el.attributes.length && i < 40; i++) {
      var at = el.attributes[i], an = String(at.name).toLowerCase();
      if (an !== "value") attrs[an] = cut(at.value, 400);
    }
    var styles = {}, cs = getComputedStyle(el);
    for (var s = 0; s < STYLES.length; s++) styles[STYLES[s]] = cut(cs.getPropertyValue(STYLES[s]), 200);
    var clone = cleaned(el);
    // Only the attributes the part's own list may carry stay on a tag of the snippet, and a short inline style. A page keeps
    // signed addresses and form tokens in the rest (data-*, srcset, formaction, poster, ping); typed values go with them.
    var SAFE = ${JSON.stringify(SAFE_ATTRS)};
    var strip = function(x){
      if (tagOf(x) === "textarea") x.textContent = "";
      for (var j = x.attributes.length - 1; j >= 0; j--) {
        var name = String(x.attributes[j].name).toLowerCase();
        var kept = name === "style" ? x.attributes[j].value.length <= 200 : SAFE.indexOf(name) >= 0 || /^aria-[a-z]{1,40}$/.test(name);
        if (!kept) x.removeAttribute(x.attributes[j].name);
      }
    };
    var html = "";
    if (!(tagOf(el) === "input" && /^(password|hidden)$/i.test(el.getAttribute("type") || ""))) { strip(clone); each(clone, "*", strip); html = cut(clone.outerHTML, 6000); }
    var component = "", source = "";
    try {
      var fiber = null, keys = Object.keys(el);
      for (var f = 0; f < keys.length; f++) if (keys[f].indexOf("__reactFiber$") === 0 || keys[f].indexOf("__reactInternalInstance$") === 0) { fiber = el[keys[f]]; break; }
      var seen = [];
      var nameOf = function(t){
        if (!t) return "";
        var n = t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name));
        return typeof n === "string" && /^[A-Z]/.test(n) ? n : "";
      };
      for (var hops = 0; fiber && hops < 30; fiber = fiber.return, hops++) {
        var cname = nameOf(fiber.type);
        if (cname && seen.indexOf(cname) < 0 && seen.length < 4) seen.push(cut(cname, 60));
        var dbg = fiber._debugSource;
        if (!source && dbg && typeof dbg.fileName === "string") {
          var file = dbg.fileName.replace(/\\\\/g, "/"), at2 = file.lastIndexOf("/src/");
          file = at2 >= 0 ? file.slice(at2 + 1) : file.split("/").slice(-3).join("/");
          source = cut(file, 280) + (typeof dbg.lineNumber === "number" ? ":" + dbg.lineNumber : "");
        }
      }
      component = seen.join(" < ");
    } catch (e) { component = ""; source = ""; }
    return {
      tag: tagOf(el),
      rect: { x: r.left, y: r.top, w: r.width, h: r.height },
      viewport: { w: window.innerWidth, h: window.innerHeight },
      path: steps.join(" > "),
      text: textOf(el, 400),
      nearby: nearby,
      attrs: attrs,
      role: cut(el.getAttribute("role"), 100),
      name: cut(el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title"), 400),
      styles: styles,
      html: html,
      component: component,
      source: source
    };
  } catch (e) { return null; }
})()`;
}

type IntentSent = Awaited<ReturnType<typeof mini.intents.send>>;
type DesignPicked = Awaited<ReturnType<typeof capturePageRect>>;

/** What the flow reaches outside itself for. Tests pass their own. */
export interface DesignDeps {
  pick: typeof pickElement;
  evalIn: (tabId: string, script: string) => Promise<unknown>;
  capture: (tabId: string, rect: { x: number; y: number; w: number; h: number }, maxSide: number) => Promise<DesignPicked>;
  containerRect: () => { left: number; top: number } | null;
  /** The Browser is on screen. A page that is not shown is not pictured. */
  visible: () => boolean;
  newId: () => string;
  send: (payload: { prompt: string; attachments: DesignAttachment[] }) => Promise<IntentSent>;
  toast: (text: string) => void;
}

const defaults: DesignDeps = {
  pick: pickElement,
  evalIn: (tabId, script) => evalIn<unknown>(tabId, script),
  capture: capturePageRect,
  containerRect: pageContainerRect,
  visible: () => visible.value,
  newId: () => uid("part"),
  send: (data) => mini.intents.send({ intent: "ask.agent", data, beside: true }),
  toast: (text) => { quietToast(text); },
};

const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);
/** A tab whose page may be read and pictured for the person's own Agent draft. */
const pointable = (tabId: string) => {
  const t = tabOf(tabId);
  return t && !t.private && !t.agent && isWebUrl(t.url) ? t : undefined;
};

/** Forget the draft and everything read for it. */
export function discardDesignDraft(): void { designDraft.value = null; }

/** The draft for `tabId` at `url`, if that is what the draft is about. */
const draftFor = (tabId: string, url: string) => {
  const d = designDraft.peek();
  return d && d.tabId === tabId && d.url === url ? d : null;
};

/**
 * Let the person pick a part of `tabId`'s page and add it to the draft, with what the page says about it and a picture.
 * "unavailable": the switch is off, the tab is private, an agent's or not a website, or its page cannot be picked from here.
 * "full": the draft already has every part it can hold. "unreadable": the page did not answer what the part is.
 */
export async function pointOutElement(tabId: string, deps: Partial<DesignDeps> = {}): Promise<PointOutcome> {
  const d = { ...defaults, ...deps };
  const tab = designPickOn.peek() ? pointable(tabId) : undefined;
  if (!tab) return "unavailable";
  // One thing at a time. A second press while the person is still choosing must not bring the dialog back over the page, and a
  // part added to a draft that is on its way to the Agent would leave the sent draft behind as if it had not gone.
  if (designPicking.peek() || (sending && draftFor(tabId, tab.url))) return "cancelled";
  // A draft is about one page: pointing at another one starts over.
  if (designDraft.peek() && !draftFor(tabId, tab.url)) discardDesignDraft();
  if ((designDraft.peek()?.parts.length ?? 0) >= DESIGN_LIMITS.parts) return "full";

  // Turning the lab back on permits a new pick, never a pending one.
  let cancelled = false;
  const stop = designPickOn.subscribe((on) => { if (!on) cancelled = true; });
  designPicking.value = true;
  try {
    const pick = await d.pick(tabId, { tip: DESIGN_TIP });
    if (pick.state !== "picked") return pick.state;
    // Recheck after each await: the page may have moved on or the person may have turned the lab off.
    const still = () => {
      if (cancelled || !designPickOn.peek()) return;
      const t = pointable(tabId);
      return t && t.url === pick.url ? t : undefined;
    };
    if (!still()) return "cancelled";
    if (!validSelector(pick.selector)) return "unreadable";

    const answer = await d.evalIn(tabId, designContextScript(pick.selector)).catch(() => null);
    const now = still();
    if (!now) return "cancelled";
    const context = parseDesignContext(answer, pick.selector);
    if (!context) return "unreadable";

    // The picture is taken now, while the page is still on screen: the dialog hides it. No picture is not a failure.
    const frame = d.containerRect();
    let picture: ReturnType<typeof pictureOf>;
    if (frame && !now.sleeping && d.visible()) {
      const r = toFrameRect(context.rect, frame, now.zoom);
      const around = { x: r.x - PICTURE_MARGIN, y: r.y - PICTURE_MARGIN, w: r.w + 2 * PICTURE_MARGIN, h: r.h + 2 * PICTURE_MARGIN };
      picture = pictureOf(await d.capture(tabId, around, DESIGN_LIMITS.pictureSide).catch(() => null));
    }
    const after = still();
    if (!after) return "cancelled";

    const parts = addPart(draftFor(tabId, pick.url)?.parts ?? [], context, "", picture, d.newId());
    if (!parts) return "full";
    designDraft.value = { tabId, url: pick.url, title: after.title ?? "", parts };
    return "added";
  } finally { stop(); designPicking.value = false; }
}

/** Change the note of one part of the draft. */
export function noteDesignPart(id: string, note: string): void {
  const d = designDraft.peek();
  if (d) designDraft.value = { ...d, parts: setNote(d.parts, id, note) };
}

/** Take one part out of the draft; the draft goes with its last part. */
export function removeDesignPart(id: string): void {
  const d = designDraft.peek();
  if (!d) return;
  const parts = removePart(d.parts, id);
  designDraft.value = parts.length ? { ...d, parts } : null;
}

let sending = false;

/**
 * Hand the draft to the Agent. The draft is kept unless the Agent took it: "cancelled" is the person closing the app chooser,
 * "failed" anything else that did not arrive (said in a toast), "changed" a page that is no longer the one the draft is about.
 */
export async function sendDesignDraft(deps: Partial<DesignDeps> = {}): Promise<SendOutcome> {
  const d = { ...defaults, ...deps };
  const draft = designDraft.peek();
  if (!draft?.parts.length) return "empty";
  if (sending) return "busy";
  if (pointable(draft.tabId)?.url !== draft.url) { discardDesignDraft(); return "changed"; }
  sending = true;
  try {
    const { prompt, attachments } = designAsk({ url: draft.url, title: draft.title }, draft.parts);
    const payload = { prompt, attachments };
    let result: IntentSent;
    try { result = await d.send(payload); } catch (e) {
      d.toast((e as Error)?.message || "The Agent did not answer. Your notes are still here.");
      return "failed";
    }
    if (result.ok) {
      // Only the draft that was sent: the tab may have closed (and another draft begun) while the chooser was up.
      if (designDraft.peek() === draft) discardDesignDraft();
      return "sent";
    }
    if (result.status === "cancelled") return "cancelled";
    d.toast(result.error?.message ?? "No app is available for this action.");
    return "failed";
  } finally { sending = false; }
}

/** Drop the draft when its tab closes or shows another address, or the switch goes off. Returns the way to stop watching. */
export function startDesignPick(): () => void {
  return effect(() => {
    const on = designPickOn.value, draft = designDraft.value, all = tabs.value.tabs;
    if (!draft) return;
    const tab = all.find((t) => t.id === draft.tabId);
    if (!on || !tab || tab.private || tab.agent || tab.url !== draft.url) discardDesignDraft();
  });
}

/** Tests: forget the draft and any send in flight. */
export function resetDesignPickForTests(): void { designDraft.value = null; designPicking.value = false; sending = false; }
