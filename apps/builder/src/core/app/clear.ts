// Does the app say what is going on when there is nothing to show (docs/design/builder-clear-screens.md): on the first day, when a
// search finds nothing, while a website or the AI model is slow, when it cannot be reached, and for somebody who may only look? The
// smoke run (smoke.ts) opens the app in each of those situations, in frames of their own and at the same time, and compares what is on
// the page before and after. A failed save is not one of them: Mini's own line says it in every app (saving.ts).
//
// What is found goes the way of the look with a keyboard and a screen reader (ease.ts): warnings, put right before the app is handed
// over, in the same short turn of the model (easeFix.ts), and kept only when the app works as before and less is wrong.
//
// It goes by what appears and what goes, and by whether a button is there, so it holds for an app in any language. Only two things are
// read as words: what no person should ever see ("undefined"), and an English "yet" where a search found nothing.
//
// Like the smoke run it is a quality signal and not a security gate: the report comes from the app's own realm.
import type { EaseFinding } from "./ease";

export const CLEAR_PASS = "Empty, waiting and failed screens";
/** The kinds of finding, the ones that leave a person stuck first. */
export const CLEAR_KINDS = ["failed", "wait", "raw", "blank", "none", "wrong", "again", "start", "barred"] as const;
export type ClearKind = (typeof CLEAR_KINDS)[number];
/** How much each counts (easeFix.ts): 3 leaves a person stuck, 2 is in the way. */
export const CLEAR_WEIGHT: Readonly<Record<ClearKind, number>> = { failed: 3, wait: 2, raw: 3, blank: 3, none: 2, wrong: 2, again: 2, start: 3, barred: 2 };
/** The situations: nothing in it, a search with its sample records, what it asks of others is slow and then fails, and look only. */
export const CLEAR_PARTS = ["fresh", "search", "slow", "look"] as const;
export type ClearPart = (typeof CLEAR_PARTS)[number];
/** `known`: the words on its screens with its sample records in it, for the look at the same screens with nothing in them. */
export type ClearMode = { kind: "clear"; part: ClearPart; known?: readonly string[] };

export interface ClearConfig {
  channel: string;
  part: ClearPart;
  known: readonly string[];
  opens: string;
  settleMs: number;
  stepMs: number;
  /** Longest it waits for the page to show something. */
  showMs: number;
  screens: number;
  /** Most buttons pressed to make the app ask a website, or ask again. */
  presses: number;
  budgetMs: number;
}
export const CLEAR_LIMITS = { screens: 8, presses: 8, budgetMs: 7000 } as const;

/** Most words handed from one frame to the next, and how long one may be. */
export const MAX_KNOWN = 400;
export const MAX_KNOWN_CHARS = 120;

export const isClear = (kind: string): kind is ClearKind => (CLEAR_KINDS as readonly string[]).includes(kind);

/** The situations worth a frame: a website or the AI model only when the app asks one, look only when it keeps records. */
export const clearParts = (html: string): ClearPart[] =>
  CLEAR_PARTS.filter((p) => (p === "slow" ? /\bmini\s*\.\s*(?:fetch|ask)\s*\(/.test(html) : p === "look" ? /\bmini\s*\.\s*table\s*\(/.test(html) : p === "search" ? /<input\b|createElement|miniEl|finder\s*\(/i.test(html) : true));

/** What the app asks for by itself as it opens has no button to name it by. */
export const AS_IT_OPENS = "what it gets from outside as it opens";
const q = (s: string) => (s === AS_IT_OPENS ? s : `"${s}"`);
/** One finding for whoever repairs the app: what is wrong, where, and what puts it right. */
export function clearMessage(f: EaseFinding): string {
  const at = f.where ? ` (${f.where})` : "";
  switch (f.kind as ClearKind) {
    case "failed": return `When ${q(f.what)}${at} cannot get its answer, ${f.note || "nothing says so"}. Put one line where the answer would be, with the message of the error it caught, and a "Try again" button. Take the waiting words away.`;
    case "wait": return `While ${q(f.what)}${at} waits for its answer, nothing says so. Show a short line where the answer will be, such as "Getting the prices…", with aria-busy="true", and disable the button that asked.`;
    case "raw": return `${q(f.what)}${at} is on the page: a word of the code, not of the person. ${f.note ? `It shows ${f.note}. ` : ""}Show plain words, or nothing, when there is no value.`;
    case "blank": return `The screen${at} says nothing while ${q(f.what)} is empty. Show an empty state there: a heading with what will be here, and one line on how it gets here.`;
    case "none": return `A search that finds nothing${at} leaves an empty space. Say it there: "Nothing matches" with the words that were typed, and a "Show all" button that clears the search.`;
    case "wrong": return `A search that finds nothing${at} shows ${q(f.what)}, the words for an app with nothing in it. Keep those for when there are no records at all. For a search, say that nothing matches, with a "Show all" button.`;
    case "again": return `After ${q(f.what)}${at} failed, there is no way to try again but to open the app anew. Put a "Try again" button beside the message, which runs the same function.`;
    case "start": return `With nothing in it, the first screen offers no way to begin. Put one button in the empty state that adds the first one.`;
    case "barred": return `Somebody who may only look can still press ${q(f.what)}${at} and fill in a form that will not be saved. Put data-mini-needs="add TABLE" on that button, with the name of the table.`;
  }
}
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const SAID: Readonly<Record<ClearPart, string>> = { fresh: "with nothing in it", search: "with a search that finds nothing", slow: "with a slow website and no connection", look: "as somebody who may only look" };
/** One line for the list of checks. */
export function clearLine(findings: readonly EaseFinding[], parts: readonly ClearPart[]): string {
  const did = `Opened it ${parts.map((p) => SAID[p]).join(", ").replace(/, ([^,]*)$/, " and $1")}.`;
  if (findings.length === 0) return `${did} It says what is going on each time, and what to do next.`;
  return `${did} ${count(findings.length, "thing")} to put right. ${findings.slice(0, 4).map(clearMessage).join(" ")}`;
}

/** The script of one frame, called with the window. `tabsOf` is screens.ts `screenTabs`, as source. */
export const clearScript = (cfg: ClearConfig, tabsOf: string): string => `function(w){(${clearInFrame.toString()})(w,${JSON.stringify(cfg)},(${tabsOf}))}`;

/** Serialised into the frame: runs in the app's realm, after the runtime and before the app's script. It uses nothing from this module. */
function clearInFrame(win: Window & typeof globalThis, cfg: ClearConfig, tabsOf: (doc: Document, max: number) => HTMLElement[]) {
  const doc = win.document;
  win.confirm = () => false;
  win.alert = () => undefined;
  win.prompt = () => null;
  win.print = () => undefined;
  const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const wait = (ms: number) => new Promise<void>((done) => { win.setTimeout(done, ms); });
  const css = (el: Element) => win.getComputedStyle(el);
  const shown = (el: Element) => {
    if (!el.isConnected || el.closest("[data-mini-jobs], [data-mini-sample-note], dialog:not([open])")) return false;
    for (let n: Element | null = el; n; n = n.parentElement) if ((n as HTMLElement).hidden || css(n).display === "none" || Number.parseFloat(css(n).opacity || "1") === 0) return false;
    return css(el).visibility !== "hidden";
  };
  type Found = { kind: string; what: string; where: string; tag: string; note?: string };
  const found = new Map<string, Found>();
  const tagOf = (el: Element | null | undefined) => (el ? ((el.cloneNode(false) as Element).outerHTML ?? "").replace(/<\/[^>]*>$/, "").slice(0, 240) : "");
  const add = (kind: string, what: string, where: string, el?: Element | null, note?: string) => {
    const key = `${kind}|${where}`;
    if (!found.has(key)) found.set(key, { kind, what: tidy(what).slice(0, 60), where, tag: tagOf(el), ...(note ? { note } : {}) });
  };
  const began = Date.now();
  const late = () => Date.now() - began > cfg.budgetMs;
  let screens = 0, presses = 0;
  const met = new Set<string>();

  // ---- what is on the page ----
  const CONTROL = "button, a, input, select, textarea, label, option, [role=button], [role=tab], [role=switch]";
  const ASIDE = "script, style, template, noscript, nav, [role=tablist], [role=navigation], svg, canvas";
  const area = (): Element => Array.from(doc.querySelectorAll("dialog[open]")).pop() ?? doc.body;
  /** The words on show, each with the part it stands in. `controls`: those of buttons and fields too. */
  const words = (root: Element, controls = false): Map<string, Element> => {
    const out = new Map<string, Element>();
    const read = (el: Element) => {
      if (el.matches(ASIDE) || (!controls && el.matches(CONTROL)) || (el as HTMLElement).hidden || css(el).display === "none" || css(el).visibility === "hidden" || el.matches("dialog:not([open])") || el.hasAttribute("data-mini-sample-note")) return;
      const own = tidy(Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" "));
      if (own) out.set(own, el);
      for (const kid of Array.from(el.children)) read(kid);
    };
    read(root);
    return out;
  };
  /** The words of the screen that is open, each with its screen in front. */
  const onScreen = (where: string) => Array.from(words(doc.querySelector("main") ?? doc.body).keys()).map((t) => `${where}|${t}`.slice(0, 120));
  /** Something a person can read, not a figure: at least two letters in a row. */
  const says = (s: string) => /\p{L}{2}/u.test(s);
  const added = (now: Map<string, Element>, was: Map<string, Element>) => Array.from(now).filter(([t]) => !was.has(t));
  const same = (a: Map<string, Element>, b: Map<string, Element>) => a.size === b.size && Array.from(a.keys()).every((t) => b.has(t));
  const enabled = (el: Element) => !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true" && !el.closest("[inert], fieldset[disabled]");
  const buttons = (root: Element) => Array.from(root.querySelectorAll<HTMLElement>("button, input[type=submit], input[type=button], [role=button], a[href]")).filter((el) => shown(el) && enabled(el) && !el.closest("[role=tablist], nav"));
  const fields = (root: Element) => Array.from(root.querySelectorAll<HTMLInputElement>("input, textarea")).filter((el) => shown(el) && enabled(el) && !el.readOnly && !/^(?:hidden|button|submit|reset|image|checkbox|radio|file|range|color)$/.test(el.type));
  const isSearch = (el: HTMLInputElement) => el.type === "search" || Boolean(el.closest("[role=search]")) || /\b(?:search|find|filter)\b/i.test([el.getAttribute("aria-label"), el.placeholder, el.id, el.name].join(" "));
  const until = async (done: () => boolean) => { for (const start = Date.now(); !done() && Date.now() - start < cfg.showMs;) await wait(20); };

  // ---- words of the code ----
  const RAW = /(?:^|[\s:("',£$€])(undefined|null|NaN|\[object \w+\]|Invalid Date|(?:Type|Reference|Syntax|Range)Error|Failed to fetch|NetworkError)(?=$|[\s:,.!?)"'%])/;
  const raw = (where: string) => {
    for (const [text, el] of words(area(), true)) {
      const hit = RAW.exec(text)?.[1];
      if (hit && !el.closest("code, pre, textarea, kbd, [contenteditable]") && !(hit === "null" && /\bnull \w{3,}/.test(text))) add("raw", hit, where, el, text.length > hit.length ? `"${text.slice(0, 80)}"` : undefined);
    }
  };

  // ---- each screen ----
  const nameOf = (t: Element) => tidy(t.textContent).slice(0, 40);
  const each = async (look: (where: string, first: boolean) => Promise<void> | void) => {
    const names = tabsOf(doc, cfg.screens).map(nameOf);
    for (const [i, name] of (names.length ? names : [""]).entries()) {
      if (late()) return;
      const tab = name ? tabsOf(doc, cfg.screens).find((t) => nameOf(t) === name) : undefined;
      if (tab && tab.getAttribute("aria-selected") !== "true") { tab.click(); await wait(cfg.stepMs * 2); }
      screens += 1;
      await look(i === 0 ? "" : `on ${name}`, i === 0);
    }
  };

  const LISTS = "ul, ol, tbody, .list, .grid, .cards, .items, .rows, .table";
  const fresh = () => each((where, first) => {
    raw(where);
    const root = doc.querySelector("main") ?? doc.body;
    // Words besides the title, the line under it and the names of figures: those are there on a full screen too.
    const told = Array.from(words(root)).filter(([t, el]) => says(t) && !el.closest("h1, header, .stat, .stats, .tile, .kpi, thead, footer, form") && !(el.matches("p") && el.previousElementSibling?.matches("h1")));
    const own = told.filter(([, el]) => !el.matches("h2, h3, h4") || Boolean(el.closest(".empty")));
    const lists = Array.from(root.querySelectorAll<HTMLElement>(LISTS)).filter((el) => !el.closest("dialog, [role=tablist], nav, [role=search]") && !tidy(el.textContent) && !el.querySelector("svg, img, canvas, input, select") && shown(el.matches("tbody") ? el.closest("table") ?? el : el));
    // What a screen says of itself all day long is no word on its being empty: something has to be there that was not with records in it.
    const box = own.some(([, el]) => el.closest(".empty"));
    const been = new Set(onScreen(where)), full = cfg.known.filter((t) => t.startsWith(`${where}|`));
    const emptied = !box && full.some((t) => says(t.slice(where.length)) && !been.has(t)) && [...been].every((t) => full.includes(t) || !says(t.slice(where.length)));
    if ((own.length === 0 || emptied) && lists[0]) add("blank", lists[0].getAttribute("aria-label") ?? (lists[0].id || "the list"), where, lists[0]);
    // A way to begin: a button, or a field that is not for searching.
    if (first && (box || lists.length > 0)) {
      const theme = /\b(?:dark|light|theme)\b/i;
      if (!buttons(doc.body).some((b) => !theme.test(tidy(b.getAttribute("aria-label") ?? b.textContent))) && !fields(root).some((f) => !isSearch(f)) && !root.querySelector("[contenteditable=true], input[type=file], input[type=checkbox], input[type=range]") && tabsOf(doc, 2).length === 0) add("start", "the first screen", where, root.querySelector(".empty") ?? lists[0]);
    }
  });

  const type = (el: HTMLInputElement, value: string) => {
    const set = Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype, "value")?.set;
    if (set) set.call(el, value); else el.value = value;
    for (const kind of ["input", "keyup", "change"]) el.dispatchEvent(kind === "keyup" ? new win.KeyboardEvent("keyup", { key: "x", bubbles: true }) : new win.Event(kind, { bubbles: true }));
  };
  const search = () => each(async (where) => {
    raw(where);
    for (const t of onScreen(where)) met.add(t);
    const box = fields(doc.body).find((f) => isSearch(f) && !f.closest("dialog"));
    if (!box) return;
    const read = (el: Element) => Array.from(words(el, true).keys()).join(" ");
    const was = words(doc.body), empties = new Set(Array.from(doc.querySelectorAll(".empty")).filter(shown));
    const WORD = "zzqxv";
    type(box, WORD);
    await until(() => !same(words(doc.body), was));
    await wait(cfg.stepMs);
    const now = words(doc.body), gone = Array.from(was).filter(([t]) => !now.has(t));
    // Nothing went: it does not search, or not on this screen. That is the everyday run's to say (flows.ts).
    if (gone.filter(([t]) => says(t)).length > 0) {
      const fresh = added(now, was).filter(([t]) => says(t));
      const first = Array.from(doc.querySelectorAll(".empty")).filter((el) => shown(el) && !empties.has(el)).find((el) => /\byet\b/i.test(read(el)) && !read(el).includes(WORD));
      if (first) add("wrong", tidy(first.querySelector("h1, h2, h3, strong")?.textContent) || read(first), where, first);
      else if (fresh.length === 0) add("none", "the search", where, box);
      raw(where);
    }
    type(box, "");
    await wait(cfg.stepMs * 2);
  });

  // ---- a website or the AI model that does not answer ----
  const held = (win as unknown as { __miniHeld?: Array<() => void> }).__miniHeld ?? [];
  const DANGER = /delete|remove|clear|reset|erase|discard|sign out|cancel|close/i;
  const BUSY = "[aria-busy=true], progress, [role=progressbar], .wait-row, [class*=skeleton], [class*=spin], [class*=load]";
  const WAITS = /(?:…|\.\.\.)$|\b(?:loading|waiting|thinking|checking|fetching)\b/i;
  const busy = () => Array.from(doc.querySelectorAll(BUSY)).filter((el) => shown(el) && el !== doc.body);
  const waits = () => Array.from(words(doc.body, true)).filter(([t]) => WAITS.test(t));
  const fill = (root: Element) => {
    for (const f of fields(root)) if (!f.value) type(f, f.type === "number" ? "3" : f.type === "date" ? "2026-03-02" : f.type === "email" ? "a@example.com" : f.type === "url" ? "https://example.com" : f.type === "time" ? "09:00" : "London");
  };
  /** Presses what there is until the app asks somebody, the main buttons first. Gives back the button. */
  const ask = async (tried: Set<string>, near?: Element): Promise<HTMLElement | null> => {
    const before = held.length;
    for (let n = 0; n < cfg.presses && !late(); n++) {
      if (!near) fill(area());
      const rank = (b: HTMLElement) => Number(!near?.contains(b)) * 4 + Number(!b.matches(".primary, [type=submit], .accent"));
      const next = buttons(area()).filter((b) => { const name = tidy(b.getAttribute("aria-label") ?? b.textContent); return !tried.has(name) && !DANGER.test(name); }).sort((a, b) => rank(a) - rank(b))[0];
      if (!next) return null;
      tried.add(tidy(next.getAttribute("aria-label") ?? next.textContent));
      presses += 1;
      next.click();
      await wait(cfg.stepMs);
      if (held.length > before) return next;
    }
    return null;
  };
  const slow = async () => {
    let by: HTMLElement | null = null, was = new Map<string, Element>(), face = "", all = new Map<string, Element>();
    if (held.length === 0) {
      const tried = new Set<string>();
      for (let n = 0; n < cfg.presses && held.length === 0 && !late(); n++) {
        fill(area());
        was = words(doc.body);
        all = words(doc.body, true);
        by = await ask(tried);
        if (!by) return;
      }
      face = tidy(by?.textContent);
    }
    const what = by ? face || tidy(by.getAttribute("aria-label")) || "the button" : cfg.opens;
    await wait(cfg.stepMs * 2);
    const during = words(doc.body), stuck = new Set([...busy(), ...waits().map(([, el]) => el)]);
    const told = stuck.size > 0 || (by !== null && (!by.isConnected || !enabled(by) || added(words(doc.body, true), all).some(([t]) => says(t))));
    if (!told) add("wait", what, "", by);
    const from = by ? new Map([...was, ...during]) : during;
    for (const go of held.splice(0)) go();
    await until(() => added(words(doc.body), from).some(([t]) => says(t)));
    await wait(cfg.stepMs * 2);
    raw("");
    const news = added(words(doc.body), during).filter(([t, el]) => says(t) && !WAITS.test(t) && shown(el));
    const still = [...busy(), ...waits().map(([, el]) => el)].filter((el) => stuck.has(el));
    // A note that goes by itself: gone before somebody who looked away has read it.
    const fleeting = news.length > 0 && news.every(([, el]) => { for (let n: Element | null = el; n && n !== doc.body; n = n.parentElement) if (css(n).position === "fixed" && !n.matches("dialog, [role=dialog]")) return true; return false; });
    if (news.length === 0) add("failed", what, "", by, still.length ? "it goes on saying that it waits" : "nothing says so");
    else if (still.length > 0) add("failed", what, "", still[0], "it says so, and goes on saying that it waits");
    else if (fleeting && !by) add("failed", what, "", news[0]?.[1], "only a note says so, which goes away by itself");
    if (news.length === 0) return;
    // Again: the button that asked, or one that asks when it is pressed.
    if (by && by.isConnected && shown(by) && enabled(by)) return;
    const near = news[0]?.[1].closest("section, article, .panel, .card, .empty, dialog") ?? news[0]?.[1].parentElement ?? undefined;
    if (!(await ask(new Set(), near))) add("again", what, "", news[0]?.[1]);
  };

  // ---- somebody who may only look ----
  const look = () => each(async (where) => {
    for (const b of buttons(doc.body).filter((el) => el.matches(".primary") && !el.closest("dialog, form")).slice(0, 2)) {
      const name = tidy(b.getAttribute("aria-label") ?? b.textContent), before = new Set(Array.from(doc.querySelectorAll("form")).filter(shown));
      presses += 1;
      b.click();
      await wait(cfg.stepMs * 2);
      const form = Array.from(doc.querySelectorAll("form")).filter((el) => shown(el) && !before.has(el)).find((el) => fields(el).some((f) => !isSearch(f)) && buttons(el).length > 0);
      if (form) add("barred", name, where, b);
      for (const d of Array.from(doc.querySelectorAll<HTMLDialogElement>("dialog[open]"))) d.close();
      if (form) return;
    }
  });

  const report = () => {
    const message = { type: "smoke-report", errors: [], warnings: [], ease: { findings: [...found.values()], screens, controls: 0, pressed: presses, texts: 0, ...(met.size ? { said: [...met].slice(0, 400) } : {}) } };
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(message) }, "*"); } catch { /* the frame is gone */ }
  };
  const run = { fresh, search, slow, look }[cfg.part];
  const begin = () => { win.setTimeout(() => { Promise.resolve().then(run).then(report, report); }, cfg.settleMs); };
  if (doc.readyState === "complete") begin(); else win.addEventListener("load", begin, { once: true });
}
