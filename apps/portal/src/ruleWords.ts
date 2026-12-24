// A high-risk rule as one line a person can read: "Sending mail needs an approver, answer within 4 hours." The recorded action
// ("email.send", "terminal.run git push") is what the rule matches by; it stays in the dialog and the row's tooltip.
import type { RiskRule } from "./policy";
import { minutes } from "./policyRead";

const DOING: Record<string, string> = {
  send: "Sending", delete: "Deleting", remove: "Removing", write: "Changing", update: "Changing", edit: "Changing", create: "Adding", add: "Adding", publish: "Publishing", read: "Reading", share: "Sharing", install: "Installing",
};
const THING: Record<string, string> = { email: "mail", http: "web requests", net: "web requests", fs: "files" };

/** What an agent does when the rule applies: "Running “git push” in the terminal", "Deleting files", "Anything in notes". */
export function actionWords(action: string): string {
  const [id = "", ...rest] = action.trim().split(/\s+/);
  const said = rest.join(" ");
  const parts = id.toLowerCase().replace(/\.v\d+$/, "").split(".");
  const containing = said ? ` with “${said}” in it` : "";
  if (parts.join(".") === "terminal.run") return said ? `Running “${said}” in the terminal` : "Running a command in the terminal";
  const verb = DOING[parts.at(-1) ?? ""], noun = parts.at(-2);
  if (parts.length > 1 && parts.every((p, i) => /^[a-z]+$/.test(p) || (p === "*" && i === parts.length - 1))) {
    if (parts.length === 2 && parts[1] === "*") return `Anything in ${parts[0]}${containing}`;
    if (verb && noun) return `${verb} ${THING[noun] ?? noun}${containing}`;
  }
  return `“${action.trim()}”`;
}

/** One rule, whole. */
export function ruleWords(r: RiskRule): string {
  const does = actionWords(r.action), whom = r.appliesTo.trim() && r.appliesTo.trim().toLowerCase() !== "everyone" ? r.appliesTo.trim() : "";
  const subject = whom ? `For ${whom}: ${does.charAt(0).toLowerCase()}${does.slice(1)}` : does;
  if (r.decision === "blocked") return `${subject} is blocked.`;
  if (r.decision === "member") return `${subject} waits for the person’s own yes.`;
  const who = r.routeTo === "admins" ? "an admin" : "an approver";
  return `${subject} needs ${who}${r.slaMinutes >= 1 ? `, answer within ${minutes(Math.round(r.slaMinutes))}` : ""}.`;
}

/** What is wrong with a rule as typed, by field; `others` are the actions the other rules already name. */
export function ruleErrors(r: RiskRule, others: readonly string[]): { action?: string; slaMinutes?: string } {
  const action = r.action.trim();
  return {
    ...(!action ? { action: "Name what the agent does, for example terminal.run git push." } : others.includes(action) ? { action: "Another rule already names this action." } : {}),
    ...(r.decision === "admin" && !(r.slaMinutes >= 1 && r.slaMinutes <= 10_080) ? { slaMinutes: "Choose between 1 minute and 7 days." } : {}),
  };
}
