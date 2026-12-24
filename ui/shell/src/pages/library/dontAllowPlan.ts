// Lab "What it can touch", round forty-nine: "Don't allow any of it" on an installed app's Library page (portal.html#touch,
// Installed: "Don't allow any of it" ... "All access revoked. Undo for 10 minutes"). One press takes back every permission
// the person allowed when the app asked (a yes on a request, which the Trust ledger strikes and can put back exactly), so
// the app asks again before it reaches any of those areas. A grant from the install review or a linked dev folder has no
// restore on the host (touchMap.ts `restorable`), so the press leaves it and says so: it never claims more than it did, and
// never deletes what it could not put back. Pure words and a plan; it only takes away, and nothing here grants or widens.
// Round fifty-seven: the same press also takes back the agent yeses that reach only this app (the lines "Ask me first in
// <app>" strikes, appAskFirst.ts), so "any of it" covers agents too. A yes for every app's actions, an organisation's and a
// harness's stay and are named. The words below say the old sentences unchanged when no agent yes is in the press.
import type { Grant } from "@mini/types";
import { andList, restorable, tileName } from "../common/touchMap";
import { appAskFirstPlan, appStayItems, yesName, type AppAskFirstPlan } from "./appAskFirst";
import type { AppAgentYes } from "./appAgentYeses";

type PlanGrant = Pick<Grant, "id" | "capability" | "decision" | "grantedBy">;

/** The undo window for the whole press, as the hub gives it ("Undo for 10 minutes"). */
export const DONT_ALLOW_UNDO_MS = 10 * 60_000;

/**
 * What one press would strike and what it leaves. `strike`: held grants given on a request, each a Trust line
 * (`grant:<id>`) the host keeps and restores with the same id, limits and end. `stay`: capabilities still held by a grant
 * that can't be put back, with who gave it. Denials are never touched, and automatic access has no grant to take.
 */
export interface DontAllowPlan<G extends PlanGrant = PlanGrant> {
  strike: G[];
  stay: { cap: string; from: "install" | "dev" | "other" }[];
}

export function dontAllowPlan<G extends PlanGrant>(grants: readonly G[]): DontAllowPlan<G> {
  const held = grants.filter((g) => g.decision !== "deny");
  const strike = held.filter(restorable);
  const stay: DontAllowPlan<G>["stay"] = [];
  for (const g of held) {
    if (restorable(g) || stay.some((s) => s.cap === g.capability)) continue;
    stay.push({ cap: g.capability, from: g.grantedBy === "user" ? "install" : g.grantedBy === "dev" ? "dev" : "other" });
  }
  return { strike, stay };
}

/** The struck capabilities' tile names, once each, in the order they were struck. */
export const areasOf = (gs: readonly Pick<Grant, "capability">[]): string[] => [...new Set(gs.map((g) => tileName(g.capability)))];

/**
 * The agent part of the press: the yeses that reach only this app and come back whole with Undo, and the ones that stay
 * with why. The same plan as "Ask me first in <app>", so both presses always agree on what an agent yes here is.
 */
export function dontAllowAgents(yeses: readonly AppAgentYes[]): AppAskFirstPlan {
  return appAskFirstPlan(yeses);
}

const yesCount = (n: number): string => (n === 1 ? "1 permission" : `${n} permissions`);

/** Who the permissions belong to, once each: one name ("Claude Code"), or "agents" for more than one. */
function agentsWho(ys: readonly AppAgentYes[]): { who: string; one: boolean } {
  const names = [...new Set(ys.map((y) => y.hold.name))];
  return names.length === 1 ? { who: names[0] ?? "Agent", one: true } : { who: "agents", one: false };
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The permissions by name when there are one or two, else by count: "Claude Code's permission for Notes", "3 permissions". */
function yesesNamed(app: string, ys: readonly AppAgentYes[]): string {
  return ys.length <= 2 ? andList(ys.map((y) => yesName(y, app))) : yesCount(ys.length);
}

/** The line beside the button: what it takes and that the app (and its agents) ask again. */
export function dontAllowText(app: string, strike: readonly Pick<Grant, "capability">[], agents: readonly AppAgentYes[] = []): string {
  if (!agents.length) return `Takes back what you allowed when ${app} asked: ${andList(areasOf(strike))}. It asks again next time, and you can undo this for 10 minutes.`;
  const lets = agents.length === 1 ? "lets" : "let";
  const yeses = `${yesesNamed(app, agents)}, which ${lets} ${agents.length === 1 ? "an agent" : "agents"} use ${app} without asking`;
  if (!strike.length) return `Takes back ${yeses}. Agents ask you again next time, and you can undo this for 10 minutes.`;
  return `Takes back what you allowed when ${app} asked: ${andList(areasOf(strike))}, and ${yeses}. ${app} and agents ask again next time, and you can undo this for 10 minutes.`;
}

/** The button's full name for screen readers. */
export function dontAllowLabel(app: string, strike: readonly Pick<Grant, "capability">[], agents: readonly AppAgentYes[] = []): string {
  const n = strike.length;
  const perms = n === 1 ? "1 permission" : `${n} permissions`;
  if (!agents.length) return `Don't allow any of it: revoke ${perms} so ${app} asks before it uses ${andList(areasOf(strike))}. You can undo it for 10 minutes.`;
  const ag = `${agents.length === 1 ? "1 agent permission" : `${agents.length} agent permissions`}`;
  if (!n) return `Don't allow any of it: revoke ${ag} so agents ask before they use ${app}. You can undo it for 10 minutes.`;
  return `Don't allow any of it: revoke ${perms} and ${ag} so ${app} asks before it uses ${andList(areasOf(strike))} and agents ask before they use ${app}. You can undo it for 10 minutes.`;
}

/** The agent permissions the press leaves, and why: "Agents keep 1 permission here: Agent's permission for every app's actions (...)." */
export function dontAllowAgentStayText(app: string, stay: AppAskFirstPlan["stay"]): string {
  if (!stay.length) return "";
  return `Agents keep ${yesCount(stay.length)} here: ${andList(appStayItems(app, stay))}.`;
}

/** What the press leaves, and why each is not taken here. Empty when nothing stays. */
export function dontAllowStayText(stay: DontAllowPlan["stay"]): string {
  if (!stay.length) return "";
  const parts: string[] = [];
  const say = (from: DontAllowPlan["stay"][number]["from"], why: string) => {
    const names = stay.filter((s) => s.from === from).map((s) => tileName(s.cap)).filter((n, i, all) => all.indexOf(n) === i);
    if (!names.length) return;
    parts.push(`${andList(names)} ${names.length === 1 ? "was" : "were"} ${why}, so ${names.length === 1 ? "it stays" : "they stay"}.`);
  };
  say("install", "allowed when you installed it");
  say("dev", "allowed by its linked dev folder");
  say("other", "allowed in a way Mini can't put back");
  const n = stay.length;
  return `${parts.join(" ")} Revoke ${n === 1 ? "it on its tile" : "each on its tile"} if you want to; that can't be undone.`;
}

/** What the press says once it struck these grants (and these agent permissions). */
export function dontAllowStruckText(app: string, struck: readonly Pick<Grant, "capability">[], agents: readonly AppAgentYes[] = []): string {
  if (!agents.length) return `${app} can no longer reach ${andList(areasOf(struck))}. It asks again next time.`;
  const { who, one } = agentsWho(agents);
  const ask = `${who} will ask before ${one ? "it uses" : "they use"} ${app}`;
  if (!struck.length) return `${cap(ask)}. ${yesCount(agents.length)} revoked.`;
  return `${app} can no longer reach ${andList(areasOf(struck))}, and ${ask}. ${app} asks again next time.`;
}

/**
 * What its Undo says: everything back, or how many and why the rest could not come back. `agents` is the agent part:
 * the yeses put back and how many the press struck.
 */
export function dontAllowRestoredText(
  app: string, back: readonly Pick<Grant, "capability">[], of: number, refusal?: string,
  agents: { back: readonly AppAgentYes[]; of: number } = { back: [], of: 0 },
): string {
  const got = back.length + agents.back.length;
  const all = of + agents.of;
  if (!got) return `Nothing was put back. ${refusal ?? ""}`.trim();
  const reach = back.length ? `${app} can reach ${andList(areasOf(back))} again.` : "";
  const asks = agents.back.length ? `${cap(agentsWho(agents.back).who)} can use ${app} without asking again.` : "";
  if (got === all) return [reach, asks].filter(Boolean).join(" ");
  const head = agents.of ? `Put back ${got} of the ${all} you revoked.` : `Put back ${got} of ${all} permissions.`;
  return [head, reach, asks, refusal ?? ""].filter(Boolean).join(" ");
}


/**
 * What the line after a press says about its undo (portal.html#touch, Installed: "Undo for 10 minutes: tick an area
 * again"). With areas that can come back on their own from the map, it says a press on one puts back just that one.
 */
export function dontAllowUndoText(tickable: boolean, areas: number): string {
  if (!tickable || !areas) return "You can undo this for 10 minutes.";
  return areas === 1
    ? "You can undo this for 10 minutes, or press the area on the map again to put it back."
    : "You can undo this for 10 minutes, or press an area on the map again to put just that one back.";
}
