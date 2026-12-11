// Labs, Ask from where it asked, round forty-one: what the agent said no to, and where it asked from.
//
// "The agent answers or hands over the same prompt in its own tabs" (browse.html#ask-where). Handing over was built (the card on a
// run's tab, round thirty-four). Answering was silent: on its own tab the agent may only say no to a permission (core/agentPrompts.ts),
// and when it did, nothing was left behind, so a "Join with camera" that later does nothing had no visible reason once the person
// looked at the tab. Now the agent's no is kept like an Allow once (round eighteen): shown in site information with where it asked
// from, and as a struck mark in the address, until the tab's page changes or the tab closes. It outlives the run, because the
// person usually looks after the run let go of the tab.
//
// It only shows. It is never consulted for an answer: the engine already got the agent's no, and the page asks again next time. It
// widens nothing and blocks nothing. Pure rules here; the list is kept in askWhere.ts, in this view's memory only, never stored.
import type { AskFrom } from "./askAnchor";
import { siteOfAddress } from "./prompts";

/**
 * One no the agent gave on its own tab. `url` is the tab's address when it was given (it is shown until that changes), `by` the
 * run's name as the agent gave it ("Sam's task"), or "The agent". `from` is where the request asked from, if it was found.
 */
export interface AgentNo { tabId: string; url: string; origin: string; permission: string; at: number; by: string; from?: AskFrom }
export type AgentNoes = readonly AgentNo[];

export const MAX_AGENT_NOES = 50;
/** The longest run name kept (the agent's own words for its task). */
export const AGENT_NO_BY_MAX = 60;

const sameKey = (a: Pick<AgentNo, "tabId" | "origin" | "permission">, b: Pick<AgentNo, "tabId" | "origin" | "permission">) =>
  a.tabId === b.tabId && a.origin === b.origin && a.permission === b.permission;

/** The run's name to show: tidied to one short line, "The agent" when it gave none. */
export function agentNoBy(runName: unknown): string {
  // Control and direction-changing characters become spaces, so the name stays one plain line.
  const plain = (c: string) => { const n = c.charCodeAt(0); return n < 32 || n === 127 || (n >= 0x200b && n <= 0x200f) || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069) ? " " : c; };
  const s = typeof runName === "string" ? Array.from(runName, plain).join("").replace(/\s+/g, " ").trim() : "";
  return s ? s.slice(0, AGENT_NO_BY_MAX) : "The agent";
}

/** Note the agent's no (replacing an earlier one for the same tab, origin and permission). Nothing for a tab on no web site. */
export function noteAgentNoIn(a: AgentNoes, tab: { id: string; url: string }, origin: string, permission: string, by: string, now: number, from?: AskFrom): AgentNoes {
  if (!siteOfAddress(tab.url) || !origin || !permission) return a;
  const next: AgentNo = { tabId: tab.id, url: tab.url, origin, permission, at: now, by: agentNoBy(by), ...(from ? { from } : {}) };
  return [...a.filter((x) => !sameKey(x, next)), next].slice(-MAX_AGENT_NOES);
}

/** The noes whose page is gone: the tab closed or its address changed. Same array when none is. */
export function endAgentNoes(a: AgentNoes, tabs: readonly { id: string; url: string }[]): AgentNoes {
  if (a.length === 0) return a;
  const byId = new Map(tabs.map((t) => [t.id, t.url]));
  const keep = a.filter((x) => byId.get(x.tabId) === x.url);
  return keep.length === a.length ? a : keep;
}

/** Take the noes for this tab and origin that cover any of `permissions` off the list (the person answered that request since). */
export function dropAgentNoesFor(a: AgentNoes, tabId: string, origin: string, permissions: readonly string[]): AgentNoes {
  const covers = (x: AgentNo) => x.tabId === tabId && x.origin === origin && x.permission.split("+").some((p) => permissions.includes(p));
  return a.some(covers) ? a.filter((x) => !covers(x)) : a;
}

/** Site information's line under the agent's noes: who said no, and what happens next. */
export function agentNoNote(by: readonly string[]): string {
  const who = [...new Set(by)];
  const said = who.length === 1 && who[0] !== "The agent" ? `${who[0]} said no while the agent drove this tab.` : "The agent said no while it drove this tab.";
  return `${said} Nothing was allowed or kept. The page asks again the next time it wants it.`;
}

/** The address mark's words, for screen readers and its tooltip: "The agent didn't allow camera here. Site information". */
export function agentNoLabel(nouns: readonly string[]): string {
  const xs = [...new Set(nouns)];
  const s = xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
  return `The agent didn't allow ${s || "a permission"} here. Site information`;
}
