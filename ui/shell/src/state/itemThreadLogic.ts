// The messages of an item's discussion, as pure functions: runs, times, web addresses, mentions and the hand-over's words. Only the
// open sheet needs them (frame/ItemDiscussion.tsx), so they are apart from the rules the pane header uses (itemDiscussionsLogic.ts).
import { encodeMentions, type Person } from "@mini/sdk/conversations";
import type { Address, ChatMessage } from "@mini/types";

export { HANDOVER_SUBJECT, handoverBody, viaWords } from "@mini/sdk/conversations";

/** The agent that wrote it for the person. One on its way out was typed here, so by nobody else. */
const viaOf = (m: ChatMessage): string | undefined => ("via" in m ? m.via : undefined);
/** Messages by one person within five minutes read as one block: the name and time once. What an agent wrote for them does not
 *  run on from their own words: its name has to show. */
export const RUN_MS = 5 * 60_000;
export const continuesRun = (before: ChatMessage | undefined, m: ChatMessage): boolean =>
  !!before && before.from === m.from && viaOf(before) === viaOf(m) && !before.subject && !m.subject && m.at - before.at < RUN_MS && new Date(before.at).toDateString() === new Date(m.at).toDateString();

/** The time of a message: the time alone today, with the day before that. */
export function saidAt(at: number, now: number): string {
  const d = new Date(at), today = new Date(now);
  const clock = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return clock;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) })}, ${clock}`;
}

const LINK = /https?:\/\/[^\s<>"'`{}|\\^]+/gi;
/** Text and the web addresses in it. Only http and https, and only what `URL` agrees is one. */
export function linkParts(text: string): ({ text: string } | { url: string })[] {
  const out: ({ text: string } | { url: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    let url = m[0].replace(/[.,;:!?]+$/, "");
    // A bracket that was opened before the address closes after it.
    while (url.endsWith(")") && url.split("(").length < url.split(")").length) url = url.slice(0, -1).replace(/[.,;:!?]+$/, "");
    const parsed = URL.canParse(url) ? new URL(url) : null;
    if (!parsed?.hostname || parsed.username || parsed.password) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ url });
    last = m.index + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** What is sent for what was typed. Two people picked under one name stay as text: better no notice than one to the wrong person. */
export function wireBody(text: string, picked: readonly Person[]): string {
  const by = new Map<string, Set<Address>>();
  for (const p of picked) by.set(p.name, (by.get(p.name) ?? new Set()).add(p.address));
  return encodeMentions(text.trim(), picked.filter((p, i) => p.name && by.get(p.name)?.size === 1 && picked.findIndex((x) => x.address === p.address) === i));
}
