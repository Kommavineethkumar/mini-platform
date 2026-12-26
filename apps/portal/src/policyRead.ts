// Policy you can read (Labs, `labsPolicyRead`): an organisation's policy for Mini as plain sentences a person can read, each
// with what it changes for them and where it comes from. One table of writers turns a policy area's values into sentences,
// so a member reading the published policy and an admin editing a draft read exactly the same words.
//
// Read only. Nothing here saves, publishes or sends anything: it turns values already on screen into words, and compares a
// draft with the published version so an admin can see which lines would loosen what members may do.
import { agentSite } from "@mini/types/agentSites";
import { AREAS, FIELDS, asStain, enforcerOf, enforcementNote, adminWaitMinutes, jsonToForm, stainCanon, type Enforcer, type FieldSpec, type PolicyArea, type RiskRule, type Values } from "./policy";

/** The Portal app's own Labs switch (manifest setting `labsPolicyRead`, off by default; also in Settings › Labs). */
export const POLICY_READ_SETTING = "labsPolicyRead";
export const policyReadOn = (settings: Record<string, unknown> | undefined | null): boolean => settings?.[POLICY_READ_SETTING] === true;

export interface PolicySentence {
  /** Stable id: `area.key`, or `area.key:<action>` for one high-risk rule. */
  id: string;
  area: PolicyArea;
  key: string;
  /** The rule in one plain sentence, written to the person it applies to. */
  text: string;
  /** What it changes for you, when that is not already plain from the sentence. */
  forYou?: string;
  /** The organisation decided this for you: a choice you would otherwise make is taken away or limited. */
  locks: boolean;
  /** The value is Mini's default (nothing was set, or it was set to what Mini does anyway). */
  isDefault: boolean;
  enforcer: Enforcer;
  /** "Enforced by Mini on members' devices." and friends, from the policy model. */
  enforcement: string;
}

type Said = { text: string; forYou?: string; locks?: boolean };
type Writer = (v: any) => Said;

const quote = (s: string) => `“${s}”`;
const list = (xs: string[]): string => xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
const days = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "day" : "days"}`;
const bytes = (n: number): string => {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let i = 0, x = n;
  while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
  return i === 0 ? `${n.toLocaleString("en")} bytes` : `${Number.isInteger(x) ? x : x.toFixed(1)} ${units[i]}`;
};
export const minutes = (n: number): string => n % 1440 === 0 ? days(n / 1440) : n % 60 === 0 ? `${n / 60} ${n === 60 ? "hour" : "hours"}` : `${n} ${n === 1 ? "minute" : "minutes"}`;

const RETENTION_THING: Record<string, [string, string]> = {
  transcripts: ["Chats and transcripts", "chats and transcripts"],
  audit: ["The activity log on your device", "the activity log on your device"],
  history: ["Browsing history", "browsing history"],
};
const retentionMax = (thing: string): Writer => (n: number) => {
  const [Big, small] = RETENTION_THING[thing];
  return n > 0 ? { text: `${Big} ${thing === "transcripts" ? "are" : "is"} kept at most ${days(n)}.`, forYou: "You can choose a shorter time, not a longer one.", locks: true } : { text: `You choose how long to keep ${small}.` };
};
const retentionMin = (thing: string): Writer => (n: number) => {
  const [, small] = RETENTION_THING[thing];
  return n > 0 ? { text: `Nothing in ${small} is deleted before ${days(n)}, even if you ask.`, forYou: "This hold wins over any limit, yours or the organisation's.", locks: true } : { text: `There is no hold on ${small}.` };
};

const AUDIENCE_WHEN: Record<string, string> = {
  "audience.person": "when you are at an unlocked Mini",
  "audience.locked": "while Mini is locked",
  "audience.presenting": "while you are presenting",
  "audience.team": "on team dashboards and wall displays",
};
const audience = (key: string): Writer => (v: string) => {
  const when = AUDIENCE_WHEN[key];
  const text = v === "redacted" ? `Widgets hide what apps mark private ${when}.` : v === "glance" ? `Widgets show only one line ${when}.` : v === "hidden" ? `Widgets show nothing ${when}.` : `Widgets may show everything ${when}.`;
  return v === "full" ? { text } : { text, forYou: "You can choose to show less than this, never more.", locks: true };
};

const allow = (yes: string, no: string, noForYou?: string, yesForYou?: string): Writer => (on: boolean) => on ? { text: yes, forYou: yesForYou } : { text: no, forYou: noForYou, locks: true };

/** Entries of the agent's sites that Mini can't read, in one sentence for whoever looks at the list; "" when it reads them all. */
export function unreadSites(entries: readonly string[]): string {
  const no = entries.filter((x) => !agentSite(x)), shown = no.slice(0, 5).map((x) => quote(x.length > 80 ? `${x.slice(0, 80)}…` : x));
  return no.length ? `Mini can't read ${list(no.length > 5 ? [...shown, `${no.length - 5} more`] : shown)}, so ${no.length === 1 ? "it allows" : "they allow"} nothing.` : "";
}

/** One writer per policy key. A key without a writer still reads, as "Title: value." (see `fallback`). */
const WRITERS: Record<string, Writer> = {
  "agent.allowAsk": allow("You may let the agent work with “Ask first”, where it asks before changing anything.", "You can't choose “Ask first” for the agent.", "It is not offered when you start the agent."),
  "agent.allowFull": allow("You may let the agent make changes in Mini without asking. It still asks before anything leaves Mini or is deleted.", "You can't let the agent make changes without asking.", "The agent asks before it changes anything, or only reads."),
  "agent.allowRead": allow("You may set the agent to “Look only”, where it changes nothing.", "You can't choose “Look only” for the agent."),
  "agent.fullModeForGuests": (on: boolean) => on ? { text: "Guests may let the agent make changes in Mini without asking too.", forYou: "This matters only if your role is guest." } : { text: "For guests the agent asks first, or only looks.", forYou: "This matters only if your role is guest.", locks: true },
  "agent.stain": (v: unknown) => {
    const r = asStain(v);
    if (r.decision === "blocked") return { text: "The agent can't send text it took from a web page.", forYou: "The request is refused; nobody can approve it.", locks: true };
    if (r.decision === "admin") return { text: `When the agent wants to send text it took from a web page, ${r.routeTo === "admins" ? "an admin" : "an approver"} must approve it first.`, forYou: `The agent waits; the request goes to ${r.routeTo === "admins" ? "admins" : "approvers"}, who may allow it once and aim to answer within ${minutes(adminWaitMinutes(r.slaMinutes))}.`, locks: true };
    return { text: "When the agent wants to send text it took from a web page, you decide each time." };
  },
  "agent.domains": (xs: string[]) => {
    if (!xs.length) return { text: "The agent may act on any site you let it." };
    const read = xs.filter((x) => agentSite(x)), unread = unreadSites(xs);
    return { text: `The agent may act ${read.length ? `only on ${list(read)}` : "on no site"}.${unread ? ` ${unread}` : ""}`, forYou: `${read.length ? "On any other site it does nothing. " : ""}You can still open any site yourself.`, locks: true };
  },

  "browser.allowExtensions": allow("You may install browser extensions.", "You can't install browser extensions."),
  "browser.httpsOnly": (on: boolean) => on ? { text: "The Browser opens only sites that use HTTPS.", forYou: "A site that opens over plain http is refused. Addresses on this computer still work.", locks: true } : { text: "The Browser opens sites over plain http too." },
  "browser.downloads": (v: string) => v === "allow" ? { text: "Downloads from sites go ahead without asking." } : v === "block" ? { text: "Downloads from sites are marked blocked.", forYou: "The file may already be saved, so this is not a guarantee yet.", locks: true } : { text: "The Browser tells you where each download came from and asks first." },
  "browser.blockedDomains": (xs: string[]) => xs.length ? { text: `The Browser won't open ${list(xs)}, or anything under ${xs.length === 1 ? "it" : "them"}.`, locks: true } : { text: "No sites are blocked." },

  "data.auditRetentionDays": (n: number) => ({ text: `Audit records are kept for ${days(n)}.` }),
  "data.allowExport": allow("You may export organisation data from apps.", "You can't export organisation data from apps."),
  "data.syncEnabled": allow("Organisation workspaces sync between your devices.", "Organisation workspaces don't sync between devices.", "Work you do on one device stays on that device."),
  "data.blockSecretsInPrompts": (on: boolean) => on ? { text: "Passwords, API keys and tokens in a prompt are replaced with [secret] before a model sees them." } : { text: "Secrets in a prompt reach the model as written.", forYou: "Take care not to paste passwords or keys into a prompt." },
  "data.retention.transcripts.maxDays": retentionMax("transcripts"),
  "data.retention.transcripts.minDays": retentionMin("transcripts"),
  "data.retention.audit.maxDays": retentionMax("audit"),
  "data.retention.audit.minDays": retentionMin("audit"),
  "data.retention.history.maxDays": retentionMax("history"),
  "data.retention.history.minDays": retentionMin("history"),
  "data.snapshotPayloadLimitBytes": (n: number) => n > 0 ? { text: `Shared snapshots may hold up to ${bytes(n)} in all.`, forYou: "Revoked and expired snapshots count until they are removed.", locks: true } : { text: "There is no storage limit for shared snapshots." },
  "data.defaultSnapshotRetentionDays": (n: number) => n > 0 ? { text: `A snapshot you share lasts ${days(n)} unless you pick another time.` } : { text: "A snapshot you share lasts until someone deletes it, unless you pick a time." },
  "data.maxSnapshotRetentionDays": (n: number) => n > 0 ? { text: `You may keep a shared snapshot at most ${days(n)}.`, locks: true } : { text: "You may keep a shared snapshot as long as you like." },

  "models.allowedProviders": (xs: string[]) => {
    const all = FIELDS.models.find((f) => f.key === "allowedProviders") as Extract<FieldSpec, { kind: "multi" }>;
    if (all.options.every((o) => xs.includes(o.value))) return { text: "You may use any model provider." };
    const names = all.options.filter((o) => xs.includes(o.value)).map((o) => o.label);
    return { text: names.length ? `In organisation workspaces you may use only ${list(names)}.` : "No model provider is allowed in organisation workspaces.", forYou: "Other providers are not offered there.", locks: true };
  },
  "models.allowOwnKeys": allow("You may add your own model keys.", "You can't add your own model keys.", "Only the providers your organisation configures work."),
  "models.defaultModel": (v: string) => v.trim() ? { text: `When you haven't picked a model, ${quote(v.trim())} is used.`, forYou: "A model you pick still wins." } : { text: "You pick your own model." },
  "models.maxTokensPerRun": (n: number) => n > 0 ? { text: `An agent run may use at most ${n.toLocaleString("en")} tokens.`, forYou: "A longer run stops at the limit.", locks: true } : { text: "There is no token limit on an agent run." },

  "devices.minVersion": (v: string) => v.trim() ? { text: `Mini ${v.trim()} or newer is required.`, forYou: "An older Mini is warned first, then blocked.", locks: true } : { text: "Any version of Mini may sign in." },
  "devices.blockAfterDays": (n: number) => ({ text: `A device that stays out of date is blocked after ${days(n)}.` }),
  "devices.requireEncryption": (on: boolean) => on ? { text: "Disk encryption is required for organisation workspaces.", locks: true } : { text: "Disk encryption is not required." },
  "devices.allowDeveloperMode": allow("You may turn on developer mode.", "Developer mode is locked off, and every inspector is refused."),
  "devices.allowDesktopControl": allow("Apps you allow may read and press controls in other programs, asking each time.", "Apps may not read or press controls in other programs."),
  "devices.approval": (v: string) => v === "auto" ? { text: "A new device signs in at once." } : v === "manual" ? { text: "An admin approves each new device before it signs in.", locks: true } : { text: "A new device signs in at once if it runs the minimum version; otherwise an admin approves it." },

  "dashboard.startPage": (v: string) => v === "dashboard" ? { text: "Mini opens on the Dashboard for everyone.", forYou: "Your start page is fixed by your organisation and shows a lock in Settings › General.", locks: true } : v === "newtab" ? { text: "Mini opens on a new tab, not the Dashboard.", forYou: "Your start page is fixed by your organisation and shows a lock in Settings › General.", locks: true } : { text: "You choose where Mini opens." },
  "dashboard.inlineApprovals": (v: string) => v === "on" ? { text: "Approve and Deny always show on the Dashboard.", locks: true } : v === "off" ? { text: "Approve and Deny don't show on the Dashboard.", forYou: "You decide requests in Requests.", locks: true } : { text: "You choose whether Approve and Deny show on the Dashboard." },
  "dashboard.audience.person": audience("audience.person"),
  "dashboard.audience.locked": audience("audience.locked"),
  "dashboard.audience.presenting": audience("audience.presenting"),
  "dashboard.audience.team": audience("audience.team"),
  "dashboard.proactive": (v: string) => v === "off" ? { text: "Mini suggests no widgets in organisation workspaces.", locks: true } : { text: "Mini may suggest widgets to add or build, from counts kept on your computer." },

  "background.allow": allow("You may keep Mini running in the background and start it at login.", "Mini can't run in the background or start at login.", "Both switches are locked off in Settings."),
  "topbar.proactive": allow("Apps may show alerts in the top bar, if you allowed it when you added them.", "Apps can't show alerts in the top bar.", "Requests and notifications an app asks for still reach you."),
  "services.allowThirdParty": allow("You may turn on services from outside Mini's own apps.", "Services from outside Mini's own apps can't be turned on and don't run.", "Mini's own services are not affected."),
  "notifications.details": (v: string) => v === "never" ? { text: "Notifications show only the app and a short line.", forYou: "Your Show details switch is locked off.", locks: true } : { text: "You choose whether notifications include the request or message text." },

  "apps.autoUpdate": (v: string) => v === "click" ? { text: "Apps update when you click the update icon.", locks: true } : v === "auto-safe" ? { text: "Apps update by themselves when an update adds no new permissions and has been out for 12 hours.", locks: true } : v === "off" ? { text: "Apps don't update, not even from the Library.", locks: true } : { text: "You choose how each app updates." },
  "apps.pins": (xs: string[]) => xs.length ? { text: `${xs.length === 1 ? "This app stays" : "These apps stay"} on a set version: ${list(xs)}.`, forYou: "Newer versions are not offered.", locks: true } : { text: "No app is held to a version." },

  "publishing.publishRequires": (v: string) => v === "developer" ? { text: "Only developers, admins and owners may publish apps.", locks: true } : { text: "Any member except guests may publish apps." },
  "publishing.approverCanApproveOrg": (on: boolean) => on ? { text: "Approvers may approve apps for the whole organisation." } : { text: "Only owners and admins may approve apps for the whole organisation." },
  "publishing.memberShare": (on: boolean) => on ? { text: "Members may share their own apps in their workspace right away." } : { text: "An admin approves an app before a member shares it in their workspace.", locks: true },
};

/** One high-risk rule as a sentence. */
export function ruleSentence(r: RiskRule): Said {
  const who = r.appliesTo && r.appliesTo !== "Everyone" ? ` (for ${r.appliesTo})` : "";
  if (r.decision === "blocked") return { text: `Agents may never ${quote(r.action)}${who}.`, forYou: "The request is refused; nobody can approve it.", locks: true };
  if (r.decision === "member") return { text: `When an agent wants to ${quote(r.action)}${who}, you decide.` };
  return { text: `When an agent wants to ${quote(r.action)}${who}, ${r.routeTo === "admins" ? "an admin" : "an approver"} must approve it first.`, forYou: `The agent waits; the request goes to ${r.routeTo === "admins" ? "admins" : "approvers"}, who aim to answer within ${minutes(adminWaitMinutes(r.slaMinutes))}.`, locks: true };
}

const fallback = (f: FieldSpec, v: unknown): Said => {
  if (f.kind === "toggle") return { text: `${f.title}: ${v ? "on" : "off"}.` };
  if (f.kind === "select") return { text: `${f.title}: ${f.options.find((o) => o.value === v)?.label ?? String(v)}.` };
  if (f.kind === "number") return { text: `${f.title}: ${v}${f.unit ? ` ${f.unit}` : ""}.` };
  if (Array.isArray(v)) return { text: `${f.title}: ${v.length ? v.join(", ") : "none"}.` };
  return { text: `${f.title}: ${v === "" || v == null ? "not set" : String(v)}.` };
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Every key of a policy area as sentences, from form values (an admin's draft) — rules give one sentence each. */
export function sentencesFromValues(area: PolicyArea, values: Values): PolicySentence[] {
  const out: PolicySentence[] = [];
  for (const f of FIELDS[area]) {
    const v = values[f.key] ?? f.default;
    const base = { area, key: f.key, enforcer: enforcerOf(area, f.key), enforcement: enforcementNote(area, f.key) };
    if (f.kind === "rules") {
      const rules = (v as RiskRule[]).filter((r) => r.action.trim());
      if (!rules.length) out.push({ ...base, id: `${area}.${f.key}`, text: "No organisation rule covers high-risk agent actions; your own settings decide.", locks: false, isDefault: true });
      for (const r of rules) { const s = ruleSentence(r); out.push({ ...base, id: `${area}.${f.key}:${r.action}`, text: s.text, forYou: s.forYou, locks: !!s.locks, isDefault: false }); }
      continue;
    }
    const w = WRITERS[`${area}.${f.key}`];
    const s = w ? w(v) : fallback(f, v);
    const isDefault = f.kind === "stain" ? same(stainCanon(v), stainCanon(f.default)) : same(v, f.default);
    // A lock means the organisation decided it; Mini's own default (guests start without Full mode) is not theirs.
    out.push({ ...base, id: `${area}.${f.key}`, text: s.text, forYou: s.forYou, locks: !!s.locks && !isDefault, isDefault });
  }
  return out;
}

/** The stored (published or draft) JSON of an area as sentences. Unknown or malformed values read as Mini's default. */
export const sentencesFor = (area: PolicyArea, json: unknown): PolicySentence[] => sentencesFromValues(area, jsonToForm(area, json).values);

// ---------------------------------------------------------------- the person's view: what the published policy sets

export interface PublishedArea { version: number; publishedAt?: number; publishedBy?: string | { name?: string | null } | null; json?: unknown }

export interface PolicyReading {
  area: PolicyArea;
  label: string;
  version?: number;
  publishedAt?: number;
  publishedBy?: string;
  sentences: PolicySentence[];
}

const byName = (p: PublishedArea["publishedBy"]): string | undefined => (typeof p === "object" && p ? p.name ?? undefined : undefined) || undefined;

/**
 * The published policy, area by area, in sentences. With `withDefaults` off (the default) an area shows only what the
 * organisation set away from Mini's defaults, and an area with nothing set is left out.
 */
export function readPublished(policies: Record<string, PublishedArea | null | undefined>, withDefaults = false): PolicyReading[] {
  const out: PolicyReading[] = [];
  for (const a of AREAS) {
    const p = policies[a.id];
    const all = sentencesFor(a.id, p?.json);
    const sentences = withDefaults ? all : all.filter((s) => !s.isDefault);
    if (!sentences.length) continue;
    out.push({ area: a.id, label: a.label, version: p?.version, publishedAt: p?.publishedAt, publishedBy: byName(p?.publishedBy), sentences });
  }
  return out;
}

/** "Agent policy v3" or, with nothing published for that area, "Mini's default". */
export function sourceLine(r: Pick<PolicyReading, "label" | "version">, orgName: string): string {
  return r.version ? `${orgName} · ${r.label} policy v${r.version}` : `Mini's default · nothing published for ${r.label.toLowerCase()}`;
}

// ---------------------------------------------------------------- the admin's view: which lines a draft changes, and which way

export type Change = "added" | "removed" | "tighter" | "looser" | "changed";

/** For a key, the values from loosest to strictest (selects, and the decision of `agent.stain`). */
const ORDER: Record<string, string[]> = {
  "agent.stain": ["member", "admin", "blocked"],
  "browser.downloads": ["allow", "ask", "block"],
  "devices.approval": ["auto", "if_compliant", "manual"],
  "notifications.details": ["allow", "never"],
  "publishing.publishRequires": ["member", "developer"],
  "dashboard.audience.person": ["full", "redacted", "glance", "hidden"],
  "dashboard.audience.locked": ["full", "redacted", "glance", "hidden"],
  "dashboard.audience.presenting": ["full", "redacted", "glance", "hidden"],
  "dashboard.audience.team": ["full", "redacted", "glance", "hidden"],
  "dashboard.proactive": ["on", "off"],
};
/** Toggles where `true` is the stricter value (every other toggle allows something when on). */
const STRICT_WHEN_ON = new Set(["browser.httpsOnly", "data.blockSecretsInPrompts", "devices.requireEncryption"]);
/** Numbers where 0 means "no limit" and a smaller positive number is stricter. */
const CAP = new Set(["models.maxTokensPerRun", "data.retention.transcripts.maxDays", "data.retention.audit.maxDays", "data.retention.history.maxDays", "data.snapshotPayloadLimitBytes", "data.maxSnapshotRetentionDays"]);
const RULE_ORDER: RiskRule["decision"][] = ["member", "admin", "blocked"];

const subset = (a: string[], b: string[]) => a.every((x) => b.includes(x));

/** Which way one key moved from `before` to `after`: tighter (members may do less), looser (more), or just changed. */
export function direction(area: PolicyArea, key: string, before: unknown, after: unknown): Exclude<Change, "added" | "removed"> {
  const id = `${area}.${key}`;
  const f = FIELDS[area].find((x) => x.key === key);
  if (!f) return "changed";
  if (f.kind === "toggle") return STRICT_WHEN_ON.has(id) ? (after ? "tighter" : "looser") : (after ? "looser" : "tighter");
  if (f.kind === "stain") {
    // Between two Admin approves the route or the SLA changed: neither lets members do more or less.
    const i = ORDER[id].indexOf(asStain(before).decision), j = ORDER[id].indexOf(asStain(after).decision);
    return j > i ? "tighter" : j < i ? "looser" : "changed";
  }
  if (f.kind === "select" && ORDER[id]) {
    const i = ORDER[id].indexOf(String(before)), j = ORDER[id].indexOf(String(after));
    return i < 0 || j < 0 ? "changed" : j > i ? "tighter" : "looser";
  }
  if (f.kind === "select" && f.options.some((o) => o.value === "person")) {
    // "Each person chooses" is the loosest; a fixed choice takes the choice away. Between two fixed choices it only changed.
    if (before === "person") return "tighter";
    if (after === "person") return "looser";
    return "changed";
  }
  if (f.kind === "number" && CAP.has(id)) {
    const x = Number(before), y = Number(after);
    if (x === 0) return "tighter";
    if (y === 0) return "looser";
    return y < x ? "tighter" : "looser";
  }
  if (f.kind === "multi" || (f.kind === "tags" && id === "agent.domains")) {
    const a = before as string[], b = after as string[];
    if (id === "agent.domains") { if (!a.length) return "tighter"; if (!b.length) return "looser"; }
    if (subset(b, a)) return "tighter";
    if (subset(a, b)) return "looser";
    return "changed";
  }
  if (f.kind === "tags" && id === "browser.blockedDomains") {
    const a = before as string[], b = after as string[];
    if (subset(a, b)) return "tighter";
    if (subset(b, a)) return "looser";
    return "changed";
  }
  if (id === "devices.minVersion") {
    const v = (s: unknown) => String(s ?? "").trim();
    if (!v(before)) return "tighter";
    if (!v(after)) return "looser";
    const n = (s: string) => s.split(".").map(Number);
    const [p, q] = [n(v(before)), n(v(after))];
    for (let i = 0; i < 3; i++) if (p[i] !== q[i]) return (q[i] ?? 0) > (p[i] ?? 0) ? "tighter" : "looser";
    return "changed";
  }
  return "changed";
}

export interface ReadDiff { sentence: PolicySentence; change?: Change; was?: string }

/**
 * The draft's sentences, each marked with how it differs from the published policy. A removed rule comes back as its own
 * line (marked `removed`) so a loosening is never hidden by simply disappearing.
 */
export function readDraft(area: PolicyArea, publishedJson: unknown, draft: Values): ReadDiff[] {
  const before = jsonToForm(area, publishedJson).values;
  const was = sentencesFromValues(area, before);
  const now = sentencesFromValues(area, draft);
  const wasById = new Map(was.map((s) => [s.id, s]));
  const rulesKey = (s: PolicySentence) => s.id.includes(":");
  const oldRules = new Map(((before.highRisk as RiskRule[] | undefined) ?? []).map((r) => [r.action, r]));
  const out: ReadDiff[] = [];
  for (const s of now) {
    if (rulesKey(s)) {
      const action = s.id.slice(s.id.indexOf(":") + 1);
      const o = oldRules.get(action);
      const n = ((draft.highRisk as RiskRule[] | undefined) ?? []).find((r) => r.action === action);
      // A new rule that lets each person decide changes nothing for them; one that needs approval or blocks is tighter.
      if (!o) out.push({ sentence: s, change: n && n.decision !== "member" ? "tighter" : "added" });
      else if (n && !same(o, n)) {
        const i = RULE_ORDER.indexOf(o.decision), j = RULE_ORDER.indexOf(n.decision);
        out.push({ sentence: s, change: j > i ? "tighter" : j < i ? "looser" : "changed", was: wasById.get(s.id)?.text });
      } else out.push({ sentence: s });
      continue;
    }
    const prev = wasById.get(s.id);
    if (!prev || (prev.text === s.text && prev.forYou === s.forYou)) {
      // The "no rules" line comes and goes with the rules themselves, so it never counts as a change of its own.
      out.push({ sentence: s });
      continue;
    }
    // Same rule, other details (who approves text from web pages keeps its sentence when only the SLA moves): show the old details.
    out.push({ sentence: s, change: s.id.endsWith(".highRisk") ? undefined : direction(area, s.key, before[s.key], draft[s.key]), was: prev.text === s.text ? prev.forYou : prev.text });
  }
  for (const s of was) {
    if (!rulesKey(s) || now.some((x) => x.id === s.id)) continue;
    const r = oldRules.get(s.id.slice(s.id.indexOf(":") + 1));
    // Dropping a rule hands the decision back to each person: looser unless it only let members decide anyway.
    out.push({ sentence: { ...s, text: `Removed: ${s.text}` }, change: r && r.decision !== "member" ? "looser" : "removed", was: s.text });
  }
  return out;
}

/** How many lines of a draft loosen or tighten what members may do. */
export function tally(diff: ReadDiff[]): { tighter: number; looser: number; changed: number } {
  const t = { tighter: 0, looser: 0, changed: 0 };
  for (const d of diff) {
    if (d.change === "tighter") t.tighter++;
    else if (d.change === "looser") t.looser++;
    else if (d.change) t.changed++;
  }
  return t;
}

export const CHANGE_LABEL: Record<Change, string> = { added: "New", removed: "Removed", tighter: "Tighter", looser: "Looser", changed: "Changed" };
