// "The bar knows the pane" (Labs: labs.bar): the rows and keys that finish the search flows around it. Pure.
// - SRC-16: the text selected in the focused pane rides along as an attachment, with Ask, Save as a note and Add as a task.
//   With nothing typed it also offers what the text can become: the pane's own actions that take it, its address, a
//   search for it in Mini and on the web.
// - SRC-18: when nothing in Mini matches, the bar says so and offers to ask the agent and to search the web.
// - SRC-06: an action that sends data out or deletes, and a command of Mini's own that throws something away, wait for a
//   second press (in every bar, the floating one too, whatever the lab says: confirms only add a step).
// - SRC-17: ⌘1 to ⌘9 pick a row.
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { commandRisky } from "../../state/sayIt";

// ---------------------------------------------------------------- the selection as an attachment (SRC-16)

/** What was selected when the bar opened, and where. */
export interface BarSelection { text: string; from: string; /** The app it was selected in; none for a page of Mini's own. */ appId?: string; /** It can be written over where it stands. */ editable?: boolean; /** Copied, and not selected (palette/copied.ts). */ copied?: true }

/** The longest selection the bar takes along: the same limit the SDK's selection report has (CONTRACT § 5). */
export const SELECTION_MAX = 4000;
export const SELECTION_GROUP_KEY = "bar:selection";
const NOTE_CREATE = "notes.create.v1", TASK_CREATE = "teamboard.task.create.v1";

/** A selection worth attaching: some text after trimming, cut to `SELECTION_MAX`. */
export function cleanSelection(text: string | null | undefined): string | null {
  const t = (text ?? "").trim();
  return t ? t.slice(0, SELECTION_MAX) : null;
}

/** A short, one-line form of the selection for the chip and row titles. */
/** `text` for a sentence that puts quotes round it itself: without the pair it came in. */
export const unquoted = (text: string): string => /^\s*(["“”„«'‘])([\s\S]*\S)["“”»'’]\s*$/.exec(text)?.[2]?.trim() || text;

export function shortSelection(text: string, max = 32): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${headOf(one, max)}…` : one;
}

/** What the agent is handed: the selection, quoted, after the question the person typed (if any). */
export function askWithSelection(question: string, sel: BarSelection): string {
  const q = question.trim();
  const quoted = sel.text.split("\n").map((l) => `> ${l}`).join("\n");
  const from = `${sel.copied ? "Copied" : "Selected"} in ${sel.from}:`;
  return q ? `${q}\n\n${from}\n${quoted}` : `${from}\n${quoted}`;
}

/**
 * The selection's rows: ask the agent with it, save it as a note, add it as a board task. Save and Add only for apps that
 * are installed, Ask only with an agent. They run through the palette's own `agent` and `verb` paths, so nothing new is
 * allowed: an action still goes to the host, which asks when its rules say so.
 */
export function selectionItems(sel: BarSelection, question: string, actions: readonly ActionInfo[], hasAgent: boolean): PaletteItem[] {
  const out: PaletteItem[] = [];
  const q = question.trim();
  if (hasAgent) {
    out.push({
      id: "sel:ask", kind: "agent", icon: "agent",
      title: q ? `Ask the agent: “${q.length > 40 ? `${headOf(q, 40)}…` : q}”, with the selected text` : "Ask the agent about the selected text",
      sub: `"${shortSelection(sel.text, 60)}"`, data: { text: askWithSelection(q, sel) },
    });
  }
  const note = actions.find((a) => a.id === NOTE_CREATE);
  if (note) out.push({ id: "sel:note", kind: "verb", icon: "note", title: "Save the selected text as a note", sub: `In ${note.appName || "Notes"}`, data: { action: note, input: { text: sel.text } } });
  const task = actions.find((a) => a.id === TASK_CREATE);
  if (task) out.push({ id: "sel:task", kind: "verb", icon: "kanban", title: "Add the selected text as a board task", sub: `In ${task.appName || "Board"}`, data: { action: task, input: { title: sel.text.replace(/\s+/g, " ").slice(0, 200) } } });
  return out;
}

// ---------------------------------------------------------------- what the selection can become (SRC-16, next step)
// With nothing typed, after Ask, Save as a note and Add as a task, the bar offers what else the selected text can become:
// the focused pane's own actions that take it as their one text input, the address it names, a search for it across Mini
// and on the web. Every row runs only on the person's own press, through the palette's existing paths.

export const SEL_FIND_ID = "sel:find";
export const SEL_OPEN_ID = "sel:open";
export const SEL_WEB_ID = "sel:web";
/** The longest one-line selection offered as a search (in Mini or on the web); a longer passage is not a query. */
export const SEL_QUERY_MAX = 120;
/** At most this many of the focused pane's own actions are offered for the selection. */
export const SEL_OWN_CAP = 3;
/** The input keys that take free text. A selection fills one only when it is the action's one required input. */
const TEXT_KEYS = ["text", "query", "q"] as const;

/** The selection as a search: one line, whitespace collapsed; null when it is longer than `SEL_QUERY_MAX`. */
export function selectionQuery(text: string): string | null {
  const one = text.replace(/\s+/g, " ").trim();
  return one && one.length <= SEL_QUERY_MAX ? one : null;
}

/** The selection when it is exactly one web address (http or https), else null. */
export function selectionUrl(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || !/^https?:\/\//i.test(t)) return null;
  try {
    const u = new URL(t);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname ? u.href : null;
  } catch { return null; }
}

type Schema = { type?: unknown; required?: unknown; properties?: Record<string, unknown> };
type PropSchema = { type?: unknown; enum?: unknown; const?: unknown; pattern?: unknown; format?: unknown; maxLength?: unknown; minLength?: unknown };

/**
 * The input key the selection fills for `a`, or null: the action's one required input must be a plain free-text string
 * (`text`, `query` or `q`; no enum, pattern or format) that takes the selection's length. Only actions that make a local
 * change qualify: a read-only one would answer into a toast nobody reads, and one that sends data out or deletes is left
 * to its own form and confirm step.
 */
export function selectionKey(a: Pick<ActionInfo, "sideEffect" | "input">, length: number): string | null {
  if (a.sideEffect !== "local") return null;
  const s = a.input as Schema | undefined;
  if (!s || typeof s !== "object" || !s.properties || typeof s.properties !== "object") return null;
  const req = Array.isArray(s.required) ? s.required : [];
  if (req.length !== 1 || typeof req[0] !== "string" || !(TEXT_KEYS as readonly string[]).includes(req[0])) return null;
  const key = req[0];
  const p = s.properties[key] as PropSchema | undefined;
  if (!p || typeof p !== "object" || p.type !== "string" || p.enum !== undefined || p.const !== undefined || p.pattern !== undefined || p.format !== undefined) return null;
  if (typeof p.maxLength === "number" && length > p.maxLength) return null;
  if (typeof p.minLength === "number" && length < p.minLength) return null;
  return key;
}

/** Actions the selection already has its own row for: Ask, Save as a note, Add as a task, and Add to a note or task (addTo.ts), which asks which note. */
const HAS_ROW = new Set([NOTE_CREATE, TASK_CREATE, "agent.ask.v1", "notes.append.v1"]);

/**
 * What the selection can become, after `selectionItems`' rows: the focused pane's own actions that take it (`selectionKey`,
 * up to `SEL_OWN_CAP`, in catalog order), "Open the selected address" when it is one web address, then "Find the selected
 * text in Mini" and "Search the web for the selected text" when it is short enough to be a query. `paneAppId` is the
 * focused pane's app (null over the whole window or a pane of Mini's own: no app's rows then).
 */
export function becomeItems(sel: BarSelection, actions: readonly ActionInfo[], paneAppId: string | null): PaletteItem[] {
  const out: PaletteItem[] = [];
  const short = shortSelection(sel.text, 40);
  if (paneAppId) {
    for (const a of actions) {
      if (out.length >= SEL_OWN_CAP) break;
      if (a.appId !== paneAppId || HAS_ROW.has(a.id)) continue;
      const key = selectionKey(a, sel.text.length);
      if (key) out.push({ id: `sel:act:${a.id}`, kind: "verb", icon: "zap", title: `${a.title}: "${short}"`, sub: a.appName ? `In ${a.appName}` : "In this app", data: { action: a, input: { [key]: sel.text } } });
    }
  }
  const url = selectionUrl(sel.text);
  if (url) {
    let host = url;
    try { host = new URL(url).host; } catch { /* kept whole */ }
    out.push({ id: SEL_OPEN_ID, kind: "web", icon: "globe", title: "Open the selected address", sub: host, data: { url } });
  }
  const query = selectionQuery(sel.text);
  if (query) {
    out.push({ id: SEL_FIND_ID, kind: "view", icon: "search", title: "Find the selected text in Mini", sub: "Searches your tabs, notes, files and more", data: { query } });
    if (!url) out.push({ id: SEL_WEB_ID, kind: "web", icon: "globe", title: "Search the web for the selected text", sub: "With DuckDuckGo, in the Browser", data: { url: webSearchUrl(query) } });
  }
  return out;
}

// ---------------------------------------------------------------- no results (SRC-18)

/** Same default engine as the Browser and Lasso (apps/browser/src/core/url.ts SEARCH_URLS.duckduckgo). */
export const WEB_SEARCH = "https://duckduckgo.com/?q=";
export const webSearchUrl = (q: string): string => `${WEB_SEARCH}${encodeURIComponent(q.trim())}`;

export function webItem(q: string): PaletteItem {
  const t = q.trim();
  const short = t.length > 40 ? `${headOf(t, 40)}…` : t;
  return { id: "web:search", kind: "web", icon: "globe", title: `Search the web for “${short}”`, sub: "With DuckDuckGo, in the Browser", data: { url: webSearchUrl(t) } };
}

/** Rows that are offered for any text: they do not count as something in Mini matching. */
const FALLBACK = new Set(["typed", "verb", "agent", "web"]);
/** Nothing in Mini matched the query: only fallback rows (save, ask, search the web) are left. */
export const nothingMatches = (items: readonly PaletteItem[]): boolean => items.every((i) => FALLBACK.has(i.kind));

/** With nothing matching, Return asks the agent first, then searches the web; saving the text comes after. */
const NO_MATCH_ORDER: Record<string, number> = { agent: 0, web: 1, typed: 2, verb: 2 };
export function noMatchOrder<G extends { kind: string }>(groups: readonly G[]): G[] {
  return [...groups].sort((a, b) => (NO_MATCH_ORDER[a.kind] ?? 3) - (NO_MATCH_ORDER[b.kind] ?? 3));
}

// ---------------------------------------------------------------- confirm if risky (SRC-06)

export const isRisky = (a: Pick<ActionInfo, "sideEffect">): boolean => a.sideEffect === "external" || a.sideEffect === "destructive";
/** What the confirm step says, in the person's terms. */
export function riskSentence(a: Pick<ActionInfo, "sideEffect" | "title" | "appName">): string {
  return a.sideEffect === "destructive"
    ? `${a.title} deletes or overwrites something${a.appName ? ` in ${a.appName}` : ""} and may not be undone.`
    : `${a.title} sends data out of Mini${a.appName ? ` through ${a.appName}` : ""}.`;
}

/**
 * A command of Mini's own, or a system command, that the shell already marks as throwing something away: the mark voice uses
 * to hold a command back (`commandRisky`: a bin for its icon, or deleting among its search words). Such a row asks once in
 * the bar before it runs, like a risky action. Only a row that runs a command counts; opening a view or a page never asks.
 */
export function commandAsks(it: Pick<PaletteItem, "kind" | "icon" | "keywords" | "data">): boolean {
  const d = it.data as { command?: unknown; systemId?: unknown } | undefined;
  const runs = (it.kind === "view" && typeof d?.command === "string") || (it.kind === "system" && typeof d?.systemId === "string");
  return runs && commandRisky({ icon: it.icon, keywords: it.keywords ?? [] });
}
/** What such a command's confirm step says, before "Run it?": what it will do, from its own line, and that it may not be undone. */
export function commandAskSentence(it: Pick<PaletteItem, "title" | "sub">): string {
  const what = (it.sub ?? "").trim().replace(/[.;:,\s]+$/, "");
  return `${what || it.title}. This may not be undone.`;
}

// ---------------------------------------------------------------- ⌘1 to ⌘9 (SRC-17)

/** The row ⌘1 … ⌘9 (Ctrl elsewhere) picks, as an index from 0, or null. Read from `code` so a layout that types other
 *  characters on the number row still works. `mod` is whether the platform's command key is held. */
export function digitPick(e: Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey">, mod: boolean): number | null {
  if (!mod || e.altKey || e.shiftKey) return null;
  const m = /^Digit([1-9])$/.exec(e.code ?? "") ?? /^([1-9])$/.exec(e.key ?? "");
  return m ? Number(m[1]) - 1 : null;
}
