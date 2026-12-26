// Policy areas as structured forms. A policy is stored on the portal as a JSON object per area;
// the form is declared as data (FIELDS), so the same table drives the editor, validation, defaults and diffs.

export type PolicyArea = "agent" | "browser" | "data" | "models" | "devices" | "publishing" | "dashboard" | "background" | "topbar" | "services" | "notifications" | "apps";

export type PolicyGroup = "ai" | "apps" | "devices" | "look";

export const AREAS: { id: PolicyArea; label: string; group: PolicyGroup; /** What the policy does, in one line. */ blurb: string; /** Who notices it, in one line. */ affects: string }[] = [
  { id: "agent", label: "Agent", group: "ai", blurb: "What an agent may do on its own, what it has to ask about, and where it may act.", affects: "Everyone who uses an agent in an organisation workspace" },
  { id: "browser", label: "Browser", group: "apps", blurb: "Which sites the Browser opens, and what happens to downloads.", affects: "Everyone who uses the Browser in an organisation workspace" },
  { id: "data", label: "Data and sync", group: "devices", blurb: "How long things are kept, and what may leave the organisation.", affects: "Everyone in the organisation" },
  { id: "models", label: "Models", group: "ai", blurb: "Which AI providers people may use, and with whose key.", affects: "Everyone who uses AI in an organisation workspace" },
  { id: "devices", label: "Devices", group: "devices", blurb: "What a computer needs before it may join, and who lets it in.", affects: "Everyone, on each computer they use Mini on" },
  { id: "publishing", label: "Publishing", group: "apps", blurb: "Who may publish an app, and who has to approve it first.", affects: "People who publish apps, and the people who approve them" },
  { id: "dashboard", label: "Dashboard", group: "look", blurb: "Where Mini opens, and how much widgets may show when others can see the screen.", affects: "Everyone who opens the Dashboard in an organisation workspace" },
  { id: "background", label: "Background", group: "devices", blurb: "Whether Mini may keep running with no window open, and start with the computer.", affects: "Everyone, on each computer they use Mini on" },
  { id: "topbar", label: "Top bar", group: "look", blurb: "Whether apps may show an alert in the top bar when something happens. Anyone can still turn an app’s alerts off.", affects: "Everyone who has added an app that shows alerts" },
  { id: "services", label: "Services", group: "ai", blurb: "Whether apps made by others may keep working in the background.", affects: "Everyone who has added an app that is not one of Mini’s own" },
  { id: "notifications", label: "Notifications", group: "look", blurb: "How much a notification may say outside Mini’s window.", affects: "Everyone who gets notifications on their computer" },
  { id: "apps", label: "Apps", group: "apps", blurb: "How apps get new versions, and which ones stay on an older one.", affects: "Everyone who has an app installed" },
];

/** The policy areas under four plain headings, for the list beside the editor. Every area is in exactly one group (a test checks). */
export const AREA_GROUPS: { id: PolicyGroup; label: string; areas: typeof AREAS }[] = ([
  { id: "ai", label: "Agent and AI" },
  { id: "apps", label: "Apps and publishing" },
  { id: "devices", label: "Devices and data" },
  { id: "look", label: "Look and alerts" },
] as const).map((g) => ({ ...g, areas: AREAS.filter((a) => a.group === g.id) }));

/** Who acts on a key. `none` is shown as "Not enforced yet". Mirrors `ENFORCEMENT` in crates/mini-host/src/policy.rs (a test compares them). */
export type Enforcer = "host" | "app" | "portal" | "warn" | "none";
export const ENFORCEMENT: Record<string, Enforcer> = {
  "agent.allowAsk": "host", "agent.allowFull": "host", "agent.allowRead": "host", "agent.fullModeForGuests": "host", "agent.highRisk": "host", "agent.domains": "host", "agent.stain": "host",
  "browser.allowExtensions": "none", "browser.httpsOnly": "app", "browser.downloads": "app", "browser.blockedDomains": "app",
  "data.auditRetentionDays": "host", "data.allowExport": "none", "data.syncEnabled": "none", "data.blockSecretsInPrompts": "host",
  "data.retention.transcripts.maxDays": "host", "data.retention.transcripts.minDays": "host", "data.retention.audit.maxDays": "host", "data.retention.audit.minDays": "host",
  "data.retention.history.maxDays": "host", "data.retention.history.minDays": "host",
  "models.allowedProviders": "host", "models.allowOwnKeys": "host", "models.defaultModel": "host", "models.maxTokensPerRun": "host",
  "devices.minVersion": "warn", "devices.blockAfterDays": "none", "devices.requireEncryption": "none", "devices.approval": "portal",
  "devices.allowDeveloperMode": "host", "devices.allowDesktopControl": "host",
  "dashboard.startPage": "app", "dashboard.inlineApprovals": "app",
  "dashboard.audience.person": "host", "dashboard.audience.locked": "host", "dashboard.audience.presenting": "host", "dashboard.audience.team": "host",
  "dashboard.proactive": "host", "topbar.proactive": "host",
  "apps.autoUpdate": "host", "apps.pins": "host",
  "background.allow": "host", "services.allowThirdParty": "host",
  "notifications.details": "host",
  "publishing.publishRequires": "portal", "publishing.approverCanApproveOrg": "portal", "publishing.memberShare": "portal",
};
/**
 * Keys the portal server applies itself that the host's table does not list yet (it has nothing to do on devices).
 * Snapshot retention (owner decision 4): the portal sets a new snapshot's `expiresAt` from these. Kept apart so
 * ENFORCEMENT still mirrors crates/mini-host/src/policy.rs exactly; move them there when the host gains them.
 */
export const PORTAL_ENFORCEMENT: Record<string, Enforcer> = {
  "data.snapshotPayloadLimitBytes": "portal", "data.defaultSnapshotRetentionDays": "portal", "data.maxSnapshotRetentionDays": "portal",
};
const ENFORCER_NOTE: Record<Enforcer, string> = {
  host: "Enforced by Mini on members' devices.",
  app: "Enforced by the app on members' devices.",
  portal: "Enforced by this portal.",
  warn: "Members are warned; nothing is blocked.",
  none: "Not enforced yet.",
};
export const enforcerOf = (area: PolicyArea, key: string): Enforcer => ENFORCEMENT[`${area}.${key}`] ?? PORTAL_ENFORCEMENT[`${area}.${key}`] ?? "none";
export const enforcementNote = (area: PolicyArea, key: string): string => ENFORCER_NOTE[enforcerOf(area, key)];

export interface RiskRule {
  action: string;
  appliesTo: string;
  decision: "member" | "admin" | "blocked";
  routeTo: "approvers" | "admins";
  slaMinutes: number;
}
export const RULE_DECISIONS: { value: RiskRule["decision"]; label: string }[] = [
  { value: "member", label: "Member decides" },
  { value: "admin", label: "Admin approves" },
  { value: "blocked", label: "Blocked" },
];
export const ROUTES: { value: RiskRule["routeTo"]; label: string }[] = [{ value: "approvers", label: "Approvers" }, { value: "admins", label: "Admins" }];

/** `agent.stain` in the form: who decides a stained call, and for Admin approves who gets it and how fast. */
export type StainRule = Pick<RiskRule, "decision" | "routeTo" | "slaMinutes">;
export const DEFAULT_STAIN: StainRule = { decision: "member", routeTo: "approvers", slaMinutes: 30 };
/** A stored `agent.stain` read the way `stain_rule` in crates/mini-host/src/policy.rs reads it; `known` is false for a value it would count as member. */
export function parseStain(raw: unknown): { rule: StainRule; known: boolean } {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const word = typeof raw === "string" ? raw : typeof obj?.decision === "string" ? obj.decision : "";
  const d = word.trim().toLowerCase();
  const known = d === "member" || d === "admin" || d === "blocked";
  const sla = obj?.slaMinutes;
  return { known, rule: { decision: known ? (d as StainRule["decision"]) : "member", routeTo: obj?.routeTo === "admins" ? "admins" : "approvers", slaMinutes: typeof sla === "number" && Number.isInteger(sla) && sla > 0 ? sla : 30 } };
}
/** The rule in the form. `stored` is the value it was read from, kept so a save that does not touch the rule writes it back as it was. */
export type StainValue = StainRule & { stored?: unknown };
/** A form value (the rule, or a bare decision word) as the rule, unclamped so a half-typed SLA stays as typed. */
export const asStain = (v: unknown): StainValue => typeof v === "string" ? { ...DEFAULT_STAIN, decision: parseStain(v).rule.decision } : { ...DEFAULT_STAIN, ...(v as Partial<StainValue> | undefined) };
/** The one spelling of a rule: the plain word unless Admin approves goes somewhere other than approvers in 30 minutes, so existing orgs keep their string. Two values with the same spelling are the same rule to the host. */
export function stainCanon(v: unknown): string | StainRule {
  const r = asStain(v);
  return r.decision === "admin" && (r.routeTo !== DEFAULT_STAIN.routeTo || r.slaMinutes !== DEFAULT_STAIN.slaMinutes) ? { decision: "admin", routeTo: r.routeTo, slaMinutes: r.slaMinutes } : r.decision;
}
/** True while the form still holds the rule it read: nothing about it was edited, or every edit was undone. */
export function stainUntouched(v: unknown): boolean {
  const r = asStain(v);
  return r.stored !== undefined && JSON.stringify(stainCanon(parseStain(r.stored).rule)) === JSON.stringify(stainCanon(r));
}
/** What is stored: the value as it was read while the rule is untouched (a draft about another rule must not respell this one), else its one spelling. */
export function stainToJson(v: unknown): unknown {
  return stainUntouched(v) ? asStain(v).stored : stainCanon(v);
}
/** How long this Mac really holds a request for the admins: `invoke` in crates/mini-host/src/dispatch.rs keeps it between 10 minutes and 24 hours whatever the rule says. */
export const STAIN_SLA_MIN = 10, STAIN_SLA_MAX = 24 * 60;
export const STAIN_SLA_ERROR = "The time to answer must be a whole number of minutes, from 10 minutes to 24 hours (1440).";
/** A wait the host cannot read as a whole number (an emptied field, a fraction, a word) counts as its default there, so it does here too. */
export const adminWaitMinutes = (slaMinutes: unknown): number =>
  Math.min(STAIN_SLA_MAX, Math.max(STAIN_SLA_MIN, typeof slaMinutes === "number" && Number.isInteger(slaMinutes) ? slaMinutes : DEFAULT_STAIN.slaMinutes));

/** What widgets may show to each audience (design § 7.4): a ceiling, never a raise. Mirrors `dashboard_audience` in crates/mini-host/src/policy.rs. */
const AUDIENCE_LEVELS = [{ value: "full", label: "No limit" }, { value: "redacted", label: "Redacted" }, { value: "glance", label: "One line (glance)" }, { value: "hidden", label: "Hidden" }];
const AUDIENCE_FIELDS: FieldSpec[] = [
  { kind: "select", key: "audience.person", title: "Widgets for the person at an unlocked Mini", sub: "How much widgets show when only the person is looking.", options: AUDIENCE_LEVELS, default: "full" },
  { kind: "select", key: "audience.locked", title: "Widgets while Mini is locked", sub: "How much widgets show on a locked screen. People can choose less than this, never more.", options: AUDIENCE_LEVELS, default: "full" },
  { kind: "select", key: "audience.presenting", title: "Widgets while a person is presenting", sub: "How much widgets show while someone shares their screen with Presenting on.", options: AUDIENCE_LEVELS, default: "full" },
  { kind: "select", key: "audience.team", title: "Widgets on team dashboards and wall displays", sub: "How much widgets show on a screen that several people see.", options: AUDIENCE_LEVELS, default: "full" },
];

export type FieldValue = boolean | number | string | string[] | RiskRule[] | StainValue;
export type Values = Record<string, FieldValue>;

export type FieldSpec =
  | { kind: "toggle"; key: string; title: string; sub?: string; default: boolean }
  | { kind: "select"; key: string; title: string; sub?: string; options: { value: string; label: string }[]; default: string }
  | { kind: "multi"; key: string; title: string; sub?: string; options: { value: string; label: string }[]; default: string[] }
  | { kind: "number"; key: string; title: string; sub?: string; min: number; max: number; unit?: string; default: number }
  | { kind: "text"; key: string; title: string; sub?: string; placeholder?: string; pattern?: RegExp; patternHint?: string; default: string }
  | { kind: "tags"; key: string; title: string; sub?: string; placeholder?: string; default: string[] }
  | { kind: "rules"; key: string; title: string; sub?: string; default: RiskRule[] }
  | { kind: "stain"; key: string; title: string; sub?: string; default: StainRule };

const SEMVER = /^\d+\.\d+\.\d+$/;
const PIN = /^[a-z0-9][a-z0-9.-]{2,99}@\d+\.\d+\.\d+$/;
const DOMAIN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(\/[^\s]*)?$/i;

export const FIELDS: Record<PolicyArea, FieldSpec[]> = {
  agent: [
    { kind: "toggle", key: "allowAsk", title: "Ask first", sub: "The agent asks before changing anything.", default: true },
    { kind: "toggle", key: "allowFull", title: "Make changes in Mini", sub: "The agent goes ahead inside Mini. It still asks before anything leaves Mini or is deleted.", default: true },
    { kind: "toggle", key: "allowRead", title: "Look only", sub: "The agent may look at things but not change them.", default: true },
    { kind: "toggle", key: "fullModeForGuests", title: "Make changes in Mini, for guests", sub: "When off, an agent a guest uses always asks or only looks.", default: false },
    { kind: "rules", key: "highRisk", title: "High-risk actions", sub: "Name an action, and who has to agree before an agent does it.", default: [] },
    { kind: "stain", key: "stain", title: "Text from web pages", sub: "Who agrees before an agent sends on text it read on a web page. If an admin does and nobody answers in time, the request ends.", default: DEFAULT_STAIN },
    { kind: "tags", key: "domains", title: "Domains the agent may act on", sub: "The only sites an agent may act on. Empty means any site. People can still open every site themselves.", placeholder: "*.example.com", default: [] },
  ],
  browser: [
    { kind: "toggle", key: "allowExtensions", title: "Extensions", sub: "People may add extensions to the Browser.", default: true },
    { kind: "toggle", key: "httpsOnly", title: "HTTPS only", sub: "The Browser does not open sites without a secure connection. Addresses on the person’s own computer still work.", default: false },
    { kind: "select", key: "downloads", title: "Downloads", sub: "What happens when a site starts a download. Block marks the file as blocked, but it may already be saved.", options: [{ value: "ask", label: "Ask each time" }, { value: "allow", label: "Allow" }, { value: "block", label: "Block" }], default: "ask" },
    { kind: "tags", key: "blockedDomains", title: "Blocked domains", sub: "The Browser does not open these sites, or anything under them: example.com also covers www.example.com.", placeholder: "example.com", default: [] },
  ],
  data: [
    { kind: "number", key: "auditRetentionDays", title: "Audit retention", sub: "How long the activity log is kept.", min: 30, max: 3650, unit: "days", default: 365 },
    { kind: "toggle", key: "allowExport", title: "Allow export", sub: "People may save organisation data from an app to a file.", default: true },
    { kind: "toggle", key: "syncEnabled", title: "Sync", sub: "Organisation workspaces stay the same on every device a person uses.", default: true },
    { kind: "toggle", key: "blockSecretsInPrompts", title: "Keep secrets out of prompts", sub: "Passwords and keys found in a message are replaced with [secret] before an AI model sees them.", default: true },
    { kind: "number", key: "retention.transcripts.maxDays", title: "Chats and transcripts: keep at most", sub: "The longest a person may choose to keep these. 0 means no limit.", min: 0, max: 3650, unit: "days", default: 0 },
    { kind: "number", key: "retention.transcripts.minDays", title: "Chats and transcripts: keep at least", sub: "Nothing is deleted sooner, even when the longest time is shorter. 0 means people choose.", min: 0, max: 3650, unit: "days", default: 0 },
    { kind: "number", key: "retention.audit.maxDays", title: "Activity log on devices: keep at most", sub: "The longest a person may choose to keep these. 0 means no limit.", min: 0, max: 3650, unit: "days", default: 0 },
    { kind: "number", key: "retention.audit.minDays", title: "Activity log on devices: keep at least", sub: "Nothing is deleted sooner, even when the longest time is shorter. 0 means people choose.", min: 0, max: 3650, unit: "days", default: 0 },
    { kind: "number", key: "retention.history.maxDays", title: "Browsing history: keep at most", sub: "The longest a person may choose to keep these. 0 means no limit.", min: 0, max: 3650, unit: "days", default: 0 },
    { kind: "number", key: "retention.history.minDays", title: "Browsing history: keep at least", sub: "Nothing is deleted sooner, even when the longest time is shorter. 0 means people choose.", min: 0, max: 3650, unit: "days", default: 0 },
    { kind: "number", key: "snapshotPayloadLimitBytes", title: "Shared snapshot storage limit", sub: "How much space shared snapshots may take. Ended and taken back ones still count. 0 means no limit.", min: 0, max: 1_099_511_627_776, unit: "bytes", default: 0 },
    { kind: "number", key: "defaultSnapshotRetentionDays", title: "Shared snapshots: keep for", sub: "How long a new snapshot lasts unless its author picks another time. 0 keeps it until someone deletes it.", min: 0, max: 3650, unit: "days", default: 0 },
    { kind: "number", key: "maxSnapshotRetentionDays", title: "Shared snapshots: keep at most", sub: "The longest an author may keep a snapshot. 0 means no limit.", min: 0, max: 3650, unit: "days", default: 0 },
  ],
  models: [
    { kind: "multi", key: "allowedProviders", title: "Providers members may use", sub: "AI from any other provider does not run in organisation workspaces.", options: [{ value: "anthropic", label: "Anthropic" }, { value: "openai", label: "OpenAI" }, { value: "ollama", label: "Ollama (local)" }, { value: "openai_compatible", label: "OpenAI-compatible" }], default: ["anthropic", "openai", "ollama", "openai_compatible"] },
    { kind: "toggle", key: "allowOwnKeys", title: "Members may add their own keys", sub: "When off, people use only the providers the organisation has set up.", default: true },
    { kind: "text", key: "defaultModel", title: "Default model", sub: "Used until a person picks a model themselves. Empty means there is none.", placeholder: "claude-sonnet-4-5", default: "" },
    { kind: "number", key: "maxTokensPerRun", title: "Token limit per run", sub: "How much one agent run may use before it stops. 0 means no limit.", min: 0, max: 10_000_000, unit: "tokens", default: 0 },
  ],
  devices: [
    { kind: "text", key: "minVersion", title: "Minimum Mini version", sub: "People on an older Mini are asked to update. Write it as 1.4.0. Empty means any version.", placeholder: "1.4.0", pattern: SEMVER, patternHint: "Use the form 1.4.0.", default: "" },
    { kind: "number", key: "blockAfterDays", title: "Block out-of-date devices after", sub: "How long someone has to update before their computer is shut out.", min: 1, max: 365, unit: "days", default: 14 },
    { kind: "toggle", key: "requireEncryption", title: "Disk encryption", sub: "Organisation workspaces open only on a computer whose disk is encrypted.", default: false },
    { kind: "toggle", key: "allowDeveloperMode", title: "Developer mode", sub: "People may turn on developer mode, which can inspect web pages and apps.", default: true },
    { kind: "toggle", key: "allowDesktopControl", title: "Control of other programs", sub: "People may let an app read another program’s window and press its buttons. It asks each time.", default: true },
    { kind: "select", key: "approval", title: "Approve new devices", sub: "“If compliant” lets a computer in at once when its Mini is new enough, and asks an admin otherwise.", options: [{ value: "auto", label: "Automatically" }, { value: "if_compliant", label: "If compliant" }, { value: "manual", label: "An admin approves each one" }], default: "if_compliant" },
  ],
  dashboard: [
    { kind: "select", key: "startPage", title: "Start page", sub: "What people see first when Mini opens.", options: [{ value: "person", label: "Each person chooses" }, { value: "dashboard", label: "Dashboard" }, { value: "newtab", label: "New tab" }], default: "person" },
    { kind: "select", key: "inlineApprovals", title: "Approvals on the Dashboard", sub: "Whether people can approve and deny right on the Dashboard. When off, they do it in Requests.", options: [{ value: "person", label: "Each person chooses" }, { value: "on", label: "Always on" }, { value: "off", label: "Off" }], default: "person" },
    ...AUDIENCE_FIELDS,
    { kind: "select", key: "proactive", title: "Widget suggestions", sub: "Mini may suggest widgets that fit what a person does. What it goes by stays on their computer.", options: [{ value: "on", label: "Allowed" }, { value: "off", label: "Off" }], default: "on" },
  ],
  background: [
    { kind: "toggle", key: "allow", title: "Background Mini", sub: "People may keep Mini running with its window closed, and have it start when they sign in to their computer.", default: true },
  ],
  topbar: [
    { kind: "toggle", key: "proactive", title: "Alerts from apps", sub: "Apps a person allowed may show an alert in the top bar. When off, nobody sees them. Requests and notifications still arrive.", default: true },
  ],
  services: [
    { kind: "toggle", key: "allowThirdParty", title: "Third-party services", sub: "People may let apps made by others work in the background. When off, they stop for everyone. Mini’s own apps go on.", default: true },
  ],
  notifications: [
    { kind: "select", key: "details", title: "Details in notifications", sub: "People may choose to see the text itself. With Never, a notification says only the app and a short line such as “1 approval waiting”.", options: [{ value: "allow", label: "Each person chooses" }, { value: "never", label: "Never" }], default: "allow" },
  ],
  apps: [
    { kind: "select", key: "autoUpdate", title: "Updating apps", sub: "Who decides when an app gets a new version. “Automatic when safe” waits 12 hours and skips versions that ask for more access.", options: [{ value: "person", label: "Each person chooses" }, { value: "click", label: "Click to update" }, { value: "auto-safe", label: "Automatic when safe" }, { value: "off", label: "Off" }], default: "person" },
    { kind: "tags", key: "pins", title: "Pinned versions", sub: "These apps stay on the version written here, for example dev.mini.notes@1.2.0. Newer ones are not offered.", placeholder: "dev.mini.notes@1.2.0", default: [] },
  ],
  // Keys read by the portal server (crates/mini-portal/src/perm.rs `org_policy`).
  publishing: [
    { kind: "select", key: "publishRequires", title: "Who may publish", sub: "Guests can never publish an app.", options: [{ value: "member", label: "Any member except guests" }, { value: "developer", label: "Developers and above" }], default: "member" },
    { kind: "toggle", key: "approverCanApproveOrg", title: "Approvers may approve organisation listings", sub: "When off, only owners and admins can approve an app for the whole organisation.", default: false },
    // The same switch as Settings › Accounts and organisations in the shell (ui/shell/src/pages/settings/MemberSharing.tsx).
    { kind: "toggle", key: "memberShare", title: "Members share their own apps", sub: "People can share an app of their own in their workspace at once. When off, an admin approves it first. Apps already shared stay shared.", default: true },
  ],
};

export const DEFAULT_RULE: RiskRule = { action: "", appliesTo: "Everyone", decision: "admin", routeTo: "approvers", slaMinutes: 30 };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export function defaultValues(area: PolicyArea): Values {
  const v: Values = {};
  for (const f of FIELDS[area]) v[f.key] = clone(f.default) as FieldValue;
  return v;
}

function coerceRule(x: any): RiskRule | null {
  if (!x || typeof x !== "object" || typeof x.action !== "string" || !x.action.trim()) return null;
  const decision = x.decision === "member" || x.decision === "blocked" ? x.decision : "admin";
  const routeTo = x.routeTo === "admins" ? "admins" : "approvers";
  const sla = Number(x.slaMinutes);
  return { action: x.action.trim(), appliesTo: typeof x.appliesTo === "string" && x.appliesTo.trim() ? x.appliesTo.trim() : "Everyone", decision, routeTo, slaMinutes: Number.isFinite(sla) && sla > 0 ? Math.round(sla) : 30 };
}

export interface FormState { values: Values; /** keys the form does not know; written back untouched */ extra: Record<string, unknown>; warnings: string[] }

/** Portal JSON -> form values. Missing or wrongly typed fields fall back to the default and add a warning. */
export function jsonToForm(area: PolicyArea, json: unknown): FormState {
  const obj: Record<string, unknown> = json && typeof json === "object" && !Array.isArray(json) ? { ...(json as any) } : {};
  const warnings: string[] = [];
  if (json != null && (typeof json !== "object" || Array.isArray(json))) warnings.push("Stored policy was not an object; showing defaults.");
  const values: Values = {};
  // Devices: before the form wrote `approval`, a policy had the on/off switch `requireApproval`. Show it as the choice it meant and
  // do not write the old key back (the server reads `approval` first, so a leftover would only confuse the next person to read it).
  if (area === "devices" && "requireApproval" in obj) {
    if (typeof obj.approval !== "string" && typeof obj.requireApproval === "boolean") {
      obj.approval = obj.requireApproval ? "manual" : "auto";
      warnings.push(`This policy used the older "require approval" switch; it is shown as "${obj.approval === "manual" ? "An admin approves each one" : "Automatically"}".`);
    }
    delete obj.requireApproval;
  }
  for (const f of FIELDS[area]) {
    const raw = obj[f.key];
    delete obj[f.key];
    const bad = () => { if (raw !== undefined) warnings.push(`"${f.title}" had an unexpected value and was reset.`); values[f.key] = clone(f.default) as FieldValue; };
    switch (f.kind) {
      case "toggle": if (typeof raw === "boolean") values[f.key] = raw; else bad(); break;
      case "number": if (typeof raw === "number" && Number.isFinite(raw)) values[f.key] = raw; else bad(); break;
      case "text": if (typeof raw === "string") values[f.key] = raw; else bad(); break;
      case "select": if (typeof raw === "string" && f.options.some((o) => o.value === raw)) values[f.key] = raw; else bad(); break;
      case "multi": if (Array.isArray(raw) && raw.every((x) => typeof x === "string")) values[f.key] = raw.filter((x) => f.options.some((o) => o.value === x)); else bad(); break;
      case "tags":
        // Of the agent's sites, what is no text is shown as it stands: Mini holds agents to that list all the same, so "any site" would be wrong.
        if (Array.isArray(raw) && (f.key === "domains" || raw.every((x) => typeof x === "string"))) values[f.key] = [...new Set(raw.map((x) => (typeof x === "string" ? x.trim() : JSON.stringify(x))).filter(Boolean))];
        else bad();
        break;
      case "stain": {
        const { rule, known } = parseStain(raw);
        if (raw !== undefined && !known) warnings.push(`"${f.title}" had an unexpected value and was reset.`);
        // A value the host understands is kept beside the rule; one it does not is reset, as the warning says.
        values[f.key] = known ? { ...rule, stored: raw } : rule;
        break;
      }
      case "rules":
        if (Array.isArray(raw)) values[f.key] = raw.map(coerceRule).filter((r): r is RiskRule => !!r);
        else bad();
        break;
    }
  }
  return { values, extra: obj, warnings };
}

/** Form values -> portal JSON (unknown keys kept). */
export function formToJson(area: PolicyArea, values: Values, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = { ...extra };
  for (const f of FIELDS[area]) {
    const v = values[f.key];
    switch (f.kind) {
      case "number": out[f.key] = typeof v === "number" ? v : Number(v) || 0; break;
      case "tags": out[f.key] = [...new Set(((v as string[]) ?? []).map((x) => x.trim()).filter(Boolean))]; break;
      case "rules": out[f.key] = ((v as RiskRule[]) ?? []).map(coerceRule).filter((r): r is RiskRule => !!r); break;
      case "multi": out[f.key] = [...((v as string[]) ?? [])]; break;
      case "stain": out[f.key] = stainToJson(v); break;
      default: out[f.key] = v ?? f.default;
    }
  }
  return out;
}

/** Field key -> message. Empty object means valid. */
/** The first rule that cannot be saved: which one, which of its fields, and why. */
export function ruleProblem(rules: readonly RiskRule[]): { index: number; field: "action" | "slaMinutes"; problem: string } | undefined {
  const names = new Set<string>();
  for (const [index, r] of rules.entries()) {
    if (!r.action.trim()) return { index, field: "action", problem: "Every rule needs an action, for example terminal.run git push." };
    if (names.has(r.action)) return { index, field: "action", problem: `"${r.action}" appears twice.` };
    names.add(r.action);
    if (r.decision === "admin" && !(r.slaMinutes >= 1 && r.slaMinutes <= 10_080)) return { index, field: "slaMinutes", problem: "The time to answer must be between 1 minute and 7 days." };
  }
}

/** Each wrong setting by the name on the page, in the page's order; a rule in the high-risk table also by its number. */
export function namedProblems(area: PolicyArea, values: Values): [name: string, problem: string][] {
  const errors = validate(area, values);
  return FIELDS[area].flatMap((f): [string, string][] => {
    const problem = errors[f.key];
    if (!problem) return [];
    const at = f.kind === "rules" ? ruleProblem((values[f.key] as RiskRule[]) ?? []) : undefined;
    return [[at ? `${f.title}, rule ${at.index + 1}` : f.title, problem]];
  });
}

export function validate(area: PolicyArea, values: Values): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of FIELDS[area]) {
    const v = values[f.key];
    if (f.kind === "number") {
      if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < f.min || v > f.max) errors[f.key] = `Enter a whole number from ${f.min} to ${f.max}.`;
    } else if (f.kind === "text" && f.pattern) {
      if (typeof v === "string" && v.trim() && !f.pattern.test(v.trim())) errors[f.key] = f.patternHint ?? "Not a valid value.";
    } else if (f.kind === "tags" && f.key === "pins") {
      const bad = ((v as string[]) ?? []).find((d) => !PIN.test(d));
      if (bad) errors[f.key] = `"${bad}" is not an app id and version such as dev.mini.notes@1.2.0.`;
    } else if (f.kind === "tags" && (f.key === "domains" || f.key === "blockedDomains")) {
      const bad = ((v as string[]) ?? []).find((d) => !DOMAIN.test(d));
      if (bad) errors[f.key] = `"${bad}" is not a valid domain.`;
    } else if (f.kind === "multi") {
      if (!((v as string[]) ?? []).length) errors[f.key] = "Pick at least one.";
    } else if (f.kind === "stain") {
      const r = asStain(v);
      // A rule already in force is not held against a draft about something else; an edited one must be a wait this Mac keeps.
      if (r.decision === "admin" && !stainUntouched(r) && !(Number.isInteger(r.slaMinutes) && r.slaMinutes >= STAIN_SLA_MIN && r.slaMinutes <= STAIN_SLA_MAX)) errors[f.key] = STAIN_SLA_ERROR;
    } else if (f.kind === "rules") {
      const p = ruleProblem((v as RiskRule[]) ?? []);
      if (p) errors[f.key] = p.problem;
    }
  }
  // Data: the default snapshot lifetime cannot be longer than the maximum (0 is "until deleted", which is longer than any maximum).
  if (area === "data" && !errors.defaultSnapshotRetentionDays && !errors.maxSnapshotRetentionDays) {
    const d = values.defaultSnapshotRetentionDays as number, m = values.maxSnapshotRetentionDays as number;
    if (m > 0 && (d === 0 || d > m)) errors.defaultSnapshotRetentionDays = `Keep new snapshots for ${m} days or fewer, the maximum below.`;
  }
  // Agent: at least one mode must stay on.
  if (area === "agent" && !values.allowAsk && !values.allowFull && !values.allowRead) errors.allowAsk = "Keep at least one of these on: Ask first, Make changes in Mini or Look only.";
  return errors;
}

const show = (f: FieldSpec, v: unknown): string => {
  if (f.kind === "toggle") return v ? "on" : "off";
  if (f.kind === "select") return f.options.find((o) => o.value === v)?.label ?? String(v);
  if (f.kind === "number") return `${v}${f.unit ? " " + f.unit : ""}`;
  if (f.kind === "stain") { const r = asStain(v); return `${RULE_DECISIONS.find((d) => d.value === r.decision)?.label}${r.decision === "admin" ? ` (${r.routeTo}, answer within ${r.slaMinutes} min)` : ""}`; }
  return v === "" || v == null ? "empty" : String(v);
};
const ruleLine = (r: RiskRule) => `${r.action} → ${RULE_DECISIONS.find((d) => d.value === r.decision)?.label}${r.decision === "admin" ? ` (${r.routeTo}, answer within ${r.slaMinutes} min)` : ""}`;

/** Human-readable change list between two stored policies (for the draft badge and the publish impact note). */
export function diffPolicy(area: PolicyArea, before: unknown, after: unknown): string[] {
  const a = jsonToForm(area, before).values;
  const b = jsonToForm(area, after).values;
  const lines: string[] = [];
  for (const f of FIELDS[area]) {
    const x = a[f.key], y = b[f.key];
    if (f.kind === "tags" || f.kind === "multi") {
      const xs = new Set(x as string[]), ys = new Set(y as string[]);
      for (const t of ys) if (!xs.has(t)) lines.push(`+ ${f.title}: ${t}`);
      for (const t of xs) if (!ys.has(t)) lines.push(`− ${f.title}: ${t}`);
    } else if (f.kind === "rules") {
      const xr = new Map((x as RiskRule[]).map((r) => [r.action, r])), yr = new Map((y as RiskRule[]).map((r) => [r.action, r]));
      for (const [k, r] of yr) {
        const o = xr.get(k);
        if (!o) lines.push(`+ ${ruleLine(r)}`);
        else if (JSON.stringify(o) !== JSON.stringify(r)) lines.push(`~ ${ruleLine(r)}`);
      }
      for (const [k, r] of xr) if (!yr.has(k)) lines.push(`− ${r.action} (rule removed)`);
    } else if (f.kind === "stain" ? JSON.stringify(stainCanon(x)) !== JSON.stringify(stainCanon(y)) : JSON.stringify(x) !== JSON.stringify(y)) {
      lines.push(`~ ${f.title}: ${show(f, x)} → ${show(f, y)}`);
    }
  }
  return lines;
}

/** One setting that differs, in words: what it becomes and what it was. `was` is empty where there is only something added or taken away. */
export interface PolicyDelta { key: string; title: string; next: string; was: string; /** A high-risk rule that is added, changed or taken away: the page says it as a sentence (ruleWords.ts). */ rule?: { was?: RiskRule; now?: RiskRule } }

/** What a change does, setting by setting, for people to read before it is saved or published. The same comparison as `diffPolicy`. */
export function policyDelta(area: PolicyArea, before: unknown, after: unknown): PolicyDelta[] {
  const a = jsonToForm(area, before).values, b = jsonToForm(area, after).values;
  const says = (r: RiskRule | undefined) => (r ? decisionWords(r) : "no rule");
  return FIELDS[area].flatMap((f): PolicyDelta[] => {
    const x = a[f.key], y = b[f.key];
    if (f.kind === "tags" || f.kind === "multi") {
      const name = (v: string) => (f.kind === "multi" ? f.options.find((o) => o.value === v)?.label ?? v : v);
      const added = (y as string[]).filter((t) => !(x as string[]).includes(t)).map(name), gone = (x as string[]).filter((t) => !(y as string[]).includes(t)).map(name);
      const next = [added.length ? `adds ${added.join(", ")}` : "", gone.length ? `removes ${gone.join(", ")}` : ""].filter(Boolean).join("; ");
      return next ? [{ key: f.key, title: f.title, next, was: "" }] : [];
    }
    if (f.kind === "rules") {
      const xs = x as RiskRule[], ys = y as RiskRule[];
      return [...new Set([...ys, ...xs].map((r) => r.action))].flatMap((action) => {
        const old = xs.find((r) => r.action === action), now = ys.find((r) => r.action === action);
        return JSON.stringify(old) === JSON.stringify(now) ? [] : [{ key: f.key, title: `Agents doing “${action}”`, next: says(now), was: says(old), rule: { was: old, now } }];
      });
    }
    const same = f.kind === "stain" ? JSON.stringify(stainCanon(x)) === JSON.stringify(stainCanon(y)) : JSON.stringify(x) === JSON.stringify(y);
    return same ? [] : [{ key: f.key, title: f.title, next: deltaWords(f, y), was: deltaWords(f, x) }];
  });
}
/** "An admin approves, within 30 min": a decision and, for an admin's, who it goes to and how long they have. */
const decisionWords = (r: StainRule & { appliesTo?: string }): string =>
  (r.decision === "admin" ? `${r.routeTo === "admins" ? "an admin" : "an approver"} decides within ${r.slaMinutes} min` : r.decision === "blocked" ? "blocked" : "the person decides") + (r.appliesTo && r.appliesTo !== "Everyone" ? ` (${r.appliesTo})` : "");
const deltaWords = (f: FieldSpec, v: unknown): string => (f.kind === "stain" ? decisionWords(asStain(v)) : f.kind === "number" && v === 0 && f.sub?.includes("0 means no limit") ? "no limit" : show(f, v));

export interface PolicyRow { version: number; isDraft: boolean; json: unknown; publishedAt?: number; publishedBy?: string }

/** Latest published row, and the draft (if any). */
export function splitPolicyRows(rows: PolicyRow[]): { published?: PolicyRow; draft?: PolicyRow; history: PolicyRow[] } {
  const published = rows.filter((r) => !r.isDraft).sort((a, b) => b.version - a.version);
  const draft = rows.filter((r) => r.isDraft).sort((a, b) => b.version - a.version)[0];
  return { published: published[0], draft, history: published };
}

/** A saved draft of this area says something else than the rules in force, so publishing it would change them. */
export function draftWaits(area: PolicyArea, rows: readonly (PolicyRow & { area: string })[]): boolean {
  const { published, draft } = splitPolicyRows(rows.filter((r) => r.area === area));
  if (!draft) return false;
  const form = jsonToForm(area, draft.json);
  return policyDelta(area, published?.json, formToJson(area, form.values, form.extra)).length > 0;
}
