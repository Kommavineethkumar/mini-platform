// A short tour of a made app for someone who opens it for the first time (docs/design/builder-tour.md). Its maker writes the steps, or
// leaves them to the app: then they are worked out from the page as it stands, so an app nobody wrote a tour for has one too. A step
// may point at a part of the app. The part is looked for when its turn comes, among what this person has on the screen and can use:
// one that is hidden from them, turned off or no longer there is left out, and the count says how many steps are left for them.
//
// `tourKit`, `tourWay` and `bootTour` are serialised with `toString()`: they may not reference anything outside their own bodies.
// `tourWay` is in the page of every made app and only asks whether it is time. The tour is in a file of its own beside the page
// (`TOUR_FILE`), loaded when it is, so an app opens as fast as before.
// Pure: no DOM at module level, no Preact.
import { partWords } from "../pointAt";
import { pageLanguage, wordsFor } from "./language";
import { surfacesOf } from "./surfaces";
import { type TourWords, tourWords } from "./tourWords";
import type { Heard } from "../installedRuntime";

export type TourKind = "tab" | "button" | "field" | "heading";
/** A part of the app, by what a person reads on it. `tab` is the screen it is on, in an app with more than one. */
export interface TourPart { kind: TourKind; words: string; tab?: string }
export interface TourStep { title: string; text: string; at?: TourPart }
/** What the maker decided. No steps: the app works them out. `off`: nobody gets a tour. */
export interface Tour { off?: true; steps: TourStep[] }

export const TOUR_LIMITS = { steps: 6, title: 60, text: 200, words: 60 } as const;

const KINDS: readonly string[] = ["tab", "button", "field", "heading"];

const oneLine = (raw: unknown, most: number): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it takes out
  typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, most).trimEnd() : "";

export function tourPart(raw: unknown): TourPart | undefined {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const words = oneLine(o.words, TOUR_LIMITS.words), tab = oneLine(o.tab, TOUR_LIMITS.words);
  return words && typeof o.kind === "string" && KINDS.includes(o.kind) ? { kind: o.kind as TourKind, words, ...(tab ? { tab } : {}) } : undefined;
}

/** Steps from outside: a stored draft, a package, the preview's frame. A step with nothing to say is left out. */
export function tourSteps(raw: unknown): TourStep[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s: unknown) => {
    const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
    const title = oneLine(o.title, TOUR_LIMITS.title), text = oneLine(o.text, TOUR_LIMITS.text), at = tourPart(o.at);
    return title || text ? [{ title, text, ...(at ? { at } : {}) }] : [];
  }).slice(0, TOUR_LIMITS.steps);
}

/** A stored tour. Undefined when the maker decided nothing, which is a tour the app works out. */
export function reviveTour(raw: unknown): Tour | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as { off?: unknown; steps?: unknown };
  const steps = tourSteps(o.steps);
  return o.off === true ? { off: true, steps } : steps.length ? { steps } : undefined;
}

/** The same words but for the numbers in them: "Open (3)" is still "Open (5)". */
const plain = (s: string) => s.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
export const samePart = (a: TourPart | undefined, b: TourPart | undefined): boolean => a?.kind === b?.kind && plain(a?.words ?? "") === plain(b?.words ?? "");

/** Whether the app's own page still has these words anywhere. A part without them is gone, so nobody is shown its step. */
export const stillWritten = (html: string, part: TourPart): boolean => {
  const page = plain(html.replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/<\/?(?:b|i|em|strong|span)\b[^>]*>/gi, ""));
  return plain(part.words).replace(/…$/, "").split("#").every((bit) => page.includes(bit.trim()));
};

/** The tour's file in the package, beside the page. Mini tells by it that an app has a tour (crates/mini-host/src/apps.rs). */
export const TOUR_FILE = "tour.js";
export const TOUR_NAME = "__mbTour";
/** Where the page keeps that this person had the tour. Outside `ls:` and `tb:`, so the app never sees it. */
export const TOUR_KEY = "mn:tour";

/** What the app says of itself, for a tour nobody wrote. `many`: what its one list is of. */
export interface TourAbout { name: string; about: string; many?: string; /** What the tour says, in an app that is not in English. */ own?: TourWords }
export interface TourConfig extends TourAbout { steps: TourStep[] }

/** `page`: the app's own page, as `sanitize` leaves it. */
export function tourAboutOf(draft: { name: string; description: string; app?: { header: { description?: string } } }, page: string): TourAbout {
  const tables = surfacesOf(page).tables ?? [];
  const own = tourWords(wordsFor(pageLanguage(page)));
  const about = (draft.app?.header.description || draft.description).replace(/\s+/g, " ").trim();
  return { name: draft.name.trim() || "this app", about: about.length > TOUR_LIMITS.text ? "" : about, ...(tables.length === 1 && tables[0] ? { many: tables[0].many } : {}), ...(own ? { own } : {}) };
}

/** The tour, as the text of `TOUR_FILE`. */
export const tourSource = (cfg: TourConfig): string =>
  `// Mini's own: a short tour of the app for someone new to it.\nwindow.${TOUR_NAME}=(${tourKit.toString()})(window,(${partWords.toString()}),${JSON.stringify(cfg)});\n`;

export interface TourWayConfig { file: string; name: string; key: string; /** The app may keep things for this person, so what they have seen too. */ kept: boolean }
/** Serialised into every made app's page: whether it is time for the tour, and the tour's file when it is. */
export function tourWay(win: Window & typeof globalThis, cfg: TourWayConfig, cap: (op: string, args: Record<string, unknown>) => Promise<unknown>, heard: Heard): void {
  const doc = win.document;
  const tours = win as unknown as Record<string, { run(o: { asked: boolean; end(): void }): unknown } | undefined>;
  const keep = (value: string) => { if (cfg.kept) void cap("set", { key: cfg.key, value }).catch(() => undefined); };
  let up = false;
  const load = () => new Promise<void>((done) => {
    if (tours[cfg.name]) return done();
    const script = doc.createElement("script");
    script.src = cfg.file;
    script.onload = script.onerror = () => { script.remove(); done(); };
    doc.head.append(script);
  });
  /** The app has drawn itself and is quiet for a moment, or has had long enough. */
  const settled = () => new Promise<void>((done) => {
    const from = Date.now();
    let quiet = win.setTimeout(finish, 500);
    const watch = new win.MutationObserver(() => {
      if (Date.now() - from > 4000) return;
      win.clearTimeout(quiet);
      quiet = win.setTimeout(finish, 500);
    });
    function finish() { watch.disconnect(); done(); }
    watch.observe(doc.documentElement, { childList: true, subtree: true, attributes: true });
  });
  const show = async (asked: boolean) => {
    if (up) return;
    up = true;
    try {
      if (doc.readyState === "loading") await new Promise((r) => doc.addEventListener("DOMContentLoaded", r, { once: true }));
      // Until it is over they have not had it: one who leaves before then gets it the next time.
      if (!asked) { keep("later"); await settled(); }
      await load();
      const tour = tours[cfg.name];
      // The page with a person's own work gives way for as long as it lasts (yours.ts).
      const says = (up: boolean) => doc.dispatchEvent(new win.CustomEvent("mini-tour", { detail: up }));
      if (tour) {
        says(true);
        await new Promise<void>((end) => tour.run({ asked, end }));
        says(false);
      }
      if (tour) keep("seen");
    } finally {
      up = false;
    }
  };
  // "Show me around" opens the view with the time of that press. An old press, as in a tab that Mini opens again, asks nothing.
  const asked = (params: Record<string, unknown>) => typeof params.tour === "number" && Math.abs(Date.now() - params.tour) <= 120_000;
  const first = async (busy: boolean) => {
    if (cfg.kept) {
      // Asked before the app's own script has read what it keeps, so what it saves on a first start does not make a new person look like an old one.
      const [had, any] = (await Promise.all([cap("get", { key: cfg.key }), cap("getPrefix", { prefix: "", limit: 1 })])) as [{ value?: unknown } | null, { entries?: unknown[] } | null];
      if (had?.value !== "later" && (had?.value || any?.entries?.length)) return;
      if (busy) return keep("later");
    } else if (busy) return;
    await show(false);
  };
  const of = (it: unknown) => (it && typeof it === "object" ? it : {}) as Record<string, unknown>;
  // `newcomer`: Mini opened an app that somebody else shared.
  heard.init?.push((m) => {
    const view = of(m.view), params = of(view.params);
    if (asked(params)) return void show(true);
    // Opened at one record: they came for that, so the tour waits for the next time.
    if (view.newcomer === true && view.resume !== true) void first(["shareRecords", "sharedItem", "intent", "record"].some((k) => params[k])).catch(() => undefined);
  });
  heard.command?.push((m) => { if (m.name === "view.params" && asked(of(m.args))) void show(true); });
}

/**
 * The tour itself. `run` shows it and calls `end` once it is over, however it ended. In Builder's preview (`step`, `lost`) the maker
 * goes to any step, and is told where it stands. `parts` and `suggest` are what the page has to point at, and a tour made of it.
 */
export function tourKit(win: Window & typeof globalThis, wordsOf: (el: Element) => string | null, cfg: TourConfig) {
  const doc = win.document;
  const say = (en: string, ...of: Array<string | number>) => (cfg.own?.said[en] ?? en).replace(/\{(\d)\}/g, (_, n) => String(of[+n]));
  const AGAIN = say("To see this again, open the Command bar and type “Show me around”.");
  /** A word of these begins with one the app's language has for something. Chinese and Japanese put no spaces between words. */
  const has = (words: string, own: readonly string[] | undefined) =>
    !!own?.some((w) => new RegExp(`(?:^|[^\\p{L}\\p{M}])${w}`, "u").test(words.toLowerCase()) || (w.length > 1 && /[\u3040-\u30ff\u4e00-\u9fff]/.test(w) && words.includes(w)));
  const same = (s: string) => s.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const PARTS = "h1,h2,h3,button,input,textarea,select,[role=tab]";
  const LAYER = "dialog,[role=dialog],[role=alertdialog]";
  const seen = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    const check = (el as { checkVisibility?: (o: object) => boolean }).checkVisibility;
    return check ? check.call(el, { opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true }) : win.getComputedStyle(el).visibility !== "hidden";
  };
  const kindOf = (el: Element): TourKind => (el.getAttribute("role") === "tab" ? "tab" : /^H\d$/.test(el.tagName) ? "heading" : el.tagName === "BUTTON" || /^(button|submit)$/i.test(el.getAttribute("type") ?? "") ? "button" : "field");
  const nameOf = (el: Element) => (el.getAttribute("role") === "tab" ? text(el).slice(0, 60) : wordsOf(el)) ?? "";
  /** On this person's screen, and theirs to use: a part that Mini or the app hid or turned off for them is no part of their tour. */
  const usable = (el: Element): boolean =>
    seen(el) && !el.closest(`${LAYER},[inert],[aria-hidden=true],[aria-disabled=true]`) && !(kindOf(el) !== "heading" && (el.matches(":disabled") || (kindOf(el) === "field" && el.hasAttribute("readonly"))));
  const all = () => (doc.body ? Array.from(doc.body.querySelectorAll(PARTS)) : []).filter(usable);
  const tabs = () => all().filter((el) => kindOf(el) === "tab") as HTMLElement[];
  const openTab = () => tabs().find((t) => t.getAttribute("aria-selected") === "true");
  const find = (at: TourPart): Element | undefined => all().find((el) => kindOf(el) === at.kind && same(nameOf(el)) === same(at.words));
  /** The tab that leads to a part on another screen. */
  const wayTo = (at: TourPart): HTMLElement | undefined => {
    const tab = at.tab ? tabs().find((t) => same(nameOf(t)) === same(at.tab ?? "")) : undefined;
    return tab && tab.getAttribute("aria-selected") !== "true" ? tab : undefined;
  };

  const parts = (): TourPart[] => {
    const out: TourPart[] = [], tab = openTab();
    for (const el of all()) {
      // A record's own name is not a part of the app: other people have other records.
      if (el.closest("[data-id],[data-mini-open],tbody tr,.item")) continue;
      const kind = kindOf(el), words = nameOf(el);
      if (!words || out.some((p) => p.kind === kind && same(p.words) === same(words))) continue;
      out.push({ kind, words, ...(tab && kind !== "tab" ? { tab: nameOf(tab) } : {}) });
      if (out.length === 60) break;
    }
    return out;
  };

  /** True of any app, and said only of what is there: no step says what a button does beyond its own words. */
  const suggest = (): TourStep[] => {
    const here = parts(), out: TourStep[] = [];
    const only = ({ tab: _, ...p }: TourPart): TourPart => p;
    const screens = here.filter((p) => p.kind === "tab").map((p) => p.words);
    if (screens.length > 1) {
      const some = screens.slice(0, 3).map((s) => `“${s}”`);
      out.push({ title: say("Its screens"), text: screens.length > 3 ? say("Change between {0} and more here.", some.join(", ")) : say("Change between {0} and {1} here.", some.slice(0, -1).join(", "), some[some.length - 1] ?? ""), at: { kind: "tab", words: screens[0] ?? "" } });
    }
    const add = here.find((p) => p.kind === "button" && (/^\+?\s*(new|add|create|log|plan|book|request)\b.*\w/i.test(p.words) || has(p.words, cfg.own?.add)) && p.words.length < 40);
    if (add) out.push({ title: add.words.replace(/^\+\s*/, ""), text: say("Start here when you have something to add."), at: only(add) });
    const search = all().find((el) => kindOf(el) === "field" && (el.getAttribute("type") === "search" || /\b(search|find)\b/i.test(nameOf(el)) || has(nameOf(el), cfg.own?.find)));
    if (search) out.push({ title: say("Find something"), text: say("Type a few letters here to see only what matches."), at: { kind: "field", words: nameOf(search) } });
    const list = cfg.many ? here.find((p) => p.kind === "heading" && same(p.words).includes(same(cfg.many ?? ""))) : undefined;
    if (list) out.push({ title: list.words, text: say("The {0} are kept here.", (cfg.own ? list.words : cfg.many) ?? ""), at: only(list) });
    if (cfg.about) out.unshift({ title: say("Welcome to {0}", cfg.name).slice(0, 60), text: cfg.about });
    return out.slice(0, 5);
  };

  const CSS = [
    ":host{all:initial}",
    "*{box-sizing:border-box}[hidden]{display:none!important}",
    "@media print{:host{display:none!important}}",
    // Only a drawing: the app under it is there to be used.
    ".ring,.dim{position:fixed;pointer-events:none;z-index:2147483640}", // style-ok: over all that the app draws, whatever it uses
    ".dim{inset:0;background:rgb(0 0 0/.16)}", // style-ok: dims the app alike in its light and its dark look
    ".ring{border-radius:var(--r-lg,10px);box-shadow:0 0 0 2px var(--accent,Highlight),0 0 0 6px color-mix(in srgb,var(--accent,Highlight) 24%,transparent),0 0 0 200vmax rgb(0 0 0/.16)}", // style-ok: as above
    ".card,.note{position:fixed;z-index:2147483641;border:1px solid var(--border,var(--hair,currentColor));border-radius:var(--r-2xl,16px);background:var(--card,Canvas);color:var(--text,CanvasText);box-shadow:var(--pop-shadow,0 8px 30px rgb(0 0 0/.18));font:400 var(--fs-title,calc(14px*var(--text-scale,1)))/1.5 var(--font-ui,system-ui,sans-serif)}", // style-ok: over the ring
    `.card{width:min(${cfg.own ? 368 : 320}px,calc(100vw - 24px));padding:var(--sp-4,16px);display:grid;gap:var(--sp-3,12px)}`, // room for longer words than the English ones
    "h2{margin:0;font-size:var(--fs-head,calc(16px*var(--text-scale,1)));font-weight:600;line-height:1.3;overflow-wrap:anywhere}",
    "p{margin:var(--sp-1,4px) 0 0;overflow-wrap:anywhere}",
    ".again{color:var(--muted,inherit);font-size:var(--fs-sm,calc(13px*var(--text-scale,1)))}",
    ".row{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:var(--sp-2,8px)}",
    ".count{flex:1 0 auto;color:var(--muted,inherit);font-size:var(--fs-sm,calc(13px*var(--text-scale,1)));font-variant-numeric:tabular-nums}",
    "button{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:34px;padding:0 var(--sp-3,12px);border:1px solid transparent;border-radius:var(--r-lg,10px);background:transparent}",
    "button:hover{background:color-mix(in srgb,var(--text,CanvasText) 6%,transparent)}",
    "button.go{background:var(--accent,Highlight);color:var(--on-accent,HighlightText)}button.go:hover{filter:brightness(1.06)}",
    "button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
    ".note{inset:auto 12px 12px;margin:0 auto;width:fit-content;max-width:min(460px,calc(100vw - 24px));padding:var(--sp-2,8px) var(--sp-4,16px);font-size:var(--fs-sm,calc(13px*var(--text-scale,1)))}",
    ".note:empty{display:none}",
    "@media (pointer:coarse){button{min-height:44px}}",
    "@media (prefers-reduced-motion:no-preference){.ring{transition:left var(--dur-enter,.17s) ease-out,top var(--dur-enter,.17s) ease-out,width var(--dur-enter,.17s) ease-out,height var(--dur-enter,.17s) ease-out}.card{animation:in var(--dur-enter,.17s) ease-out}@keyframes in{from{opacity:0}}}",
  ].join("\n");

  interface Run {
    asked: boolean;
    end(): void;
    /** Only in Builder: other steps than the app's, the one to begin at, and whom to tell which one shows (`missing`: its part is not there). */
    steps?: TourStep[];
    from?: number;
    step?(at: number, missing: boolean): void;
  }
  const run = (o: Run) => {
    const maker = !!o.step;
    const steps = o.steps ?? (cfg.steps.length ? cfg.steps : suggest());
    // The last words of the one before may still be up.
    for (const old of doc.querySelectorAll("mini-tour")) old.remove();
    const holder = doc.createElement("mini-tour"), root = holder.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><div class="dim" hidden></div><div class="ring" hidden></div><div class="card" role="dialog" aria-labelledby="t" aria-describedby="p" hidden><div aria-live="polite"><h2 id="t" dir="auto"></h2><p id="p" dir="auto"></p><p class="again" hidden>${AGAIN}</p></div><div class="row"><span class="count"></span><button type="button" class="skip">${say("Skip")}</button><button type="button" class="back">${say("Back")}</button><button type="button" class="go">${say("Next")}</button></div></div><div class="note" role="status"></div>`;
    const get = <T extends HTMLElement>(q: string) => root.querySelector(q) as T;
    const dim = get(".dim"), ring = get(".ring"), card = get(".card"), note = get(".note"), next = get<HTMLButtonElement>(".go"), back = get<HTMLButtonElement>(".back"), skip = get<HTMLButtonElement>(".skip");
    const came = doc.activeElement as HTMLElement | null, tabFirst = openTab() ? nameOf(openTab() as Element) : "";
    const gone = new Set<number>();
    let at = -1, shownAt = -1, part: Element | undefined, turn = 0, missing = 0, over = false, due = 0;

    const can = (k: number): boolean => {
      const s = steps[k];
      return !!s && !gone.has(k) && (!s.at || !!find(s.at) || !!wayTo(s.at));
    };
    const mine = () => steps.map((_, k) => k).filter(can);
    /** The tour waits behind a window of the app's own, and while Mini asks whether to open the records a teammate shares
     *  (sdk/js/src/teamBar.ts): what this person can do in the app hangs on their answer. */
    const covered = () => Array.from(doc.querySelectorAll(`dialog[open],[aria-modal=true]${o.asked ? "" : ",[data-mini-team-bar] [data-key='Open the shared records']"}`)).some(seen);
    const place = () => {
      const s = steps[at];
      if (!s || over) return;
      const away = covered(), back = card.hidden && !away && at === shownAt;
      card.hidden = away;
      ring.hidden = away || !part;
      dim.hidden = away || !!part;
      if (away) return;
      // The app's own colour, which it gives its page and not the document.
      const page = win.getComputedStyle(doc.body);
      for (const name of ["--accent", "--on-accent"]) { const own = page.getPropertyValue(name).trim(); if (own) holder.style.setProperty(name, own); }
      const W = win.innerWidth, H = win.innerHeight, c = card.getBoundingClientRect(), gap = 14;
      let x = (W - c.width) / 2, y = (H - c.height) / 2;
      if (part) {
        const r = part.getBoundingClientRect(), left = Math.max(4, r.left - 5), top = Math.max(4, r.top - 5), right = Math.min(W - 4, r.right + 5), bottom = Math.min(H - 4, r.bottom + 5);
        ring.style.cssText = `left:${left}px;top:${top}px;width:${Math.max(0, right - left)}px;height:${Math.max(0, bottom - top)}px`;
        x = left;
        y = bottom + gap + c.height <= H - 12 ? bottom + gap : top - gap - c.height >= 12 ? top - gap - c.height : top > H / 2 ? 12 : H - c.height - 12;
      }
      card.style.left = `${Math.max(12, Math.min(x, W - c.width - 12))}px`;
      card.style.top = `${Math.max(12, y)}px`;
      // It waited: the keyboard goes on from here, unless the person is somewhere else by now.
      if (back && !maker && (!doc.activeElement || doc.activeElement === doc.body || !!doc.activeElement.closest("[data-mini-team-bar]"))) next.focus({ preventScroll: true });
      shownAt = at;
    };
    const write = () => {
      const s = steps[at];
      if (!s) return;
      const left = maker ? steps.map((_, n) => n) : mine(), i = left.indexOf(at), last = i === left.length - 1;
      const put = (q: string, words: string) => { const el = get(q); if (el.textContent !== words) el.textContent = words; el.hidden = !words; };
      put("h2", s.title);
      put("#p", s.text);
      get(".again").hidden = !last;
      put(".count", left.length > 1 ? say("{0} of {1}", i + 1, left.length) : "");
      get(".count").hidden = false;
      back.hidden = i < 1;
      skip.hidden = last;
      next.textContent = last ? say("Got it") : say("Next");
    };
    const wait = (ms: number) => new Promise((r) => win.setTimeout(r, ms));
    const show = async (k: number): Promise<boolean> => {
      const s = steps[k], mark = turn;
      if (!s) return false;
      let el = s.at && find(s.at);
      if (s.at && !el) {
        wayTo(s.at)?.click();
        for (let n = 0; n < 12 && !el; n++) {
          await wait(60);
          if (mark !== turn || over) return true;
          el = find(s.at);
        }
        if (!el) return false;
      }
      at = k;
      part = el;
      missing = 0;
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > win.innerHeight || r.left < 0 || r.right > win.innerWidth) el.scrollIntoView?.({ block: "center", inline: "nearest" });
      }
      card.hidden = false;
      write();
      place();
      o.step?.(k, false);
      return true;
    };
    const go = async (k: number, by: 1 | -1) => {
      const mark = ++turn;
      for (; k >= 0 && k < steps.length; k += by) {
        if (!can(k)) continue;
        if (await show(k)) return;
        if (mark !== turn) return;
        gone.add(k);
      }
      if (by < 0 && at >= 0) return void go(at, 1);
      finish(at < 0 && o.asked ? say("There is nothing to point at on this screen.") : "");
    };
    const finish = (words: string) => {
      if (over) return;
      over = true;
      turn++;
      watch.disconnect();
      win.removeEventListener("scroll", soon, true);
      win.removeEventListener("resize", soon);
      doc.removeEventListener("keydown", key);
      const inside = doc.activeElement === holder;
      for (const el of [card, ring, dim]) el.hidden = true;
      if (!maker) {
        // Back to the screen they began on, and the keyboard to where it was.
        const tab = tabFirst ? tabs().find((t) => nameOf(t) === tabFirst) : undefined;
        if (tab && tab !== openTab()) tab.click();
        const to = came?.isConnected && came !== doc.body ? came : (part as HTMLElement | undefined);
        if (inside && to && seen(to) && kindOf(to) !== "heading") to.focus?.({ preventScroll: true });
      }
      if (words && !maker) {
        note.textContent = words;
        // An app's own message, with its Undo, comes up in the same place.
        const room = new win.MutationObserver(() => { if (doc.querySelector(".toast[data-open]")) away(); });
        const away = () => { room.disconnect(); holder.remove(); };
        room.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-open"] });
        win.setTimeout(away, 8000);
      } else holder.remove();
      o.end();
    };
    const look = () => {
      due = 0;
      const s = steps[at];
      if (over || !s) return;
      if (s.at) {
        const now = find(s.at);
        if (now) { part = now; missing = 0; }
        else if (!covered()) {
          // The app may only be drawing itself again. A part that stays away was one they no longer have.
          missing ||= Date.now();
          if (Date.now() - missing > 600) {
            if (maker) { card.hidden = ring.hidden = true; o.step?.(at, true); return; }
            return void go(at + 1, 1);
          }
          win.setTimeout(soon, 200);
          return;
        }
      }
      write();
      place();
    };
    function soon() { if (!due) due = win.setTimeout(look, 30); }
    function key(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || card.hidden || maker) return;
      e.preventDefault();
      finish(skip.hidden ? "" : AGAIN);
    }
    const watch = new win.MutationObserver(soon);
    const step = (by: 1 | -1) => {
      const left = mine(), to = left[left.indexOf(at) + by];
      if (to === undefined) return by > 0 ? finish("") : undefined;
      void go(to, by);
    };
    next.addEventListener("click", () => step(1));
    back.addEventListener("click", () => { step(-1); next.focus({ preventScroll: true }); });
    skip.addEventListener("click", () => finish(AGAIN));
    doc.documentElement.append(holder);
    watch.observe(doc.body, { childList: true, subtree: true, attributes: true, characterData: true });
    win.addEventListener("scroll", soon, { capture: true, passive: true });
    win.addEventListener("resize", soon, { passive: true });
    doc.addEventListener("keydown", key);

    /** To one step, and only that one: what the maker chose. */
    const only = async (k: number) => {
      const mark = ++turn;
      gone.clear();
      if (await show(k) || mark !== turn) return;
      at = -1;
      card.hidden = ring.hidden = dim.hidden = true;
      o.step?.(k, true);
    };
    if (maker) void only(o.from ?? 0);
    else void go(0, 1).then(() => {
      // A person who is typing already is not taken away from it.
      const on = doc.activeElement;
      if (!over && !card.hidden && (o.asked || !on?.matches("input,textarea,select,[contenteditable]"))) next.focus({ preventScroll: true });
    });
    return { go: only, close: () => finish("") };
  };
  return { parts, suggest, run };
}

/**
 * Serialised into the preview beside the maker's steps (ui/TourEditor.tsx). It tells Builder what there is to point at and a tour
 * made of it, and shows the maker's steps in the app itself, the way a new person gets them.
 */
export function bootTour(win: Window & typeof globalThis, cfg: { channel: string }, kit: ReturnType<typeof tourKit>): void {
  const doc = win.document;
  const tell = (what: object) => { try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(what) }, "*"); } catch { /* detached */ } };
  let running: { go(k: number): Promise<void>; close(): void } | null = null, last = "", due = 0;
  const look = () => {
    due = 0;
    const said = JSON.stringify(kit.parts());
    if (said === last) return;
    last = said;
    tell({ type: "tour-parts", parts: JSON.parse(said), suggest: kit.suggest() });
  };
  const start = () => {
    look();
    new win.MutationObserver(() => { if (!due) due = win.setTimeout(look, 150); }).observe(doc.body, { childList: true, subtree: true, attributes: true });
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", () => win.setTimeout(start, 150), { once: true });
  else win.setTimeout(start, 150);
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { mini_preview_cmd?: unknown; channel?: unknown; type?: unknown; steps?: TourStep[]; at?: unknown } | null;
    if (e.source !== win.parent || d?.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "tour-show" || !Array.isArray(d.steps)) return;
    const from = typeof d.at === "number" ? d.at : 0;
    running?.close();
    running = d.steps.length ? kit.run({ asked: true, steps: d.steps, from, step: (at, missing) => tell({ type: "tour-at", at, missing }), end: () => tell({ type: "tour-end" }) }) : null;
  });
}
