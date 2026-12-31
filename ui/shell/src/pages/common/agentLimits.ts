// What an organisation's published policy (`agent.*`, `GET /api/v1/policy`) lets an agent do, in plain sentences. It is not the
// list of rules (`GET /rules`): an organisation with none of those can still hold every agent to asking first. Read the way the
// host reads it (crates/mini-host/src/policy.rs `limit_mode`, `high_risk`, `stain_rule`, `agent_domains`). Pure, unit tested.
import type { OrgPolicyInfo } from "@mini/types";
import { readAgentSites } from "@mini/types/agentSites";
import { plural } from "./format";

const SITES_NAMED = 3;
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const said = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "");
const whose = (routeTo: unknown): string => (routeTo === "admins" ? "an admin" : "an approver");

/** Is a high-risk rule for somebody with this role (`policy_applies_to`)? "Members" is the role "member". */
function forRole(spec: unknown, role: string | null): boolean {
  const s = said(typeof spec === "string" ? spec : "Everyone");
  return s === "" || s === "everyone" || s === "all" || s === "anyone" || (!!role && (role.toLowerCase() === s || role.toLowerCase() === s.replace(/s$/, "")));
}

/** The limits in force, the widest first; empty when the policy leaves the agent as the person set it. */
export function agentLimits(p: Pick<OrgPolicyInfo, "org" | "role" | "policy"> | undefined): string[] {
  const agent = p?.org ? obj(p.policy?.agent) : undefined;
  if (!p || !agent) return [];
  const out: string[] = [];
  const full = agent.allowFull !== false && !(p.role === "guest" && agent.fullModeForGuests === false);
  if (agent.allowAsk === false) out.push(full ? "An agent set to ask first may only look." : "The agent may only look, not change anything.");
  else if (!full) out.push("The agent asks before it changes anything.");

  const { sites, unread } = readAgentSites(agent.domains);
  if (sites.length) {
    const more = sites.length - SITES_NAMED;
    const named = more > 0 ? [...sites.slice(0, SITES_NAMED), plural(more, "more site")] : sites;
    out.push(`On websites it may act only on ${named.length === 1 ? named[0] : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`}.`);
  } else if (unread.length) out.push("It may not act on any website.");

  // Each rule names actions by their ids, which say nothing to a person: how many there are, and who decides.
  const rules = (Array.isArray(agent.highRisk) ? agent.highRisk : []).map(obj).filter((r) => !!r && typeof r.action === "string" && !!r.action.trim() && forRole(r.appliesTo, p.role)) as Record<string, unknown>[];
  const blocked = rules.filter((r) => r.decision === "blocked").length;
  const yours = rules.filter((r) => r.decision === "member").length;
  const others = rules.filter((r) => r.decision !== "blocked" && r.decision !== "member");
  const kinds = (n: number) => plural(n, "kind of action", "kinds of action");
  if (blocked) out.push(`${kinds(blocked)} ${blocked === 1 ? "is" : "are"} blocked.`);
  for (const who of ["an approver", "an admin"]) {
    const n = others.filter((r) => whose(r.routeTo) === who).length;
    if (n) out.push(`${kinds(n)} ${n === 1 ? "needs" : "need"} a yes from ${who}.`);
  }
  if (yours) out.push(`It always asks you about ${kinds(yours)}.`);

  const stain = said(typeof agent.stain === "string" ? agent.stain : obj(agent.stain)?.decision);
  if (stain === "blocked") out.push("It can’t send text it took from a web page.");
  else if (stain === "admin") out.push(`Sending text it took from a web page needs a yes from ${whose(obj(agent.stain)?.routeTo)}.`);
  return out;
}
