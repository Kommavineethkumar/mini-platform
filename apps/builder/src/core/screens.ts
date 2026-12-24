// An app's screens as the app itself has them (docs/design/builder-no-code.md, "App first"). The no-code view lists them down the
// side of the working screen as small pictures, and all together on a map. A screen is one tab of the app's own tab list
// (core/app/prompt.ts asks for a `role="tablist"` with a tab per view), so the names, their order and the one that is open are
// read from the running page, never guessed from its source.
//
// Two small scripts run in the sandboxed page, each only when `buildAppDoc` is asked for it:
//   `bootViews`  in the app on the stage: says which screens there are and which is open, and opens one when Builder asks.
//   `bootShots`  in a copy out of sight: opens each screen in turn and sends back how the page looks then, as markup.
// The markup is a stranger's, so it is never shown as it came: `pictureDoc` (core/pictures.ts) takes out every script, frame,
// embed and event attribute and stops the picture from loading anything, and the picture's frame allows nothing at all.
import { fieldWords } from "./appDetails";
import type { TableSpec } from "./app/records";
import { surfacesOf } from "./app/surfaces";

/** At most this many screens are listed and pictured. An app with more keeps the rest in its own tabs. */
export const MAX_SCREENS = 12;
/** A screen's name as the app writes it on its tab, cut to this. */
export const MAX_SCREEN_NAME = 40;
/** A picture's markup may be at most this long; a page that is longer has no picture. */
export const MAX_SHOT = 600_000;

/** What the app on the stage says of its screens: their names in order, and which one is open (-1 when none is). */
export interface Views { names: readonly string[]; at: number }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const cleanName = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX_SCREEN_NAME) : "");

/** Reads a `views` message from the frame; anything malformed is dropped. Fewer than two screens is an app of one screen. */
export function readViews(e: unknown): Views | null {
  if (!isRecord(e) || e.type !== "views" || !Array.isArray(e.names)) return null;
  const names = e.names.slice(0, MAX_SCREENS).map(cleanName);
  if (names.some((n) => !n)) return null;
  const at = typeof e.at === "number" && Number.isInteger(e.at) && e.at >= 0 && e.at < names.length ? e.at : -1;
  return names.length < 2 ? { names: [], at: -1 } : { names, at };
}

/** One screen of the copy out of sight: which it is, its name ("" for an app of one screen) and its page as markup. */
export interface Shot { at: number; name: string; html: string }

/** Reads a `shot` message; anything malformed or too long is dropped. */
export function readShot(e: unknown): Shot | null {
  if (!isRecord(e) || e.type !== "shot") return null;
  if (typeof e.at !== "number" || !Number.isInteger(e.at) || e.at < 0 || e.at >= MAX_SCREENS) return null;
  if (typeof e.html !== "string" || !e.html || e.html.length > MAX_SHOT) return null;
  return { at: e.at, name: cleanName(e.name), html: e.html };
}

const nameKey = (s: string) => fieldWords(s.replace(/-/g, " "));

/** Where a plan says a screen is reached ("from the tabs", "the first tab"): the map shows that itself. */
const REACHED = /,\s+(?:(?:from|in|under|on)\s+)?the\s+(?:\w+\s+)?tabs?\.?$/i;

/** What a screen is for, from the app's plans (`screensOf`), matched by name. Empty when no plan names it. */
export function aboutScreen(name: string, planned: readonly { name: string; about: string }[]): string {
  const key = nameKey(name);
  const plan = planned.find((p) => nameKey(p.name) === key) ?? planned.find((p) => nameKey(p.name).split(" ").includes(key));
  return (plan?.about ?? "").replace(REACHED, "");
}

interface Named { name: string; about: string }

/**
 * The app's screens by the names on its tabs, which are the words the person sees ("This week", where the page only says
 * "week"). What each is for comes from the plan: by name, else by place when there are as many. Without tabs, as planned.
 */
export function screensSeen(planned: readonly Named[], names: readonly string[]): Named[] {
  if (names.length < 2) return [...planned];
  const inStep = planned.length === names.length;
  return names.map((name, i) => ({ name, about: aboutScreen(name, planned) || (inStep ? aboutScreen(planned[i]?.name ?? "", planned) : "") }));
}

/** One screen's records point at another's: a deal names its company. `word` is the field that does. */
export interface ScreenLink { from: number; to: number; word: string }

/**
 * How the screens belong together, from the lists the app keeps: a screen named after one list whose records link to another
 * list with a screen of its own. Only what the app declares, so the map never draws a line that is not there.
 */
export function screenLinks(names: readonly string[], html: string): ScreenLink[] {
  const tables: readonly TableSpec[] = surfacesOf(html).tables ?? [];
  const screenFor = (table: string): number => {
    const t = tables.find((x) => x.name === table);
    if (!t) return -1;
    const keys = [t.many, t.name, t.one].map(nameKey);
    return names.findIndex((n) => keys.includes(nameKey(n)));
  };
  const out: ScreenLink[] = [];
  for (const t of tables) {
    const from = screenFor(t.name);
    if (from < 0) continue;
    for (const f of t.fields) {
      const to = f.type === "link" && f.table ? screenFor(f.table) : -1;
      if (to < 0 || to === from || out.some((l) => (l.from === from && l.to === to) || (l.from === to && l.to === from))) continue;
      out.push({ from, to, word: fieldWords(f.name) });
    }
  }
  return out;
}

/**
 * The tabs of the app's own list of screens. Shared by both scripts, and run from its source text inside the frame, so it must
 * not close over anything. The list the prompt asks for (`.view-tabs`) comes first; an older app's first tab list otherwise.
 */
export function screenTabs(doc: Document, max: number): HTMLElement[] {
  const lists = Array.from(doc.querySelectorAll<HTMLElement>('[role="tablist"]')).filter((l) => !l.closest("dialog,[role=dialog]"));
  const list = lists.find((l) => l.classList.contains("view-tabs")) ?? lists[0];
  if (!list) return [];
  const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]')).filter((t) => !t.hidden && (t.textContent ?? "").trim() !== "");
  return tabs.length < 2 ? [] : tabs.slice(0, max);
}

/**
 * Serialised into the app on the stage (`buildAppDoc` with `views`). Posts `{type:"views", names, at}` when the page has
 * settled and whenever its tabs change, and opens a screen on `{type:"view", name}` by pressing the app's own tab, so the app
 * does whatever it does for a person. It adds nothing to the page. It must not close over anything.
 */
export function bootViews(win: Window, cfg: { channel: string; max: number; nameMax: number }, tabsOf: (doc: Document, max: number) => HTMLElement[]) {
  const doc = win.document;
  const nameOf = (t: HTMLElement) => (t.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, cfg.nameMax);
  let last = "";
  let queued = false;
  const tell = () => {
    queued = false;
    const tabs = tabsOf(doc, cfg.max);
    const said = JSON.stringify({ type: "views", names: tabs.map(nameOf), at: tabs.findIndex((t) => t.getAttribute("aria-selected") === "true") });
    if (said === last) return;
    last = said;
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: said }, "*"); } catch { /* detached */ }
  };
  const soon = () => { if (!queued) { queued = true; win.setTimeout(tell, 30); } };
  const start = () => {
    tell();
    const Obs = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
    if (Obs && doc.body) new Obs(soon).observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected", "hidden", "role"] });
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", () => win.setTimeout(start, 0)); else start();
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as Record<string, unknown> | null;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "view" || typeof d.name !== "string") return;
    const tab = tabsOf(doc, cfg.max).find((t) => nameOf(t) === d.name);
    if (tab && tab.getAttribute("aria-selected") !== "true") tab.click();
  });
}

/**
 * Serialised into a copy of the app out of sight (`buildAppDoc` with `shots`). Once the page has settled it opens each screen,
 * waits a moment for it to draw, and posts the page's markup; then `{type:"shots-done"}`. What a person would see in a field
 * or a drawing lives outside the markup, so it is written in first: values, ticks, choices and canvases. It must not close
 * over anything.
 */
export function bootShots(win: Window, cfg: { channel: string; max: number; nameMax: number; settle: number; wait: number }, tabsOf: (doc: Document, max: number) => HTMLElement[]) {
  const doc = win.document;
  const post = (m: Record<string, unknown>) => {
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ }
  };
  const look = (): string => {
    const root = doc.documentElement;
    const copy = root.cloneNode(true) as HTMLElement;
    const was = Array.from(root.querySelectorAll("input,textarea,select,canvas"));
    Array.from(copy.querySelectorAll("input,textarea,select,canvas")).forEach((el, i) => {
      const o = was[i];
      if (!o) return;
      const tag = o.tagName;
      if (tag === "TEXTAREA") el.textContent = (o as HTMLTextAreaElement).value;
      else if (tag === "SELECT") {
        Array.from((el as HTMLSelectElement).options).forEach((opt, k) => { if (k === (o as HTMLSelectElement).selectedIndex) opt.setAttribute("selected", ""); else opt.removeAttribute("selected"); });
      } else if (tag === "INPUT") {
        const f = o as HTMLInputElement;
        if (f.type === "checkbox" || f.type === "radio") { if (f.checked) el.setAttribute("checked", ""); else el.removeAttribute("checked"); }
        else if (f.type !== "password" && f.type !== "file") el.setAttribute("value", f.value);
      } else {
        try {
          const img = doc.createElement("img");
          img.src = (o as HTMLCanvasElement).toDataURL();
          img.setAttribute("style", `${el.getAttribute("style") ?? ""};width:${o.clientWidth}px;height:${o.clientHeight}px`);
          img.className = el.className.toString();
          el.replaceWith(img);
        } catch { /* an empty drawing */ }
      }
    });
    for (const el of Array.from(copy.querySelectorAll("script,noscript,template"))) el.remove();
    return `<!doctype html>${copy.outerHTML}`;
  };
  const nameOf = (t: HTMLElement) => (t.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, cfg.nameMax);
  const run = () => {
    const tabs = tabsOf(doc, cfg.max);
    if (!tabs.length) {
      post({ type: "shot", at: 0, name: "", html: look() });
      post({ type: "shots-done" });
      return;
    }
    const names = tabs.map(nameOf);
    const next = (i: number) => {
      if (i >= names.length) { post({ type: "shots-done" }); return; }
      // Read again each time: an app that draws its tabs anew has new buttons after every press.
      const tab = tabsOf(doc, cfg.max).find((t) => nameOf(t) === names[i]);
      if (!tab) { next(i + 1); return; }
      try { if (tab.getAttribute("aria-selected") !== "true") tab.click(); } catch { /* the app's own error: its page as it stands */ }
      win.setTimeout(() => { win.scrollTo?.(0, 0); post({ type: "shot", at: i, name: names[i], html: look() }); next(i + 1); }, cfg.wait);
    };
    next(0);
  };
  const begin = () => { win.setTimeout(run, cfg.settle); };
  if (doc.readyState === "complete") begin(); else win.addEventListener("load", begin);
}
