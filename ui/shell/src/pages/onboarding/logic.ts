// First-run logic (pure, unit tested in tests/flows.test.ts and tests/onboarding.express.ui.test.ts).
import type { AccountNode, CatalogEntry } from "@mini/types";
import type { DetectedAgent, DetectedState, DetectedView, EnvProvider, InstallReview, LocalPortalStatus, ModelProvider, ProviderDiscovery } from "../../api/client";

export type Start = "me" | "org" | "portal";
export type Step = "welcome" | "workspace" | "engine" | "apps" | "model" | "account" | "managed" | "portal" | "done";

/** Every run opens the same way: Welcome, which asks who it is for, then the name of the personal workspace. */
const OPENING: Step[] = ["welcome", "workspace"];
/** Every run closes the same way: browser engine, starter apps, the agent's model. */
const CLOSING: Step[] = ["engine", "apps", "model"];
/**
 * One flow. The card picked on Welcome says what sits in the middle: nothing (`me`, not now), joining a portal (`org`), or starting
 * one on this computer or a server first (`portal`). `done` ends each.
 * The recovery key is not a step any more: it is a non-blocking pill on `done` (and in Settings, Privacy and data).
 */
export const FLOWS: Record<Start, Step[]> = {
  me: [...OPENING, ...CLOSING],
  org: [...OPENING, "account", "managed", ...CLOSING],
  portal: [...OPENING, "portal", "account", "managed", ...CLOSING],
};
/** Quick start (personal only): Welcome, then straight to `done` with the full starter pack. */
export const EXPRESS: Step[] = ["welcome"];
/** "I have an invite": read it, join, and `done`. `managed` only shows when something is left to choose or to wait for. */
export const INVITED: Step[] = ["welcome", "account", "managed"];

/** The steps of a run. Setting up a portal has no short way. `without` leaves out a step that would ask nothing here. */
export const flowOf = (start: Start, express = false, without?: Step): Step[] => {
  const flow = !express || start === "portal" ? FLOWS[start] : start === "me" ? EXPRESS : INVITED;
  return without ? flow.filter((s) => s !== without) : flow;
};

export const stepInfo = (start: Start, step: Step, express = false, without?: Step) => {
  const f = flowOf(start, express, without);
  return { index: step === "done" ? f.length : f.indexOf(step) + 1, total: f.length };
};
export const nextStep = (start: Start, step: Step, express = false, without?: Step): Step => { const f = flowOf(start, express, without); return f[f.indexOf(step) + 1] ?? "done"; };
export const prevStep = (start: Start, step: Step, express = false, without?: Step): Step | undefined => {
  const f = flowOf(start, express, without);
  return step === "done" ? f[f.length - 1] : f[f.indexOf(step) - 1];
};

// ---------------------------------------------------------------- welcome: three paths as cards (flow ONB-02)
export interface WelcomePath { v: Start; icon: string; title: string; sub: string; detail: string; lead?: true }
/** Welcome's cards, lead first: For me is the large card, the two team paths sit beside it. */
export const WELCOME_PATHS: WelcomePath[] = [
  { v: "me", icon: "user", title: "For me", sub: "Your own workspace, kept on this computer.", detail: "Quick start adds the starter apps and connects an AI service if this computer has one. If that service is online, what you ask it goes there. Then you say what you want to do first.", lead: true },
  { v: "org", icon: "org", title: "Join my organisation", sub: "With the invite link you were sent, or your work email.", detail: "You see who invited you and where before you join. Your own workspace stays on this computer." },
  { v: "portal", icon: "server", title: "Set up a team portal", sub: "Start one on this computer in one click, or on your own server.", detail: "Next you name your personal workspace, then start the portal and create its first account." },
];

/** Where an arrow, Home or End key moves the choice in a group of `n` (wrapping); undefined for any other key. */
export function moveChoice(key: string, i: number, n: number): number | undefined {
  if (n <= 0) return undefined;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  const d = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
  return d ? (i + d + n) % n : undefined;
}

// ---------------------------------------------------------------- resume after a quit
/** What first run remembers between launches: the path, the step, quick start or not, the apps and the workspace name. */
export interface JoinedDestination { org: string; workspace: string }
export interface Progress { start: Start; step: Step; apps?: string[]; express?: boolean; name?: string; connectedAccount?: string; joinedDestination?: JoinedDestination; v: 1 }
export const PROGRESS_KEY = "mini.onboarding.progress";
const STARTS: Start[] = ["me", "org", "portal"];
/** Steps of older builds that are gone now: resume at the first step after Welcome instead of starting over. */
const RETIRED = ["recovery", "team"];

/** Parse stored progress; anything unknown or stale falls back to the start (`welcome`, or `undefined` when unusable). */
export function parseProgress(raw: unknown): Progress | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Partial<Progress> & { step?: string };
  if (p.v !== 1 || !STARTS.includes(p.start as Start)) return undefined;
  const start = p.start as Start;
  const express = p.express === true && start !== "portal" ? true : undefined;
  const flow = flowOf(start, express);
  const step: Step = p.step === "done" || flow.includes(p.step as Step) ? (p.step as Step)
    : typeof p.step === "string" && RETIRED.includes(p.step) && !express ? (flow[1] ?? "welcome")
    : "welcome";
  const apps = Array.isArray(p.apps) ? p.apps.filter((x): x is string => typeof x === "string").slice(0, 64) : undefined;
  const name = typeof p.name === "string" ? p.name.slice(0, MAX_NAME) : undefined;
  const out: Progress = { v: 1, start, step, apps };
  if (express) out.express = true;
  if (name !== undefined) out.name = name;
  if (start !== "me" && typeof p.connectedAccount === "string" && p.connectedAccount.length > 0 && p.connectedAccount.length <= 256) out.connectedAccount = p.connectedAccount;
  const dest = p.joinedDestination;
  if (out.connectedAccount && dest && typeof dest.org === "string" && dest.org.length > 0 && dest.org.length <= 256
    && typeof dest.workspace === "string" && dest.workspace.length > 0 && dest.workspace.length <= 256) {
    out.joinedDestination = { org: dest.org, workspace: dest.workspace };
  }
  return out;
}

/** Only destinations offered inside the connected Portal account. Labels are not used as identifiers. */
export function teamDestinations(account: AccountNode) {
  const prefix = `${account.id}/`;
  const slug = (value?: string) => value && /^[a-z0-9][a-z0-9-]*$/.test(value) ? value : "";
  const rows = account.orgs.flatMap((org) => org.workspaces.map((workspace) => ({
    org: org.id,
    workspace: workspace.id.startsWith(prefix) ? workspace.id : prefix + workspace.id,
    label: `${org.name.trim()} · ${workspace.name.trim()}`,
    path: slug(org.slug) && slug(workspace.slug) ? `${org.slug}/${workspace.slug}` : "",
  })));
  const group = (label: string) => label.normalize("NFC").toLowerCase();
  return rows.map(({ path, ...row }) => {
    const matches = rows.filter(other => group(other.label) === group(row.label));
    if (matches.length === 1) return row;
    if (path && matches.filter(other => other.path === path).length === 1) return { ...row, label: `${row.label} · ${path}` };
    // Older hosts may not include slugs. Use only enough of the workspace reference to distinguish this choice.
    const id = row.workspace.slice(prefix.length);
    let length = 6;
    while (length < id.length && matches.some(other => other.workspace !== row.workspace &&
      other.workspace.slice(prefix.length).slice(-length) === id.slice(-length))) length++;
    return { ...row, label: `${row.label} · ref ${id.slice(-length)}` };
  });
}

export const destinationKey = (d: JoinedDestination) => JSON.stringify([d.org, d.workspace]);

// ---------------------------------------------------------------- workspace name
export const DEFAULT_WORKSPACE = "Personal";
export const MAX_NAME = 60;
/** A message for the workspace name field, or `undefined` when it can be used. */
export function nameProblem(name: string): string | undefined {
  const t = name.trim();
  if (!t) return "Give your workspace a name.";
  if (t.length > MAX_NAME) return `Keep it under ${MAX_NAME} characters.`;
  return undefined;
}
/** What to do with the local workspace: nothing, rename the active one, or create one. */
export function workspacePlan(name: string, local: { id: string; name: string }[], active?: string): { kind: "keep" } | { kind: "rename"; id: string } | { kind: "create" } {
  const t = name.trim();
  const cur = local.find((w) => w.id === active) ?? local[0];
  if (!cur) return { kind: "create" };
  return cur.name === t ? { kind: "keep" } : { kind: "rename", id: cur.id };
}

// ---------------------------------------------------------------- starter apps
/** The starter pack, in sidebar order: about half of the apps that come with Mini. The rest are in the Library, and a goal adds its own. */
export const DEFAULT_APPS = ["dashboard", "browser", "agent", "notes", "editor", "terminal", "files", "sysmon", "recipes", "teamboard", "vault", "builder", "platform"];
const base = (e: Pick<CatalogEntry, "packageId" | "name">) => (e.packageId.split(".").pop() ?? e.name).toLowerCase();

/** Apps offered on first run: the local (built-in) catalog, without browser engines (the engine step offers those). */
export const localEntries = (all: CatalogEntry[]) => all.filter((e) => e.source === "local" && !/\.engine\./.test(e.packageId));

/** First-party apps preselected for first run; already installed ones are left out. */
export function defaultSelection(entries: CatalogEntry[]): string[] {
  return sortFirstParty(entries).filter((e) => !e.installed && DEFAULT_APPS.includes(base(e))).map((e) => e.packageId);
}

/** What each built-in app is for, in a few plain words: the starter list has one line for each, and an app's own description is a paragraph. */
const APP_LINES: Record<string, string> = {
  dashboard: "Your day at a glance", browser: "Tabs, reading and downloads", agent: "Does the work, asks first", notes: "Write, link and share",
  editor: "Code and text files", terminal: "Command line, kept open", files: "Your folders", sysmon: "What Mini is using", recipes: "Tasks to run again",
  teamboard: "Tasks, yours or shared", vault: "Passwords and keys", builder: "Make your own app", platform: "Lets the Agent use Mini",
  canvas: "Sketch together", capital: "Plan your hours", checkin: "Project check-ins", creative: "Brainstorm and vote", focus: "A quiet timer",
  island: "What is running, up top", people: "Your own contacts, on this device", moldable: "Look inside a system", testing: "Check that web APIs answer right", portal: "Your organisations", reader: "Read PDFs", remote: "Controls for the app you use",
  schedule: "Your team's week", "theme-dusk": "A plum theme", voice: "Talk to Mini",
  habits: "Tick what you do regularly", chores: "When you last did a job, and what is due", spending: "Where the month's money goes", flashcards: "Learn words, names and facts",
  bills: "What is due, and what it costs a year", cookbook: "Dishes, the week and one shopping list", keepintouch: "Birthdays, and who to say hello to", belongings: "Warranties, serial numbers, who has it",
  trips: "Plan, bookings and packing in one place", sharedcosts: "Who paid, and who owes whom",
  workouts: "Sets, runs and how it is going", invoices: "Write an invoice, and see who has paid", watchread: "Films, series and books for later",
  qrcodes: "QR codes for links, Wi-Fi and more", countdowns: "Days until, and days since", vehicles: "Fuel, service and papers that run out", texttools: "Tidy, sort, count and compare text",
};
/** An app's one line on the apps step. One Mini has no words for (an organisation's own) gives the first sentence of its description. */
export function appLine(e: Pick<CatalogEntry, "packageId" | "name" | "description">): string {
  const first = (e.description ?? "").split(/(?<=[.!?])\s/)[0].replace(/\.$/, "");
  return APP_LINES[base(e)] ?? first;
}

/** Order the first-party apps the way the sidebar lists them, then the rest by name. */
export function sortFirstParty(entries: CatalogEntry[]): CatalogEntry[] {
  const rank = (e: CatalogEntry) => { const i = DEFAULT_APPS.indexOf(base(e)); return i < 0 ? 99 : i; };
  return [...entries].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The Dashboard's package id among installed app ids, if there is one. */
export const dashboardId = (ids: string[]) => ids.find((id) => id.split(".").pop() === "dashboard");

export type RowState = "waiting" | "installing" | "installed" | "review" | "skipped" | "failed";
/** Plain words for an install row. */
export const ROW_TEXT: Record<RowState, string> = { waiting: "Waiting", installing: "Installing", installed: "Ready", review: "Needs your review", skipped: "Skipped", failed: "Failed" };
/** Rows that have finished one way or another. */
export const settledCount = (rows: Record<string, RowState>) => Object.values(rows).filter((v) => v !== "waiting" && v !== "installing").length;

/** An app the locked sidebar lists during setup: wanted, not in the app list yet, and either waiting or downloading. */
export interface PendingApp { entry: CatalogEntry; state: "queued" | "installing" }
/**
 * What setup has picked but the app list does not hold yet, in sidebar order. `wanted` undefined: nothing picked so far.
 * A finished download stays `installing` until the app list has it, so its place in the sidebar is never empty.
 * Failed and skipped apps are not coming, so they leave.
 */
export function pendingApps(entries: CatalogEntry[], wanted: string[] | undefined, installedIds: string[], rows: Record<string, RowState> = {}): PendingApp[] {
  if (!wanted) return [];
  return sortFirstParty(localEntries(entries))
    .filter((e) => wanted.includes(e.packageId) && !e.installed && !installedIds.includes(e.packageId))
    .filter((e) => rows[e.packageId] !== "failed" && rows[e.packageId] !== "skipped")
    .map((e): PendingApp => ({ entry: e, state: rows[e.packageId] === "installing" || rows[e.packageId] === "installed" ? "installing" : "queued" }));
}

export interface InstallOutcome { installed: string[]; reviews: InstallReview[]; failed: { name: string; error: string }[] }

/** Number of permissions the person is asked about across several reviews (automatic ones excluded). */
export const askCount = (reviews: InstallReview[]) => reviews.reduce((n, r) => n + r.capabilities.filter((c) => !c.autoGranted).length, 0);

/** Which account was just connected: the newest one that was not there before. */
export function newAccountId(before: string[], after: { id: string; portalUrl: string }[], portalUrl?: string): string | undefined {
  const fresh = after.filter((a) => !before.includes(a.id));
  const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  const matches = portalUrl ? after.filter((a) => norm(a.portalUrl) === norm(portalUrl)) : fresh;
  return matches.length === 1 ? matches[0]?.id : undefined;
}

// ---------------------------------------------------------------- zero-config models
export type AutoConnect = { kind: string };

/**
 * What Quick start connects on its own: nothing when a provider is already set up; else the first reachable local
 * runtime that has models (on-device first, nothing leaves the computer), else a reachable runtime without models
 * yet. A key in the environment is never connected here: it is usable where it is set (see `usableEnvKeys`).
 */
export function pickAutoConnect(d: ProviderDiscovery, providers: Pick<ModelProvider, "kind">[]): AutoConnect | undefined {
  if (providers.length) return undefined;
  const live = d.runtimes.filter((r) => r.reachable);
  const withModels = live.find((r) => r.models.length > 0);
  if (withModels) return { kind: withModels.kind };
  return live[0] ? { kind: live[0].kind } : undefined;
}

/** "Ollama · 3 models on this computer". */
export function runtimeLabel(r: ProviderDiscovery["runtimes"][number]): string {
  if (!r.reachable) return `${r.label} · not running`;
  const n = r.models.length;
  return `${r.label} · ${n === 0 ? "running, no models yet" : `${n} ${n === 1 ? "model" : "models"} on this computer`}`;
}
/** What a 1-click connect is called in messages. */
export const autoConnectName = (d: ProviderDiscovery, a: AutoConnect) => d.runtimes.find((r) => r.kind === a.kind)?.label ?? a.kind;
/** Is the provider a discovered item would create already connected? */
export const isConnected = (kind: string, providers: Pick<ModelProvider, "kind">[]) => providers.some((p) => p.kind === kind);
/** Apps that work right away without a model (the reassuring copy on Skip). */
export const NO_MODEL_APPS = ["Browser", "Notes", "Files", "Editor", "Terminal", "Recipes", "Vault", "Board"];

// ---------------------------------------------------------------- 1-click team portal
export const DEFAULT_LISTEN = "127.0.0.1:7420";
/** A message for the listen address, or `undefined` when it is `host:port`. */
export function listenProblem(listen: string): string | undefined {
  const m = /^([a-z0-9.-]+|\[[0-9a-f:]+\]):(\d{1,5})$/i.exec(listen.trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) return "Use host:port, like 127.0.0.1:7420.";
  return undefined;
}
/** The address Mini connects to: the host's answer, else the listen address over http (0.0.0.0 means this computer). */
export function portalUrlOf(st: Pick<LocalPortalStatus, "listenUrl"> | undefined, listen: string): string {
  if (st?.listenUrl) return st.listenUrl.replace(/\/+$/, "");
  return `http://${listen.trim().replace(/^0\.0\.0\.0:/, "127.0.0.1:")}`;
}
/** The command for operators who host the portal on another server. */
export const portalCommand = (listen: string, seedDemo: boolean) => `mini portal --data ~/mini-portal --listen ${listen.trim() || DEFAULT_LISTEN}${seedDemo ? " --seed-demo" : ""}`;

// ------------------------------------------------------------------ coding agents Mini already detected (the same source as Settings, Models)

/** Detected agents that can take a turn now: ready, switched on for the Agent, and with at least one model. */
export const usableAgents = (v?: DetectedView): DetectedAgent[] =>
  (v?.agents ?? []).filter((a) => a.state === "ready" && a.registration?.allowTurns === true && (a.registration.status?.models.length ?? 0) > 0);
/** Detected agents still being checked: they may yet become usable. */
export const pendingAgents = (v?: DetectedView): DetectedAgent[] => (v?.agents ?? []).filter((a) => a.state === "checking");
/** Keys found in the environment that Settings lists: not already covered by a provider of the person's own. */
export const shownEnvKeys = (v?: DetectedView): EnvProvider[] => (v?.envProviders ?? []).filter((p) => !p.coveredByOwn);
/** Where an environment key stands, in the same terms as a detected tool: it has models, it failed, or it is still being checked. */
export const envKeyState = (p: Pick<EnvProvider, "models" | "reason">): DetectedState => (p.reason ? "unreachable" : p.models.length > 0 ? "ready" : "checking");
/** Environment keys that can serve a model call now: they have models and no reason. */
export const usableEnvKeys = (v?: DetectedView): EnvProvider[] => shownEnvKeys(v).filter((p) => envKeyState(p) === "ready");
/** Environment keys whose models are still being fetched. */
export const pendingEnvKeys = (v?: DetectedView): EnvProvider[] => shownEnvKeys(v).filter((p) => envKeyState(p) === "checking");
/** The line under an environment key: where it comes from, and that nothing is stored. */
export const envKeySub = (p: Pick<EnvProvider, "envVar" | "reason">): string => p.reason ?? `Read from $${p.envVar} each time. Nothing is stored.`;
/** "Has a model": a saved provider, a detected agent that is ready, or a key in the environment that has models. */
export const hasModel = (providers: Pick<ModelProvider, "kind">[], v?: DetectedView): boolean =>
  providers.length > 0 || usableAgents(v).length > 0 || usableEnvKeys(v).length > 0;
/** The ready agents' names for a sentence: "Claude Code", "Claude Code and Codex", "Claude Code, Codex and Gemini". */
export function agentSummary(agents: Pick<DetectedAgent, "name">[]): string {
  const n = agents.map((a) => a.name);
  return n.length < 2 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

// ------------------------------------------------------------------ detected tools, one row per tool
/** The tool an agent belongs to: its detection id up to the first colon (`claude:naga` is a profile of `claude`). */
const toolKey = (a: Pick<DetectedAgent, "id">) => a.id.split(":")[0];
/** "Claude Code - naga" reads as the tool "Claude Code". */
const toolName = (a: Pick<DetectedAgent, "name">) => a.name.replace(/\s+[-\u2013\u00b7]\s+.*$/, "");

export interface AgentGroup {
  key: string;
  /** The tool's name; a lone account keeps its full name. */
  tool: string;
  agents: DetectedAgent[];
  /** The combined state: ready if any account is ready; else checking if any is; else the worst one. */
  state: DetectedState;
  counts: Partial<Record<DetectedState, number>>;
}
/** Worst first, for a group with nothing ready and nothing still checking. */
const WORST_FIRST: DetectedState[] = ["unreachable", "needsSignIn", "locked", "installed", "removed"];

/** One group per tool, in the order tools first appear. */
export function groupAgents(agents: DetectedAgent[]): AgentGroup[] {
  const by = new Map<string, DetectedAgent[]>();
  for (const a of agents) by.set(toolKey(a), [...(by.get(toolKey(a)) ?? []), a]);
  return [...by].map(([key, list]) => {
    const counts: AgentGroup["counts"] = {};
    for (const a of list) counts[a.state] = (counts[a.state] ?? 0) + 1;
    const state = counts.ready ? "ready" : counts.checking ? "checking" : (WORST_FIRST.find((x) => counts[x]) ?? list[0].state);
    return { key, tool: list.length === 1 ? list[0].name : toolName(list[0]), agents: list, state, counts };
  });
}

const COUNT_WORDS: Record<DetectedState, (n: number) => string> = {
  ready: (n) => `${n} ready`,
  checking: (n) => `${n} checking`,
  needsSignIn: (n) => `${n} ${n === 1 ? "needs" : "need"} sign-in`,
  unreachable: (n) => `${n} unreachable`,
  installed: (n) => `${n} installed`,
  locked: (n) => `${n} locked`,
  removed: (n) => `${n} removed`,
};
/** "7 accounts" when they agree, "7 accounts · 5 ready, 2 need sign-in" when they do not; empty for a lone account. */
export function groupSummary(g: AgentGroup): string {
  const n = g.agents.length;
  if (n < 2) return "";
  const parts = (Object.keys(g.counts) as DetectedState[]).map((k) => COUNT_WORDS[k](g.counts[k] ?? 0));
  return `${n} accounts${parts.length > 1 ? ` \u00b7 ${parts.join(", ")}` : ""}`;
}

/** "Found Claude Code and Codex, ready to use." from the names of what the person sees; long lists end in "N more". */
/** The model step's line when tools are installed but none can be used yet, so it never says "nothing found" above their rows. */
export function notReadySummary(agents: Pick<DetectedAgent, "id" | "name" | "state">[]): string {
  const signIn = [...new Set(agents.filter((a) => a.state === "needsSignIn").map((a) => a.name))];
  return signIn.length && signIn.length < 3 ? `Sign in to ${agentSummary(signIn.map((name) => ({ name })))}, add a key below, or do it later.`
    : "None of these is ready yet. Add a key below, or do it later.";
}

export function foundSummary(names: string[]): string {
  const n = [...new Set(names)];
  if (!n.length) return "";
  const list = n.length <= 3 ? n : [...n.slice(0, 2), `${n.length - 2} more`];
  const text = list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return `Found ${text}, ready to use.`;
}
