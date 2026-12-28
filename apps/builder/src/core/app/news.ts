// What is new in a version, for the people who use the app (docs/design/builder-updates.md "What people are told"). Its maker writes
// one or two sentences when the next version is shared (ui/ShareButton.tsx); they travel in the package, and the installed page
// shows them once, in one line at its top, to a person who used an earlier version. Nobody else is told anything, and nothing says who read it.
//
// `newsLine` is serialised into the page with `toString()`: it may not reference anything outside its own body.
// Pure: no DOM at module level, no Preact.
import { readTables, type TableSpec } from "./records";
import { type Part, summaryOf } from "./changes";

/** What the maker wrote about one version. */
export interface Note { version: string; text: string }

/** The most characters of one note, and how many versions back a package tells about: someone may have missed one. */
export const MAX_NEWS = 280;
export const MAX_NOTES = 3;

/** A note as it is kept: one paragraph of plain words. */
export const newsText = (raw: unknown): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it takes out
  typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NEWS).trimEnd() : "";

/** Notes from a stored draft. */
export function reviveNotes(raw: unknown): Note[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((n: unknown) => {
    const o = n && typeof n === "object" ? (n as { version?: unknown; text?: unknown }) : {};
    const text = newsText(o.text);
    return typeof o.version === "string" && text ? [{ version: o.version, text }] : [];
  }).slice(0, MAX_NOTES);
}

/** The notes that go with `version`: its own first, then those of the version people had before it. */
export const notesFor = (version: string, text: string, before: readonly Note[] = []): Note[] => {
  const said = newsText(text);
  return [...(said ? [{ version, text: said }] : []), ...before.filter((n) => n.version !== version)].slice(0, MAX_NOTES);
};

const words = (name: string) => name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
const and = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);
/** More than this many things in one sentence is a list nobody reads. */
const NAMED = 4;

/** A first go at the note, for the maker to change: what the app keeps now that it did not, or else what is new on its page. "" when neither says anything. */
export function newsStart(before: string, after: string): string {
  if (before === after) return "";
  const old = readTables(before).tables, now = readTables(after).tables;
  const lists = now.filter((t) => !old.some((o) => o.name === t.name)).map((t) => t.many);
  const fields = now.flatMap((t: TableSpec) => {
    const was = old.find((o) => o.name === t.name);
    const added = was ? t.fields.filter((f) => !was.fields.some((w) => w.name === f.name)).map((f) => words(f.name)) : [];
    return added.length ? [`New for each ${t.one}: ${and(added.slice(0, NAMED))}.`] : [];
  });
  const kept = [...(lists.length ? [`New: ${and(lists.slice(0, NAMED))}.`] : []), ...fields].slice(0, NAMED);
  if (kept.length) return newsText(kept.join(" "));
  const parts = summaryOf(before, after);
  const names = parts.kind === "parts" ? [...new Set(parts.added.filter((p: Part) => p.text).map((p: Part) => `“${p.text}”`))].slice(0, NAMED) : [];
  return names.length ? newsText(`New: ${and(names)}.`) : "";
}

/** Where the installed page keeps the version whose news was read. Outside `ls:` and `tb:`, so the app never sees it. */
export const NEWS_KEY = "mn:news";

export interface NewsConfig {
  version: string;
  notes: Note[];
  key: string;
  /** Prefixes of what the app keeps for this person: something there means they used it before. */
  own: string[];
}

/**
 * The line. Someone who used an earlier version sees what came since, until they press "Got it"; a person who is new to the app sees
 * nothing, since none of it is new to them. `cap` is the app's own storage; when it does not answer there is no line.
 */
export async function newsLine(win: Window & typeof globalThis, cfg: NewsConfig, cap: (op: string, args: Record<string, unknown>) => Promise<unknown>): Promise<void> {
  const CSS = [
    ":host{all:initial;display:block}",
    // The app may keep its column by a rule for its own children: this one keeps to a readable width by itself.
    "section{box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2,8px) var(--sp-3,12px);margin:0 0 var(--sp-3,12px);padding:var(--sp-2,8px) var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:var(--card,transparent);color:var(--text,CanvasText);font:400 var(--fs-sm,calc(13px*var(--text-scale,1)))/1.45 var(--font-ui,system-ui,sans-serif)}",
    "div{flex:1 1 14rem;min-width:0;overflow-wrap:anywhere}",
    "b{font-weight:600}",
    "ul{margin:var(--sp-1,4px) 0 0;padding-inline-start:var(--sp-4,16px)}",
    "button{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:28px;padding:0 var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-md,8px);background:transparent}",
    "button:hover{border-color:var(--muted)}",
    "button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
    "@media (pointer:coarse){button{min-height:44px}}",
    "@media print{:host{display:none}}",
  ].join("\n");
  const later = (a: string, b: string) => {
    const x = a.split(".").map(Number), y = b.split(".").map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  };
  // Asked before the app's own script runs, so what it saves on a first start does not make a new person look like an old one.
  const [seen, ...used] = (await Promise.all([cap("get", { key: cfg.key }), ...cfg.own.map((prefix) => cap("getPrefix", { prefix, limit: 1 }))])) as [{ value?: unknown } | null, ...Array<{ entries?: unknown[] } | null>];
  const last = typeof seen?.value === "string" ? seen.value : "";
  if (last === cfg.version) return;
  const read = () => cap("set", { key: cfg.key, value: cfg.version });
  // Whoever used a version with a note has a version kept here. So someone with things in the app and none kept has read of nothing yet.
  const notes = last ? cfg.notes.filter((n) => later(n.version, last)) : used.some((u) => u?.entries?.length) ? cfg.notes : [];
  if (!notes.length) return void (await read());

  const doc = win.document;
  const holder = doc.createElement("mini-news");
  const root = holder.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent = CSS;
  const box = doc.createElement("section");
  box.setAttribute("aria-label", "What is new in this app");
  const said = doc.createElement("div");
  const head = doc.createElement("b");
  head.textContent = "New since you were last here";
  said.append(head);
  if (notes.length === 1) said.append(` ${notes[0]?.text ?? ""}`);
  else {
    const list = doc.createElement("ul");
    for (const n of notes) {
      const row = doc.createElement("li");
      row.textContent = n.text;
      list.append(row);
    }
    said.append(list);
  }
  const ok = doc.createElement("button");
  ok.type = "button";
  ok.textContent = "Got it";
  box.append(said, ok);
  root.append(style, box);
  const place = () => {
    const spot = doc.querySelector(".page") ?? doc.body;
    if (spot && !holder.isConnected) spot.prepend(holder);
  };
  // An app that writes its page again takes the line out with it.
  const watch = new win.MutationObserver(place);
  ok.addEventListener("click", () => {
    watch.disconnect();
    // The button goes away under the keyboard: it goes on from the page the line was on, and the next Tab is the app's first control.
    const page = doc.activeElement === holder ? holder.parentElement : null;
    holder.remove();
    if (page) {
      if (!page.hasAttribute("tabindex")) {
        page.setAttribute("tabindex", "-1");
        page.style.outline = "none";
        page.addEventListener("blur", () => { page.removeAttribute("tabindex"); page.style.outline = ""; }, { once: true });
      }
      page.focus({ preventScroll: true });
    }
    // Not kept (Mini is away): it is there again the next time, which is better than never.
    void read().catch(() => undefined);
  });
  const start = () => {
    place();
    watch.observe(doc.body, { childList: true, subtree: true });
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
