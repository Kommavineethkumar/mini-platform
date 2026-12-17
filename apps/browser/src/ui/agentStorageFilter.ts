// The search over Agent storage's list: a row matches when its key, its page or the start of its value holds every word typed,
// in any case. The count reads "3 of 12 entries" while a search narrows the list.
import type { AgentRow } from "../core/agentStorageRows";

/** Entries at or above this count get the search; a short list is read at a glance. */
export const AGENT_FILTER_FROM = 3;

export function matchesAgentRow(row: Pick<AgentRow, "key" | "path" | "preview">, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${row.key}\n${row.path}\n${row.preview}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function agentFilterCount(shown: number, total: number, query: string): string {
  const noun = total === 1 ? "entry" : "entries";
  return query.trim() ? `${shown} of ${total} ${noun}` : `${total} ${noun}`;
}
