// A high-risk rule as one line a person can read: "Sending mail needs an approver, answer within 4 hours." The recorded action
// ("email.send", "terminal.run git push") is what the rule matches by; it stays in the dialog and the row's tooltip.
import type { RiskRule } from "./policy";
import { ORG_ROLES, ROLE_LABEL, type OrgRole } from "./perms";
import { minutes } from "./policyRead";

const DOING: Record<string, string> = {
  send: "Sending", delete: "Deleting", remove: "Removing", write: "Changing", update: "Changing", edit: "Changing", create: "Adding", add: "Adding", publish: "Publishing", read: "Reading", share: "Sharing", install: "Installing",
};
const THING: Record<string, string> = { email: "mail", http: "web requests", net: "web requests", fs: "files" };

/** Actions whose names do not say themselves, in the words the apps use for them. */
const KNOWN: Record<string, string> = {
  "browser.fill_form": "Filling in a form on a website", "browser.click": "Clicking on a web page", "browser.*": "Anything in the Browser",
  "files.trash.empty": "Emptying Trash in Files", "portal.page.publish": "Publishing a page to the organisation",
};
/** The actions the dialog offers by name, most often held first. Each is one an app of Mini declares; any other can be typed. */
export const COMMON_ACTIONS: readonly string[] = [
  "terminal.run", "terminal.run git push", "browser.fill_form", "browser.click", "browser.*", "files.write", "files.trash.empty", "notes.delete", "portal.page.publish",
];

/** What an agent does when the rule applies: "Running “git push” in the terminal", "Deleting files", "Anything in notes". */
export function actionWords(action: string): string {
  const [id = "", ...rest] = action.trim().split(/\s+/);
  const said = rest.join(" ");
  const plain = id.toLowerCase().replace(/\.v\d+$/, ""), parts = plain.split(".");
  const containing = said ? ` with “${said}” in it` : "";
  if (Object.hasOwn(KNOWN, plain)) return `${KNOWN[plain]}${containing}`;
  if (parts.join(".") === "terminal.run") return said ? `Running “${said}” in the terminal` : "Running a command in the terminal";
  const verb = DOING[parts.at(-1) ?? ""], noun = parts.at(-2);
  if (parts.length > 1 && parts.every((p, i) => /^[a-z]+$/.test(p) || (p === "*" && i === parts.length - 1))) {
    if (parts.length === 2 && parts[1] === "*") return `Anything in ${parts[0]}${containing}`;
    if (verb && noun) return `${verb} ${THING[noun] ?? noun}${containing}`;
  }
  return `“${action.trim()}”`;
}

/** Who a rule is for, as the host matches it (`policy_applies_to` in mini-contract): everyone, one role, or, for any other word, nobody. */
export function ruleAudience(appliesTo: string): OrgRole | "everyone" | null {
  const said = appliesTo.trim().toLowerCase();
  if (["", "everyone", "all", "anyone"].includes(said)) return "everyone";
  return ORG_ROLES.find((r) => r === said || r === said.replace(/s$/, "")) ?? null;
}

/** The choices for who a rule is for, kept as the host reads them ("Guests"). A word that names no role stays in the list until another is chosen. */
export function audienceOptions(appliesTo: string): { value: string; label: string }[] {
  const old = appliesTo.trim();
  return [{ value: "Everyone", label: "Everyone" }, ...ORG_ROLES.map((r) => ({ value: `${ROLE_LABEL[r]}s`, label: `${ROLE_LABEL[r]}s` })),
    ...(ruleAudience(old) === null ? [{ value: old, label: `“${old}”, which is not a role` }] : [])];
}
/** The choice that a rule's own words stand for: "guest" and "Guests" are the same one. */
export function audienceValue(appliesTo: string): string {
  const who = ruleAudience(appliesTo);
  return who === "everyone" ? "Everyone" : who ? `${ROLE_LABEL[who]}s` : appliesTo.trim();
}
/** Said where a rule is for a word that is no role, so it never applies. Empty for every other rule. */
export const nobodyWords = (r: Pick<RiskRule, "appliesTo">): string =>
  ruleAudience(r.appliesTo) === null ? `This rule applies to nobody: “${r.appliesTo.trim()}” is not a role.` : "";

/** One rule, whole. */
export function ruleWords(r: RiskRule): string {
  const does = actionWords(r.action), whom = ruleAudience(r.appliesTo) === "everyone" ? "" : audienceValue(r.appliesTo);
  const subject = whom ? `For ${whom}: ${does.charAt(0).toLowerCase()}${does.slice(1)}` : does;
  if (r.decision === "blocked") return `${subject} is blocked.`;
  if (r.decision === "member") return `${subject} waits for the person’s own yes.`;
  const who = r.routeTo === "admins" ? "an admin" : "an approver";
  return `${subject} needs ${who}${r.slaMinutes >= 1 ? `, answer within ${minutes(Math.round(r.slaMinutes))}` : ""}.`;
}

/** What publishing does to one rule, in the same sentences as the list of rules. `now` is missing for a rule that goes. */
export function ruleChange(was: RiskRule | undefined, now: RiskRule | undefined): { what: string; next: string; was: string } {
  if (now) return { what: was ? "Changed rule" : "New rule", next: ruleWords(now), was: was ? ruleWords(was) : "" };
  return { what: "Removed rule", next: was ? `${actionWords(was.action)} follows each person’s own settings again.` : "", was: was ? ruleWords(was) : "" };
}

/** What is wrong with a rule as typed, by field; `others` are the actions the other rules already name. */
export function ruleErrors(r: RiskRule, others: readonly string[]): { action?: string; slaMinutes?: string } {
  const action = r.action.trim();
  return {
    ...(!action ? { action: "Choose what the agent does, or name the action." } : others.includes(action) ? { action: "Another rule already names this action." } : {}),
    ...(r.decision === "admin" && !(r.slaMinutes >= 1 && r.slaMinutes <= 10_080) ? { slaMinutes: "Choose between 1 minute and 7 days." } : {}),
  };
}
