// Lab "What it can touch", round fifty-one: "Ask me first" for the agents in one app, on that app's Library page
// (portal.html#touch, Installed: "Don't allow any of it ... Undo for 10 minutes"). Settings, Privacy and data already has
// "Ask me first for all of it" and "... for what went unused" across every area (rounds thirty-seven and forty-seven), and
// an app's page has Revoke on each agent yes (round forty), but no single press made agents ask again in just this app.
// This file plans that press: every agent yes that reaches only this app and whose very same line the host puts back.
// A yes for every app's actions (`*`) is never in the press, because it reaches past this page; it stays and is named, with
// its own Revoke on its line. A harness's or an organisation's yes stays too, as on Settings. Pure data and words: it only
// reads and plans what to take away; nothing here makes a line or widens one.
import { USE_WINDOW_DAYS, andList } from "../common/touchMap";
import { isUnusedHold } from "../common/touchAgents";
import { isHarnessLine } from "../settings/trustLogic";
import { possessive, type AppAgentYes } from "./appAgentYeses";

/** Why a yes is left by the press. */
export type AppStayWhy = "every-app" | "locked" | "ledger";

/** What one press strikes, and what it leaves with why. */
export interface AppAskFirstPlan { strike: AppAgentYes[]; stay: { yes: AppAgentYes; why: AppStayWhy }[] }

/** What one press would strike and what it leaves, once each by line, in the section's order. Reads only. */
export function appAskFirstPlan(yeses: readonly AppAgentYes[]): AppAskFirstPlan {
  const seen = new Set<string>();
  const strike: AppAgentYes[] = [];
  const stay: AppAskFirstPlan["stay"] = [];
  for (const y of yeses) {
    if (seen.has(y.hold.line.id)) continue;
    seen.add(y.hold.line.id);
    if (y.hold.revoke === "locked") stay.push({ yes: y, why: "locked" });
    else if (y.hold.revoke !== "undo") stay.push({ yes: y, why: "ledger" });
    else if (y.everyApp) stay.push({ yes: y, why: "every-app" });
    else strike.push(y);
  }
  return { strike, stay };
}

/** The narrower press: the permissions the full press would strike that no agent used in 30 days, where Mini can tell. */
export function appUnusedPlan(yeses: readonly AppAgentYes[], now = Date.now()): AppAgentYes[] {
  return appAskFirstPlan(yeses).strike.filter((y) => isUnusedHold(y.hold, now));
}

/** One yes by whose it is and what it covers here: "Claude Code's permission for Notes", "Agent's permission for Delete note". */
export function yesName(y: AppAgentYes, app: string): string {
  const what = y.everyApp ? "every app's actions" : y.whole ? app : andList(y.actions.map((a) => a.title?.trim() || a.id));
  return `${possessive(y.hold.name)} permission for ${what || app}`;
}

const count = (n: number): string => (n === 1 ? "1 permission" : `${n} permissions`);
const whoOf = (ys: readonly AppAgentYes[]): { who: string; one: boolean } => {
  const names = [...new Set(ys.map((y) => y.hold.name))];
  return names.length === 1 ? { who: names[0] ?? "Agent", one: true } : { who: "Agents", one: false };
};

/** The line beside the press. */
export function appAskFirstText(app: string): string {
  return `Agents keep working, and ask you before they use ${app}.`;
}

/** The press's full name for screen readers: what it strikes and that it can be undone. */
export function appAskFirstLabel(app: string, strike: readonly AppAgentYes[]): string {
  return `Revoke ${count(strike.length)} so agents ask before they use ${app}. Permissions for every app stay. You can undo it for 10 minutes.`;
}

/** Each yes a press leaves, named with why it stays: "Agent's permission for List notes (set by your organisation)". */
export function appStayItems(app: string, stay: AppAskFirstPlan["stay"]): string[] {
  const why = (s: AppAskFirstPlan["stay"][number]): string => {
    if (s.why === "every-app") return `it reaches past ${app}, so revoke it on its own line`;
    if (s.why === "locked") return `set by ${s.yes.hold.line.locked?.orgName ?? "your organisation"}`;
    return isHarnessLine(s.yes.hold.line) ? "removing it ends the agent, so do it in Settings › Agent" : "remove it in Settings › Agent";
  };
  return stay.map((s) => `${yesName(s.yes, app)} (${why(s)})`);
}

/** What the press leaves, and why each one is not struck here. Empty when nothing stays. */
export function appAskFirstStayText(app: string, stay: AppAskFirstPlan["stay"]): string {
  if (!stay.length) return "";
  const items = appStayItems(app, stay);
  return `${stay.length === 1 ? "This leaves 1 permission" : `This leaves ${stay.length} permissions`}: ${andList(items)}.`;
}

/** What the press says once it struck these lines. */
export function appAskFirstStruckText(app: string, struck: readonly AppAgentYes[]): string {
  const { who, one } = whoOf(struck);
  return `${who} will ask before ${one ? "it uses" : "they use"} ${app}. ${count(struck.length)} revoked.`;
}

/** What its Undo says: every line back, or how many and why the rest could not come back. */
export function appAskFirstRestoredText(app: string, back: readonly AppAgentYes[], of: number, refusal?: string): string {
  if (!back.length) return `Nothing was put back. ${refusal ?? ""}`.trim();
  const { who } = whoOf(back);
  const head = back.length === of ? `Put back ${count(of)}.` : `Put back ${back.length} of ${count(of)}.`;
  return [head, `${who} can use ${app} without asking again.`, back.length === of ? "" : refusal ?? ""].filter(Boolean).join(" ");
}

const daysAgo = (at: number, now: number): number => Math.max(USE_WINDOW_DAYS, Math.floor((now - at) / 86_400_000));

/** The line beside the narrower press: which permissions here no agent used in 30 days. Empty when none. */
export function appUnusedText(app: string, unused: readonly AppAgentYes[], now = Date.now()): string {
  if (!unused.length) return "";
  const item = (y: AppAgentYes): string => {
    const at = y.hold.line.lastUsedAt;
    return `${yesName(y, app)} (${typeof at === "number" && y.hold.line.uses !== 0 ? `last used ${daysAgo(at, now)} days ago` : "not used"})`;
  };
  const head = unused.length === 1
    ? `1 permission here was not used by any agent in the last ${USE_WINDOW_DAYS} days`
    : `${unused.length} permissions here were not used by any agent in the last ${USE_WINDOW_DAYS} days`;
  return `${head}: ${andList(unused.map(item))}.`;
}

/** The narrower press's full name for screen readers. */
export function appUnusedLabel(app: string, unused: readonly AppAgentYes[]): string {
  return `Revoke the ${unused.length === 1 ? "permission" : `${unused.length} permissions`} no agent used in ${USE_WINDOW_DAYS} days, so agents ask before they use ${app} that way. Permissions in use stay. You can undo it for 10 minutes.`;
}
