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

export interface ViewDef { id: string; title: string; slots: Slot[]; default?: Slot }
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
  | "schedule" | "device.microphone" | "shell.sidebar";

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

export type RequestKind = "action" | "capability" | "credential" | "agent_connect" | "install" | "update";
export type RequestStatus = "pending" | "allowed" | "denied" | "expired";
export type Decision = "allow_once" | "allow_task" | "allow_always" | "deny";
export type Risk = "low" | "medium" | "high";
export interface ApprovalRequest {
  id: string; kind: RequestKind; actor: Actor; appId?: string; action?: string; capability?: string;
  summary: string; detail: any; risk: Risk; status: RequestStatus; decision?: Decision; limits: any; task?: string;
  createdAt: number; expiresAt: number; decidedBy?: string; decidedAt?: number; routedTo: string;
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
  // Microphone bridge (CONTRACT § 5): apps declaring `device.microphone` (and holding an allow grant) record through the shell.
  | { mini: 1; type: "mic.start"; id: string; deviceId?: string; maxMs?: number }
  | { mini: 1; type: "mic.stop"; id: string }
  | { mini: 1; type: "mic.cancel"; id: string }
  | { mini: 1; type: "mic.devices"; id: string }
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
