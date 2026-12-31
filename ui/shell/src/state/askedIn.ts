// Which chat or bot of the Agent a request comes from, by the name its row in the sidebar has. Several can work at once, and
// "Agent wants to create a note" is then the same line for each: the person could allow one for the chat they have open and
// mean another. Only for what is shown: what is asked and what a yes allows are the card's own words.
// A private or redacted row gives no name, and neither does a run with no row.
import type { ApprovalRequest } from "@mini/types";
import { requestRowKeys } from "./attention";
import { entries } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";
import { numbersMasked } from "./stainNumber";

const MAX = 36;

/** "Scribe", or undefined. The chat above a run that has a row of its own, else the row itself. */
export function askedIn(r: Pick<ApprovalRequest, "id" | "status" | "actor" | "expiresAt">, side: readonly SbEntry[] = entries.value, now = Date.now()): string | undefined {
  const [key] = requestRowKeys([r], side, now);
  const run = key ? side.find((e) => keyOf(e) === key) : undefined;
  if (!run) return undefined;
  const above = run.parentId ? side.find((e) => keyOf(e) === keyOf({ appId: run.appId, id: run.parentId as string })) : undefined;
  if ([run, above].some((e) => e?.private || e?.redacted)) return undefined;
  const t = (above ?? run).title.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").replace(/[“”]/g, "\"").replace(/\s+/g, " ").trim();
  return t ? numbersMasked(t.length > MAX ? `${t.slice(0, MAX - 1).trimEnd()}…` : t) : undefined;
}

/** "in “Scribe”", or "". */
export const inWords = (name: string | undefined): string => (name ? `in “${name}”` : "");
