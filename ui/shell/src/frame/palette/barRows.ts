// "The bar knows the pane" (Labs: labs.bar): the rows and keys that finish the search flows around it. Pure.
// - SRC-16: the text selected in the focused pane rides along as an attachment, with Ask, Save as a note and Add as a task.
// - SRC-18: when nothing in Mini matches, the bar says so and offers to ask the agent and to search the web.
// - SRC-06: an action that sends data out or deletes waits for a second press.
// - SRC-17: ⌘1 to ⌘9 pick a row.
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";

// ---------------------------------------------------------------- the selection as an attachment (SRC-16)

/** What was selected when the bar opened, and where. */
export interface BarSelection { text: string; from: string }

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
export function shortSelection(text: string, max = 32): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

/** What the agent is handed: the selection, quoted, after the question the person typed (if any). */
export function askWithSelection(question: string, sel: BarSelection): string {
  const q = question.trim();
  const quoted = sel.text.split("\n").map((l) => `> ${l}`).join("\n");
  return q ? `${q}\n\nSelected in ${sel.from}:\n${quoted}` : `Selected in ${sel.from}:\n${quoted}`;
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
      title: q ? `Ask the agent: "${q.length > 40 ? `${q.slice(0, 40)}…` : q}", with the selected text` : "Ask the agent about the selected text",
      sub: `"${shortSelection(sel.text, 60)}"`, data: { text: askWithSelection(q, sel) },
    });
  }
  const note = actions.find((a) => a.id === NOTE_CREATE);
  if (note) out.push({ id: "sel:note", kind: "verb", icon: "note", title: "Save the selected text as a note", sub: note.id, data: { action: note, input: { text: sel.text } } });
  const task = actions.find((a) => a.id === TASK_CREATE);
  if (task) out.push({ id: "sel:task", kind: "verb", icon: "kanban", title: "Add the selected text as a board task", sub: task.id, data: { action: task, input: { title: sel.text.replace(/\s+/g, " ").slice(0, 200) } } });
  return out;
}

// ---------------------------------------------------------------- no results (SRC-18)

/** Same default engine as the Browser and Lasso (apps/browser/src/core/url.ts SEARCH_URLS.duckduckgo). */
export const WEB_SEARCH = "https://duckduckgo.com/?q=";
export const webSearchUrl = (q: string): string => `${WEB_SEARCH}${encodeURIComponent(q.trim())}`;

export function webItem(q: string): PaletteItem {
  const t = q.trim();
  const short = t.length > 40 ? `${t.slice(0, 40)}…` : t;
  return { id: "web:search", kind: "web", icon: "globe", title: `Search the web for "${short}"`, sub: "duckduckgo.com", data: { url: webSearchUrl(t) } };
}

/** Rows that are offered for any text: they do not count as something in Mini matching. */
const FALLBACK = new Set(["verb", "agent", "web"]);
/** Nothing in Mini matched the query: only fallback rows (save, ask, search the web) are left. */
export const nothingMatches = (items: readonly PaletteItem[]): boolean => items.every((i) => FALLBACK.has(i.kind));

/** With nothing matching, Return asks the agent first, then searches the web; saving the text comes after. */
const NO_MATCH_ORDER: Record<string, number> = { agent: 0, web: 1, verb: 2 };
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

// ---------------------------------------------------------------- ⌘1 to ⌘9 (SRC-17)

/** The row ⌘1 … ⌘9 (Ctrl elsewhere) picks, as an index from 0, or null. Read from `code` so a layout that types other
 *  characters on the number row still works. `mod` is whether the platform's command key is held. */
export function digitPick(e: Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey">, mod: boolean): number | null {
  if (!mod || e.altKey || e.shiftKey) return null;
  const m = /^Digit([1-9])$/.exec(e.code ?? "") ?? /^([1-9])$/.exec(e.key ?? "");
  return m ? Number(m[1]) - 1 : null;
}
