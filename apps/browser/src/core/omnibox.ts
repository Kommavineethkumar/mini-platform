// What pressing Return in the address field does. One definition for the Browser's own field (ui/Omnibox.tsx) and for the field the
// shell draws in the top band (toolbar.commit), so both go where the person means.
import { displayUrl, parseInput } from "./url";
import type { Suggestion } from "./suggest";
import type { SearchEngine } from "./types";

/**
 * Without moving the highlight, the typed text wins: a URL goes there, words search, unless the top hit starts with them.
 * After moving the highlight, the highlighted row wins.
 */
export function enterPick(text: string, rows: readonly Suggestion[], sel: number, moved: boolean, engine: SearchEngine): Suggestion | undefined {
  if (moved) return rows[sel];
  const q = text.trim().toLowerCase();
  const top = rows.find((r) => r.top);
  const strong = !!top && top.kind !== "search" && (top.title.toLowerCase().startsWith(q) || displayUrl(top.url).toLowerCase().startsWith(q));
  return parseInput(text, engine).kind === "url" ? rows.find((r) => r.kind === "url") : strong ? top : rows.find((r) => r.kind === "search");
}

export type Commit =
  | { kind: "ask"; query: string }
  | { kind: "switch"; tabId: string }
  | { kind: "open"; url: string; beside: boolean };

/** Where a pick leads: ⌘↵ asks the agent, a tab row switches, anything else opens (⌥↵ beside). Null when there is nothing to do. */
export function resolveCommit(text: string, row: Suggestion | undefined, mods: { alt?: boolean; meta?: boolean }, engine: SearchEngine, currentTabId?: string | null): Commit | null {
  const raw = text.trim();
  if (mods.meta && raw) return { kind: "ask", query: raw };
  if (row?.kind === "tab" && row.tabId && row.tabId !== currentTabId) return { kind: "switch", tabId: row.tabId };
  const target = row?.url ?? (() => { const p = parseInput(raw, engine); return p.kind === "empty" ? "" : p.url; })();
  if (!target) return null;
  return { kind: "open", url: target, beside: !!mods.alt };
}
