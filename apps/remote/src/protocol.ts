// Shared wire contract for Mini Remote (`dev.mini.remote`), the Host Remote Control Plane
// (`/api/v1/remote/*`), the Shell Sync Bridge (`PUT /api/v1/remote/shell-state` + `remote.command`),
// and the Mobile/Relay Pairing Channel (`/portal/v1/relay/sessions/{id}/*` & `/api/v1/remote/client/{id}/*`).

export const REMOTE_APP_ID = "dev.mini.remote";

/** HTML `<meta>` tag injected into `/remote/{sessionId}` index.html for standalone/mobile relay mode. */
export const REMOTE_BOOTSTRAP_META = "mini-remote-bootstrap";

export interface RemoteBootstrapMeta {
  sessionId: string;
  /** Relative or absolute API base for this paired client session, e.g. `/portal/v1/relay/sessions/rs_123` or `/api/v1/remote/client/rs_123`. */
  apiBase: string;
  via: "relay" | "direct";
}

import type { SayDigest } from "./sayland";
import type { HandDigest } from "./remotehand";
import type { RunCardDigest } from "./runcard";
import type { ToPhone } from "./tophone";
import type { Today } from "./today";
import type { PadDigest } from "./phonepad";
import type { StatusDigest } from "./mystatus";
import type { CheckinDigest } from "./checkinpad";
import type { MatesDigest } from "./mates";
import type { ChangesDigest } from "./changes";
import type { UpdatesDigest } from "./pageupdates";
import type { ShelfDigest } from "./teamshelf";
import type { TeamDigest } from "./teamcard";

// ------------------------------------------------------------------ Shell <-> Host Sync

export interface RemoteOpenView {
  id: string;
  appId: string;
  viewId: string;
  slot: string; // "pane" | "dock" | "sidebar-panel" | "full-page" | "window"
  title?: string;
  subtitle?: string;
  focused: boolean;
}

export interface RemoteLiveActivity {
  /** Shell activity key, e.g. `dev.mini.terminal/p.session-failed.12ab34cd` or `dev.mini.agent/@island`. */
  key: string;
  appId: string;
  appName: string;
  id: string;
  kind: string; // "progress" | "timer" | "recording" | "media" | "agent" | "download" | "call" | "generic"
  title: string;
  subtitle?: string;
  progress?: number | null;
  startedAt?: number;
  endsAt?: number;
  stale?: boolean;
  priority?: "low" | "normal" | "high" | "urgent";
  icon?: string;
  tint?: string;
  compact?: { icon?: string; text?: string; tint?: string };
  expanded?: { body?: string; rows?: { label: string; value: string }[] };
  actions?: { id: string; label: string }[];
  proactive?: boolean;
  interactive?: boolean;
}

export interface RemoteStatusItem {
  appId: string;
  appName: string;
  icon: string;
  text?: string;
  tooltip?: string;
  progress?: number;
  tint?: string;
  menu?: { id: string; label: string }[];
}

/** Sent by the desktop or Relay shell (`PUT /api/v1/remote/shell-state`) whenever focus, open views, activities, status items, or Presenting changes. */
/** An item a pane shows that teammates can open too, and where it is. `front`: the one the person was in last. */
export interface ShellSharedItem { app: string; view: string; key: string; title: string; front?: true; account: string; org: string; workspace: string; project?: string }

export interface ShellRemoteStatePayload {
  /** Most recently focused non-Remote app open in the shell (Touch Bar follow target). */
  activeAppId: string | null;
  focusedItemId: string | null;
  openViews: RemoteOpenView[];
  activities: RemoteLiveActivity[];
  statusItems: RemoteStatusItem[];
  presenting: boolean;
  /**
   * The team's items this window's panes show, for the person's own agent ("hand this to Ben"). The host keeps it and never sends
   * it to a phone. Absent while Mini is locked.
   */
  shared?: ShellSharedItem[];
  /** Relay shells only: whether this Relay session mirrors host app opens/changes. */
  followHostApps?: boolean;
  updatedAt?: number;
}

/** Emitted by `mini-host` as `Event { type: "remote.command", ... }` for the desktop or Relay shell to execute. */
export type ShellRemoteCommand =
  | { op: "focus_app"; appId: string; viewId?: string; slot?: string; params?: unknown; openIfClosed?: boolean; targetRelaySession?: string;
      /** Set by the host, never by the sender: "paired" for a command taken from a paired phone, "host" for the host's own word. */
      via?: "paired" | "host" }
  | { op: "open_view"; appId: string; viewId?: string; slot?: string; params?: unknown; targetRelaySession?: string }
  | { op: "set_relay_follow"; relaySession: string; enabled: boolean; activeAppId?: string | null }
  | { op: "activity_action"; key: string; action: string }
  | { op: "activity_open"; key: string }
  | { op: "activity_dismiss"; key: string }
  | { op: "status_act"; appId: string; menuId?: string }
  | { op: "set_presenting"; presenting: boolean };

// ------------------------------------------------------------------ Snapshot

export interface RemoteTopbarAction {
  id: string;
  title: string;
  icon: string;
  action: string;
  input?: Record<string, unknown>;
  confirm?: string;
  shortcut?: string;
  hidden?: boolean;
}

export interface RemoteActionSchema {
  id: string;
  title: string;
  description?: string;
  sideEffect: "none" | "local" | "external" | "destructive";
  handler: "worker" | "ui";
  input?: Record<string, unknown>;
  /** Whether the app says what the action will do before it runs (`preview` in its manifest). Not sent by older hosts. */
  previewed?: boolean;
}

export interface RemoteWidgetDecl {
  id: string;
  title: string;
  description?: string;
  action: string;
  refreshSec?: number;
}

export interface RemoteSettingField {
  key: string;
  type: string; // "boolean" | "enum" | "number" | "integer" | "string" | "text"
  title: string;
  description?: string;
  options?: string[];
  default?: unknown;
  min?: number;
  max?: number;
}

export interface RemoteAppDescriptor {
  id: string;
  name: string;
  version: string;
  kind: string;
  category?: string;
  iconUrl: string;
  /** Inline SVG (<8 KB) when available so mobile/relay clients render crisp icons without loopback URLs. */
  iconSvg?: string;
  views: { id: string; title: string; slots: string[]; defaultSlot?: string }[];
  topbarActions: RemoteTopbarAction[];
  proactiveAlerts: { id: string; title: string; kind: string; priority?: string }[];
  actions: RemoteActionSchema[];
  widgets: RemoteWidgetDecl[];
  settingsSchema: RemoteSettingField[];
  settingsValues: Record<string, unknown>;
}

export interface RemotePendingRequest {
  id: string;
  kind: string; // "action" | "capability" | "question" | "credential" | "agent_connect"
  appId?: string;
  action?: string;
  summary: string;
  risk: "low" | "medium" | "high";
  actor: { kind: string; appId?: string; runId?: string; name?: string };
  createdAt: number;
  expiresAt: number;
  prompt?: string;
  choices?: { id: string; label: string; description?: string }[];
  allowText?: boolean;
  /** The host's approval card for an action (`detail.card`), cells only: no preview on a phone (TRUST-SPEC.md 5.11). */
  card?: RemoteRequestCard;
  /**
   * Labs Stain: the host's "Carries a value from shop.example" for a send that carries a value a page showed, only while the
   * lab is on. The site only, never the value. Unchecked as it arrives: `phoneForm` reads it defensively. Display only.
   */
  stainHint?: unknown;
}

/** One of the four cells as the host states it. `state` is the Undo cell's (`undoable`, `partly`, `no`, `readonly`). */
export interface RemoteCardCell { text?: string; source?: "mini" | "agent"; unknown?: boolean | null; state?: string | null }

export interface RemoteRequestCard {
  title?: string;
  risk?: "low" | "medium" | "high";
  kind?: string;
  what?: RemoteCardCell;
  where?: RemoteCardCell;
  cost?: RemoteCardCell;
  undo?: RemoteCardCell;
  /** Set when only Don't allow is left (pay with no stated amount): why. */
  blocked?: string | null;
  flags?: string[] | null;
  note?: string | null;
  /**
   * Agent IDs (Labs): who an MCP tool call signs in to its server as (`{text, server, agent, subject?, workspaces?, outside?}`).
   * Unchecked as it arrives: `phoneForm` reads it defensively. Information only; it changes no offer.
   */
  agentId?: unknown;
}

export interface RemoteSessionInfo {
  preview?: string;
  id: string;
  appId: string;
  title: string;
  kind: string;
  status: string;
  startedAt: number;
}

export interface RemoteAgentRun {
  preview?: string;
  id: string;
  conversationId?: string;
  title: string;
  status: string; // "running" | "paused" | "waiting" | "done" | "error" | "stopped"
  paused?: boolean;
  steps?: number;
  startedAt?: number;
  updatedAt?: number;
}

export interface RemoteRoutineInfo {
  id: string;
  appId: string;
  kind: "schedule" | "service";
  label: string;
  describe?: string;
  enabled: boolean;
  status?: string;
  lastAt?: number | null;
  lastStatus?: string | null;
  nextAt?: number | null;
}

export interface RemoteActivityRow {
  id: string;
  at: number;
  appId?: string;
  action?: string;
  kind: string;
  summary: string;
  result: string;
  actorKind: string;
}

export interface RemoteRelayShell {
  relaySession: string;
  activeAppId: string | null;
  focusedItemId: string | null;
  openViews: RemoteOpenView[];
  followHostApps: boolean;
}

export interface RemoteSnapshot {
  hostOnline?: boolean;
  snapshotAgeMs?: number;
  version: 1;
  at: number;
  viewer?: {
    scope: "host" | "relay";
    relaySession: string | null;
  };
  host: {
    version: string;
    role: string;
    port: number;
  };
  context: {
    account?: string;
    org?: string;
    workspace: string;
    workspaceName?: string;
    project?: string;
  };
  shell: {
    activeAppId: string | null;
    focusedItemId: string | null;
    openViews: RemoteOpenView[];
    activities: RemoteLiveActivity[];
    statusItems: RemoteStatusItem[];
    dnd: { enabled: boolean; until?: number | null };
    presenting: boolean;
    agentMode: "read" | "ask" | "full";
  };
  relayShell?: RemoteRelayShell | null;
  apps: RemoteAppDescriptor[];
  requests: RemotePendingRequest[];
  sessions: RemoteSessionInfo[];
  agentRuns: RemoteAgentRun[];
  routines: RemoteRoutineInfo[];
  recentActivity: RemoteActivityRow[];
  /**
   * Say it, land it (Labs, `labs.sayland`): the Rooms digest the Mac's shell publishes while the lab is on. Not on the wire as
   * such: `normalizeSnapshot` takes it out of `shell.statusItems` (as `SAYLAND_STATUS`) so the top bar never shows it.
   */
  sayland?: SayDigest | null;
  /**
   * Phone as a remote hand (Labs, `labs.remotehand`): the Mac's answer to this phone's last remote click, published while the lab is
   * on there (its presence is how the phone knows to show the Hand tab). Taken out of `shell.statusItems` (as `REMOTEHAND_STATUS`).
   */
  remotehand?: HandDigest | null;
  /**
   * The run on the phone (Labs, `labs.runcard`): a pinned card for each running Agent run, published by the Mac while the lab is on
   * there (title, pane or app, step titles and progress only). Taken out of `shell.statusItems` (as `RUNCARD_STATUS`).
   */
  runcard?: RunCardDigest | null;
  /**
   * Send to my phone: the few links and texts the person sent to their phone, held by the desktop shell until Done or for three
   * days. Taken out of `shell.statusItems` (as `TOPHONE_STATUS`), so the top bar never shows it. Checked again as it arrives.
   */
  tophone?: ToPhone | null;
  /** Labs, Today on your phone: the next events and what is due, while the switch is on. Taken out of `shell.statusItems` (as `TODAY_STATUS`). */
  today?: Today | null;
  /** The pad an app on the computer puts on the paired phone (`mini.phone`). Taken out of `shell.statusItems` (as `PHONEPAD_STATUS`). */
  phonepad?: PadDigest | null;
  /** What teammates handed to the person, and who asks them to join. Taken out of `shell.statusItems` (as `TEAM_STATUS`). */
  team?: TeamDigest | null;
  /** What the person says to their team of how things are with them. Taken out of `shell.statusItems` (as `MYSTATUS_STATUS`). */
  mystatus?: StatusDigest | null;
  /** Who is here, and whom the person can write to. Taken out of `shell.statusItems` (as `MATES_STATUS`). */
  mates?: MatesDigest | null;
  /** The project the person can check in to, and a draft once asked for. Taken out of `shell.statusItems` (as `CHECKIN_STATUS`). */
  checkin?: CheckinDigest | null;
  /** What teammates did, and what of it is new. Taken out of `shell.statusItems` (as `CHANGES_STATUS`). */
  changes?: ChangesDigest | null;
  /** What the team keeps on its shelf. Taken out of `shell.statusItems` (as `SHELF_STATUS`). */
  shelf?: ShelfDigest | null;
  /** What is new on the pages the person has Mini watch. Taken out of `shell.statusItems` (as `UPDATES_STATUS`). */
  pageupdates?: UpdatesDigest | null;
}

// ------------------------------------------------------------------ Commands

/** What Remote may decide: Allow once, Don't allow, or an answer. Never a task or lasting yes (TRUST-SPEC.md safety rule 7). */
export type RemoteRequestDecision =
  | "allow_once"
  | "answer"
  | "deny";

export type RemoteCommand =
  | {
      op: "invoke_action"; action: string; input?: unknown; mode?: "read" | "ask" | "full";
      /** For an agent prompt: whether the desktop's Agent view should switch to its chat (Remote's Follow toggle). */
      follow?: boolean;
    }
  | {
      op: "decide_request";
      requestId: string;
      decision: RemoteRequestDecision;
      answer?: { choiceId?: string; text?: string; done?: boolean };
      note?: string;
    }
  | { op: "focus_app"; appId: string; viewId?: string; slot?: string; params?: unknown; openIfClosed?: boolean; target?: "host" | "relay"; relaySession?: string }
  | { op: "open_view"; appId: string; viewId?: string; slot?: string; params?: unknown; target?: "host" | "relay"; relaySession?: string }
  | { op: "set_relay_follow"; enabled: boolean; relaySession?: string }
  | { op: "activity_action"; key: string; action: string }
  | { op: "activity_open"; key: string }
  | { op: "activity_dismiss"; key: string }
  | { op: "status_act"; appId: string; menuId?: string }
  | { op: "set_dnd"; enabled: boolean; durationMs?: number }
  | { op: "set_presenting"; presenting: boolean }
  | { op: "set_agent_mode"; mode: "read" | "ask" | "full" }
  | { op: "update_app_settings"; appId: string; patch: Record<string, unknown> }
  | { op: "read_widget"; appId: string; widgetId: string; input?: Record<string, unknown>; force?: boolean }
  | { op: "run_routine"; appId: string; kind: "schedule" | "service"; id: string };

export interface RemoteCommandResult {
  ok: boolean;
  status?: string;
  output?: unknown;
  request?: string;
  widget?: { status: string; data: unknown; updatedAt?: number | null; error?: string };
  error?: { code: string; message: string };
}

// ------------------------------------------------------------------ Pairing & Relay

export interface PairedDeviceInfo {
  id: string;
  name: string;
  pairedAt: number;
  lastSeenAt: number;
  via: "relay" | "direct";
}

export interface PairingStatus {
  active: boolean;
  mode: "off" | "direct" | "relay";
  sessionId: string | null;
  pairCode: string | null;
  pairExpiresAt: number | null;
  pairingUrl: string | null;
  directPairingUrl: string | null;
  relayUrl: string | null;
  relayConnected: boolean;
  relayError?: string | null;
  localPortalRunning: boolean;
  availablePortals: { id: string; url: string; status: string }[];
  devices: PairedDeviceInfo[];
  /** What the paired phones may do (absent while nothing is shared, and on an older host). */
  scope?: string;
  /** How long a phone stays paired from when it paired (absent while nothing is shared). */
  deviceTtlMinutes?: number;
}

export interface StartPairingRequest {
  mode?: "relay" | "direct";
  relayUrl?: string;
  startLocalRelay?: boolean;
  publicHostUrl?: string;
  ttlMinutes?: number;
  scope?: "full" | "read_only" | "approvals_only" | "selected_apps";
  selectedApps?: string[];
  deviceTtlMinutes?: number;
}

export interface PairExchangeRequest {
  code: string;
  deviceName?: string;
}

export interface PairExchangeResponse {
  clientToken: string;
  deviceId: string;
  sessionId: string;
  expiresAt: number;
  snapshot: RemoteSnapshot;
}
