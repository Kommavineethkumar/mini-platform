// TypeScript mirror of crates/mini-contract. Keep in sync; owned by the integrator.

export const MANIFEST_SCHEMA = "mini.app/v1";

export type ErrorCode =
  | "unauthenticated" | "forbidden" | "not_found" | "invalid_input" | "capability_not_declared"
  | "capability_not_granted" | "denied_by_rule" | "request_expired" | "request_denied" | "conflict"
  | "unsupported_role" | "worker_error" | "timeout" | "upstream_error" | "internal";

export interface MiniError { code: ErrorCode; message: string; detail?: unknown }

export type Slot = "full-page" | "pane" | "dock" | "sidebar-panel" | "topbar-island" | "window";
export type SideEffect = "none" | "local" | "external" | "destructive";
export type Handler = "worker" | "ui";

export interface ViewDef { id: string; title: string; slots: Slot[]; default?: Slot; /** Never discard this view's frame while hidden (CONTRACT § 5, "Frame lifecycle"). */ keepAlive?: boolean }
export interface ActionDef {
  id: string; title: string; description?: string;
  input?: unknown; output?: unknown;
  sideEffect: SideEffect; handler: Handler; timeoutMs?: number;
}
export interface CapabilityRequest { id: CapabilityId; reason?: string; [constraint: string]: unknown }
export interface SettingDef { key: string; type: "string" | "number" | "boolean" | "enum" | "secret"; title: string; description?: string; options?: string[]; default?: unknown }

export type CapabilityId =
  | "storage.kv" | "host.fs" | "host.pty" | "host.process" | "net.fetch" | "host.webview" | "vault" | "model"
  | "actions.invoke" | "notify" | "portal.api" | "shell.views" | "activity.read" | "browser.data"
  | "schedule" | "device.microphone" | "shell.sidebar" | "host.service";

export interface Manifest {
  schema: "mini.app/v1";
  id: string; name: string; version: string;
  publisher: { id: string; name: string };
  description?: string; icon?: string; category?: string;
  entry: { ui?: string; worker?: string };
  views: ViewDef[]; actions: ActionDef[]; capabilities: CapabilityRequest[]; settings?: SettingDef[];
  roles?: string[]; minHost?: string;
  /** Settings org admins configure for the app (org → workspace → project); see PORTAL_API § App configuration. */
  orgSettings?: OrgSettingDef[];
  /** Widgets for the Dashboard (CONTRACT § 3.7). */
  widgets?: WidgetDef[];
  /** Intents this app handles (CONTRACT § 3.8). */
  intents?: IntentDef[];
  /** Folder inside the package with the app's skills, `<name>/SKILL.md` each (CONTRACT § 3.9), for example "skills/". */
  skills?: string;
  /** Interfaces this app offers to other apps (docs/INTEGRATION.md). */
  provides?: LinkProvide[];
  /** Interfaces this app can use when another app offers them; optional unless it says `optional: false`. */
  consumes?: LinkConsume[];
}

/** `id` is namespaced (`voice.session`), `version` is semver; a minor release only adds. */
export interface LinkProvide { id: string; version: string; features?: string[] }
/** `range` is `*` or space separated comparators with full versions (`^1.0.0`, `>=1.2.0 <2.0.0`). */
export interface LinkConsume { id: string; range: string; optional?: boolean; features?: string[] }

// ---------------------------------------------------------------- widgets (CONTRACT § 3.7)

export type WidgetSize = "s" | "m" | "l" | "xl";
export interface WidgetDef {
  id: string; title: string; description?: string;
  /** One of the app's own actions, sideEffect "none", returning WidgetData. */
  action: string;
  sizes?: WidgetSize[]; defaultSize?: WidgetSize;
  /** ≥ 30; also refreshed on focus and on demand. */
  refreshSec?: number;
  /** JSON schema of per-instance settings (the action's input). */
  input?: unknown;
}
/** One entry of `GET /api/v1/widgets?context=current`. */
export interface WidgetInfo extends Required<Pick<WidgetDef, "id" | "title" | "action" | "sizes" | "defaultSize" | "refreshSec">> {
  key: string; appId: string; appName: string; icon: string; description: string; input: unknown;
}
export type WidgetTint = "accent" | "agent" | "ok" | "warn" | "danger";
export interface WidgetOpen { app: string; view?: string; params?: unknown }
export interface WidgetAction { id: string; input?: unknown; label: string }
export interface WidgetItem {
  id?: string; title: string; subtitle?: string; icon?: string; badge?: string; time?: number; tint?: WidgetTint;
  /** Click opens a view. */
  open?: WidgetOpen;
  /** Button runs an action (normal rules apply). */
  action?: WidgetAction;
}
/** What a widget action returns. The Dashboard draws it with Mini's own components. */
export interface WidgetData {
  kind: "metric" | "list" | "chart" | "table" | "markdown" | "progress" | "timeline" | "empty";
  title?: string; subtitle?: string; updatedAt?: number;
  /** metric */
  value?: string | number; unit?: string; delta?: { value: number; good?: boolean }; caption?: string;
  /** list, timeline */
  items?: WidgetItem[];
  /** chart */
  series?: { name: string; points: [number | string, number][] }[]; chart?: "line" | "bar" | "area";
  /** table */
  columns?: string[]; rows?: (string | number)[][];
  /** markdown (no HTML) */
  markdown?: string;
  progress?: { value: number; max: number; label?: string };
  footer?: { text: string; open?: WidgetOpen };
  empty?: { text: string; action?: WidgetAction };
}

// ---------------------------------------------------------------- intents (CONTRACT § 3.8)

export type StandardIntent = "share.text" | "share.url" | "share.file" | "open.url" | "create.note" | "create.task" | "ask.agent";
export interface IntentDataMap {
  "share.text": { text: string; title?: string };
  "share.url": { url: string; title?: string; excerpt?: string };
  "share.file": { path: string } | { name: string; mime: string; base64: string };
  "open.url": { url: string };
  "create.note": { text: string; title?: string };
  "create.task": { title: string; notes?: string; due?: string | number };
  "ask.agent": { prompt: string; attachments?: { kind: string; title: string; text?: string; url?: string }[] };
}
export interface IntentDef {
  intent: StandardIntent | (string & {});
  title: string;
  /** Run this own action headless; `data` is its input (renamed by `map`). */
  action?: string;
  /** Or open this own view with `params: {intent, data}`. */
  view?: string;
  /** Input key → "$.path" into data, a template "{$.title}\n{$.url}", or a literal. */
  map?: Record<string, unknown>;
  /** Only for data with a url: the URL schemes taken (["file"]). Empty: any. */
  schemes?: string[];
}
/** One entry of `GET /api/v1/intents` (shell only). */
export interface IntentHandler {
  id: string; intent: string; appId: string; appName: string; title: string; kind: "action" | "view";
  action?: string; view?: string; sideEffect?: SideEffect; schemes?: string[]; icon: string;
}
/** What `intent.send` answers (`intent.result`). */
export interface IntentResult { ok: boolean; handler: string | null; output?: unknown; error?: MiniError; status?: "ok" | "opened" | "cancelled" | "denied" | "pending" | "error" | "none" }

// ---------------------------------------------------------------- island activities (CONTRACT § 3.11)
// The shapes, validation and registry live in @mini/sdk (`activities.ts`); these are the host event and the bridge messages.

/** Host event `island.activity` (app-scoped): the validated `notify/activity` call. `v` is the shape version; ignore fields you do not know. */
export type IslandActivityEvent = { type: "island.activity"; at: number; appId: string; v: number; id: string } & (
  | { op: "start"; activity: Record<string, unknown> }
  | { op: "update"; patch: Record<string, unknown> }
  | { op: "end"; final: Record<string, unknown>; dismissAfterMs: number }
);

// ---------------------------------------------------------------- top-bar status items (CONTRACT § 5)

export interface StatusItem {
  /** A kit icon name (`download`, `mic` …) or a data: image ≤ 8 KB. */
  icon: string;
  /** ≤ 40 characters. */
  text?: string; tooltip?: string;
  /** 0..1 */
  progress?: number;
  tint?: WidgetTint;
  /** A menu instead of a plain click: picking one sends `command status.menu {id}`. */
  menu?: { id: string; label: string }[];
}

export interface OrgSettingDef {
  key: string;
  type: "string" | "text" | "number" | "integer" | "boolean" | "enum" | "json";
  title: string; description?: string;
  options?: (string | { value: string; label?: string })[];
  default?: unknown; min?: number; max?: number; maxLength?: number;
  levels?: ("org" | "workspace" | "project")[];
}

export type ScopeKind = "user" | "project" | "workspace" | "org" | "public";
export interface Scope { kind: ScopeKind; id?: string }

export interface Context { account?: string; org?: string; workspace: string; project?: string }

export type Actor =
  | { kind: "user" }
  | { kind: "app"; appId: string }
  | { kind: "agent"; runId: string; appId: string }
  | { kind: "external"; agentId: string; name: string }
  | { kind: "system" };

export interface InstalledApp {
  id: string; version: string; manifest: Manifest; scope: Scope; enabled: boolean; required: boolean;
  source: string; sha256: string; installedAt: number; dir: string;
}

export interface InvokeRequest { action: string; input?: unknown; context?: Context; task?: string; waitMs?: number }
export type InvokeResponse =
  | { status: "ok"; output: unknown; invocation: string }
  | { status: "pending"; request: string; expiresAt: number; invocation: string }
  | { status: "denied"; error: MiniError; invocation: string };

export interface ActionInfo extends ActionDef { appId: string; appName: string }

export type RuleDecision = "allow" | "ask" | "deny";
export interface Grant { id: string; appId: string; capability: string; constraints: unknown; scope: Scope; decision: RuleDecision; grantedBy: string; createdAt: number; expiresAt?: number }
export interface Rule { id: string; actorKind: "user" | "agent" | "external" | "any"; actionPattern: string; where: string; decision: RuleDecision; scope?: Scope; source: string; createdAt: number }

export type RequestKind = "action" | "capability" | "credential" | "agent_connect" | "install" | "update" | "question";
export type RequestStatus = "pending" | "allowed" | "denied" | "expired";
export type Decision = "allow_once" | "allow_task" | "allow_task_site" | "allow_always" | "deny" | "answer";
/** Effective org policy (`GET /api/v1/policy`, CONTRACT § 4 "Org policy"). */
export interface OrgPolicyInfo {
  org: string | null; account: string | null; role: string | null; fetchedAt: number | null; stale: boolean;
  policy: Record<string, Record<string, unknown>>;
  enforcement: Record<string, "host" | "app" | "portal" | "warn" | "none">;
  warnings: { key: string; message: string }[];
}
/** What a `question` request stores under `detail` (CONTRACT § 4 "Question details"). */
export interface QuestionDetail {
  prompt: string; choices?: { id: string; label: string }[]; allowText?: boolean;
  waitFor?: { kind: "sign-in" | "mfa" | "captcha" | "other"; appId?: string; tabId?: string } | null;
  answer?: { choiceId?: string; text?: string; done?: boolean };
}
/** The body of `POST /api/v1/requests/{id}/decide` for decision `answer`. */
export interface QuestionAnswer { choiceId?: string; text?: string; done?: boolean }
export type Risk = "low" | "medium" | "high";
export interface ApprovalRequest {
  id: string; kind: RequestKind; actor: Actor; appId?: string; action?: string; capability?: string;
  summary: string; detail: any; risk: Risk; status: RequestStatus; decision?: Decision; limits: any; task?: string;
  createdAt: number; expiresAt: number; decidedBy?: string; decidedAt?: number; routedTo: string;
  /** A `question` request's stored answer (also at `detail.answer`). */
  answer?: QuestionAnswer;
}

export interface ActivityEvent {
  id: string; at: number; actor: Actor; appId?: string; kind: string; action?: string; summary: string;
  result: "ok" | "denied" | "pending" | "error"; detail: any; task?: string; context?: Context;
}

export interface MiniEvent { type: string; at: number; appId?: string; [k: string]: unknown }

// Contexts tree (GET /api/v1/contexts)
export interface ProjectNode { id: string; name: string; role: string }
export interface WorkspaceNode { id: string; name: string; role: string; projects: ProjectNode[] }
export interface OrgNode { id: string; name: string; role: string; workspaces: WorkspaceNode[] }
export interface AccountNode { id: string; portalUrl: string; user: { id: string; email: string; name: string }; orgs: OrgNode[]; status?: string }
export interface ContextsTree { local: { id: string; name: string; folder?: string }[]; accounts: AccountNode[]; active: Context }

export interface CatalogEntry {
  slots?: Slot[]; sha256?: string; size?: number;
  packageId: string; version: string; name: string; publisher: string; description: string; icon?: string; category: string;
  scopeKind: ScopeKind; scopeId?: string; availability: "available" | "required"; installed: boolean; updateAvailable: boolean;
  source: string; capabilities?: CapabilityRequest[];
}

export interface Layout {
  mode: "1" | "2" | "3";
  panes: { id: string; appId: string; viewId: string; slot: Slot; size?: number; params?: unknown }[];
  dock?: { appId: string; viewId: string; size?: number } | null;
  sidebarPanel?: { appId: string; viewId: string } | null;
}

// Bridge messages (app iframe <-> shell)
export type BridgeMessage =
  | { mini: 1; type: "hello"; id?: string }
  | { mini: 1; type: "init"; hostUrl: string; token: string; app: { id: string; version: string }; view: { id: string; instance: string; slot: Slot; params?: unknown }; context: Context; theme: "light" | "dark"; settings: Record<string, unknown>; re?: string }
  | { mini: 1; type: "setTitle"; title: string; subtitle?: string }
  | { mini: 1; type: "island"; state: string; text: string; progress?: number }
  | { mini: 1; type: "openView"; app?: string; view: string; slot?: Slot; params?: unknown }
  | { mini: 1; type: "toast"; text: string; action?: string }
  | { mini: 1; type: "focus" }
  | { mini: 1; type: "requestRect"; id?: string }
  | { mini: 1; type: "theme"; theme: "light" | "dark" }
  | { mini: 1; type: "context"; context: Context }
  | { mini: 1; type: "visibility"; visible: boolean }
  | { mini: 1; type: "rect"; x: number; y: number; w: number; h: number; re?: string }
  | { mini: 1; type: "settings"; settings: Record<string, unknown> }
  | { mini: 1; type: "command"; name: string; args?: unknown; id?: string }
  | { mini: 1; type: "commandResult"; re: string; output?: unknown; error?: MiniError }
  // Intents (CONTRACT § 3.8): the shell shows its chooser and answers with intent.result.
  | { mini: 1; type: "intent.send"; id: string; intent: string; data: unknown; choose?: boolean }
  | { mini: 1; type: "intent.result"; re: string; ok: boolean; handler: string | null; output?: unknown; error?: MiniError; status?: string }
  // Microphone bridge (CONTRACT § 5): apps declaring `device.microphone` (and holding an allow grant) record through the shell.
  | { mini: 1; type: "mic.start"; id: string; deviceId?: string; maxMs?: number }
  | { mini: 1; type: "mic.stop"; id: string }
  | { mini: 1; type: "mic.cancel"; id: string }
  | { mini: 1; type: "mic.devices"; id: string }
  // Island takeover and dock (CONTRACT § 5): the Island app asks for a mode or a size; the shell answers with the same type.
  | { mini: 1; type: "island.mode"; id: string; mode: "rest" | "bar" | "stage" }
  | { mini: 1; type: "island.dock"; w: number; h: number }
  | { mini: 1; type: "island.start" }
  // App links (docs/INTEGRATION.md): provider/consumer handshake, state and signal stream, calls. Always through the shell.
  | { mini: 1; type: "link.hello"; link: string; role: "provider"; version: string; features?: string[] }
  | { mini: 1; type: "link.hello"; link: string; role: "consumer"; range: string; features?: string[] }
  | { mini: 1; type: "link.bye" | "link.ping"; link: string; role: "provider" | "consumer" }
  | { mini: 1; type: "link.publish"; link: string; kind: "state"; data: unknown }
  | { mini: 1; type: "link.publish"; link: string; kind: "signal"; data: number[] }
  | { mini: 1; type: "link.call"; id: string; link: string; name: string; args?: unknown }
  | { mini: 1; type: "link.result"; re: string; ok: boolean; output?: unknown; error?: MiniError }
  | { mini: 1; type: "link.status"; link: string; state: "up" | "down"; reason?: string; peer?: { appId: string; version: string; features: string[] } }
  | { mini: 1; type: "link.data"; link: string; kind: "state" | "signal"; data: unknown }
  | { mini: 1; type: "mic.pending"; re: string }
  | { mini: 1; type: "mic.started"; re: string; mime: string }
  | { mini: 1; type: "mic.level"; value: number }
  | { mini: 1; type: "mic.clip"; re: string; mime: string; audio: string; durationMs: number; peak: number; reason?: "stop" | "max" | "hidden" | "user" }
  | { mini: 1; type: "mic.devices"; re: string; devices: { id: string; label: string }[] }
  | { mini: 1; type: "mic.error"; re: string; name: string; message: string };

// model/complete wire format (HOST_API § model/complete)
export type ModelBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; content: string | ModelBlock[]; isError?: boolean };
export interface ModelMessage { role: "user" | "assistant"; content: string | ModelBlock[] }
export interface ModelTool { name: string; description: string; inputSchema: unknown }
export interface ModelRequest { provider?: string; model?: string; system?: string; messages: ModelMessage[]; tools?: ModelTool[]; maxTokens?: number; temperature?: number; stream?: boolean }
export type ModelChunk =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "done"; stopReason: string; usage: { inputTokens: number; outputTokens: number } }
  | { type: "error"; message: string };
