// The one plain line above Clear cookies and site data's Clear button: what pressing it will clear, where, and from when, so nothing
// about the choice is a surprise afterwards. It names only what the panel shows; nothing is cleared or kept here. Pure.
import { DATA_KINDS, type DataKind } from "../core/clearData";
import type { HistoryRange } from "../core/history";

const WORDS: Record<DataKind, string> = { cookies: "cookies and sign-ins", cache: "cached files", storage: "site data" };
const WHEN: Record<HistoryRange, string> = { hour: "from the last hour", today: "from today", week: "from the last 7 days", all: "from all time" };
const list = (words: string[]) => (words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/**
 * "Clears cookies and sign-ins and cached files on every site, from the last hour." `site` is the host typed in when one site
 * was chosen: empty (nothing usable typed yet) says what is missing instead.
 */
export function clearSummary(kinds: readonly DataKind[], range: HistoryRange, site?: string | null): string {
  const chosen = DATA_KINDS.filter((k) => kinds.includes(k));
  if (!chosen.length) return "Tick at least one kind of data to clear.";
  if (site === null || site === "") return "Type the site to clear.";
  const where = site === undefined ? "on every site" : `on ${site}`;
  return `Clears ${list(chosen.map((k) => WORDS[k]))} ${where}, ${WHEN[range]}.`;
}
