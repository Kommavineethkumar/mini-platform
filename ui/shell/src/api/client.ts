// Typed client for the host API (docs/HOST_API.md). Shared by the shell frame and pages.
// Owner: shell-frame agent (pages agent may request additions in docs/CHANGE_REQUESTS.md).
import type {
  AccountNode, ActionDef, ActionInfo, ActivityEvent, ActivityStats, ApprovalRequest, CapabilityAvailability, CapabilityId, Manifest, OrgPolicyInfo, QuestionAnswer, CatalogEntry, Context, ContextsTree, Decision, Grant, InstalledApp,
  InvokeRequest, InvokeResponse, Layout, MiniError, Rule, AppSurfaces, StatusData, SurfaceInfo, WidgetInfo, WidgetState, WidgetUsage, RunningList, RunningRow, TrustLine, TrustLineCreate, TrustLineDraft, TrustLinePreview, TrustRevokeBody, LeashAnswerBody, LeashForgiveBody, TrustRenewBody, TrustRenewPreview, TrustKeepBody, TrustKeepResult, TrustExport, StainStats, StainKeptList,
} from "@mini/types";
import type { McpServer, McpServersResponse, McpSignIn, McpSignInStep } from "../pages/settings/mcpServersModel";
import type { AgentIdsStatus } from "../pages/settings/agentIdsModel";
import { RelayRpc } from "@mini/sdk/relay-rpc";
import { handPressing } from "@mini/types/remoteHand";
import { noteActionNames, noteCatalog } from "../state/actionNames";
import { iconVersion } from "../state/iconFresh";
import { packIcon, packLayers } from "../state/iconPacks";
import { PREVIEW } from "../state/packPreview";
import { toldApart } from "../state/toldApart";
import { noteWindowCall } from "../state/windowCalls";
import type { RelayConfig, RelayDevice, RelayLink, RelayPair, RelayScope, RelaySession, RelaySnapshot, RelayTest, RelayWarpTest } from "../pages/relay/model";

/** `GET /usage`: Mini's own suggestion counters, and whether suggestions are allowed at all (`proactive`: the organization's `dashboard.proactive`). */
export interface UsageInfo { enabled: boolean; proactive: boolean; /** Mini's Do Not Disturb is on (the host's `proactive::dnd_active`). */ focus?: boolean; windowDays: number; apps: { app: string; opens: number; actions: { action: string; count: number }[] }[] }

export class HostError extends Error {
  code: string; status: number; detail?: unknown;
  constructor(status: number, err: MiniError) {
    super(err.message);
    this.code = err.code; this.status = status; this.detail = err.detail;
  }
}

/** Plain-words message for any error thrown by the client (codes from CONTRACT § 8). */
export function explain(e: unknown): string {
  if (e instanceof HostError) {
    switch (e.code) {
      case "unauthenticated": return "Mini lost its session with this computer. Reload the window to reconnect.";
      case "forbidden": return "You do not have permission to do that.";
      case "not_found": return e.message || "That item no longer exists.";
      case "denied_by_rule": return e.message || "A rule blocks this action.";
      case "request_denied": return "The request was declined.";
      case "request_expired": return "The request expired before anyone answered it.";
      case "capability_not_granted": case "capability_not_declared": return e.message || "This app is not allowed to do that.";
      case "timeout": return "That took too long and was stopped.";
      // What the network library said comes after the colon; it says nothing to a person.
      case "upstream_error": return e.message.replace(/^(Could not reach the portal): .*$/s, "$1. Check your connection, then try again.") || "The service on the other end did not answer properly.";
      case "worker_error": return e.message ? `The app failed: ${e.message}` : "The app failed while running that.";
      default: return e.message || "Something went wrong.";
    }
  }
  if (e instanceof TypeError) return "Cannot reach Mini on this computer. Is it still running?";
  return e instanceof Error ? e.message : String(e);
}

/** Fired on `window` when a host call is refused because the sealed data is locked (data-protection.md DP9). */
export const SEALED_LOCKED_EVENT = "mini:sealed-locked";

let base = "";
let token = "";
let relay: RelayRpc | undefined;

const CORE_SETTINGS_TTL_MS = 10_000;
const SELF_SAVE_ECHO_MS = 2_000;
let coreSettingsGen = 0;
let coreSettingsCache: { key: string; value: Record<string, unknown>; at: number } | null = null;
let coreSettingsInFlight: { key: string; gen: number; promise: Promise<Record<string, unknown>> } | null = null;
let lastSelfCoreSave: { at: number; keys: Set<string> } | null = null;

const appSettingsGen = new Map<string, number>();
const appSettingsCache = new Map<string, { key: string; value: Record<string, unknown>; at: number }>();
const appSettingsInFlight = new Map<string, { key: string; gen: number; promise: Promise<Record<string, unknown>> }>();
const lastSelfAppSave = new Map<string, number>();

let enginesRawInFlight: { key: string; promise: Promise<unknown> } | null = null;
let detectedInFlight: { key: string; promise: Promise<DetectedView> } | null = null;

/** Drop the cached `GET /api/v1/settings` snapshot (called on `settings.changed`, saves, reconnects, and bootstrap). */
export function invalidateCoreSettingsCache(): void {
  coreSettingsGen++;
  coreSettingsCache = null;
  coreSettingsInFlight = null;
}

/** True when a `settings.changed` WS event matches the exact keys this window just saved via `PUT /api/v1/settings`
 *  (whose response already populated `coreSettingsCache`). */
export function isSelfCoreSettingsEcho(keys: readonly unknown[] | undefined): boolean {
  if (!lastSelfCoreSave || !coreSettingsCache || !keys?.length) return false;
  if (Date.now() - lastSelfCoreSave.at > SELF_SAVE_ECHO_MS) { lastSelfCoreSave = null; return false; }
  return keys.every((k) => typeof k === "string" && lastSelfCoreSave!.keys.has(k));
}

/** Drop cached `GET /api/v1/apps/{id}/settings` snapshots (for one app or all). */
export function invalidateAppSettingsCache(appId?: string): void {
  if (appId) {
    appSettingsGen.set(appId, (appSettingsGen.get(appId) ?? 0) + 1);
    appSettingsCache.delete(appId);
    appSettingsInFlight.delete(appId);
    return;
  }
  for (const id of appSettingsCache.keys()) appSettingsGen.set(id, (appSettingsGen.get(id) ?? 0) + 1);
  for (const id of appSettingsInFlight.keys()) appSettingsGen.set(id, (appSettingsGen.get(id) ?? 0) + 1);
  appSettingsCache.clear();
  appSettingsInFlight.clear();
  lastSelfAppSave.clear();
}

/** True when an `app.settings` WS event echoes a save this window just completed. */
export function isSelfAppSettingsEcho(appId: string | undefined): boolean {
  if (!appId || !appSettingsCache.has(appId)) return false;
  const at = lastSelfAppSave.get(appId);
  if (!at || Date.now() - at > SELF_SAVE_ECHO_MS) { lastSelfAppSave.delete(appId); return false; }
  return true;
}

let entryUrls = false;
/**
 * True when `appToken` is expected to name the app's granted entry (`entryUrl`), so a frame waits for its token and opens
 * on that path, with no redirect. Known from `GET /api/v1/bootstrap`: a host that has it names the entry for a shell that
 * reaches it directly (not over Relay). False on any other host: a frame there opens on the public name at once.
 */
export const expectsEntryUrl = (): boolean => entryUrls;
/** A token came without `entryUrl`: frames go back to opening on the public name without waiting for their token. */
export function entryUrlMissing(): void { entryUrls = false; }

/** Resolve host URL + shell token: desktop injects window.__MINI__; `mini serve --dev` exposes /api/v1/dev/shell-token. */
export async function bootstrap(): Promise<{ hostUrl: string; token: string }> {
  invalidateCoreSettingsCache();
  invalidateAppSettingsCache();
  lastSelfCoreSave = null;
  enginesRawInFlight = null;
  detectedInFlight = null;
  entryUrls = false;
  const injected = (window as any).__MINI__ as { token: string; hostUrl: string } | undefined;
  if (injected?.token) {
    base = injected.hostUrl ?? location.origin; token = injected.token;
  } else {
    base = location.origin;
    const r = await fetch(`${base}/api/v1/dev/shell-token`);
    if (!r.ok) throw new Error("No shell token. Start the host with `mini serve --dev` or open Mini from the desktop app.");
    token = (await r.json()).token;
  }
  relay?.dispose();
  relay = new RelayRpc(base, token);
  return { hostUrl: base, token };
}

/** The `data:` events of a streamed answer, parsed. Leaving the loop early closes the connection. */
export async function* readEvents<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader(), text = new TextDecoder();
  let left = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      left += done ? text.decode() : text.decode(value, { stream: true });
      const events = left.split(/\r?\n\r?\n/);
      left = done ? "" : events.pop() ?? "";
      for (const event of events) {
        const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (data) yield JSON.parse(data) as T;
      }
      if (done) return;
    }
  } finally { void reader.cancel().catch(() => {}); }
}

/**
 * The host stopped answering and may come back as a new process, which gives out a new shell token: a page that got its token
 * from the host (a browser window on `mini serve --dev`) asks for it again, so the window reconnects by itself in place of being
 * refused until it is reloaded. True when there is a new one. The desktop's token comes with its window and never changes.
 */
export async function renewSession(): Promise<boolean> {
  if (PREVIEW || !base || (globalThis as { __MINI__?: { token?: string } }).__MINI__?.token) return false;
  let next: unknown;
  try {
    const r = await fetch(`${base}/api/v1/dev/shell-token`);
    next = r.ok ? ((await r.json()) as { token?: unknown }).token : undefined;
  } catch { return false; }
  if (typeof next !== "string" || !next || next === token) return false;
  token = next;
  relay?.dispose();
  relay = new RelayRpc(base, token);
  return true;
}

/** An older host answered `GET /api/v1/trust` with 404: the ledger builds its lines from the rules, so do not ask again. */
let trustUnsupported = false;
export const hostUrl = () => base;
export const shellToken = () => token;

export async function req<T>(method: string, path: string, body?: unknown, init?: RequestInit): Promise<T> {
  // A pack preview (state/packPreview.ts) draws fixtures: it asks the host for nothing and so can change nothing there.
  if (PREVIEW) throw new Error("a pack preview makes no request");
  const http = () => fetch(`${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...init,
  });
  let ok: boolean;
  let status: number;
  let statusText = "";
  let data: any;
  if (relay) {
    const res = await relay.requestJson(method, path, body, init, http);
    if (res.kind === "json") {
      ok = res.ok;
      status = res.status;
      data = res.body;
    } else {
      const r = res.response;
      ok = r.ok; status = r.status; statusText = r.statusText;
      const text = await r.text();
      try { data = text ? JSON.parse(text) : null; }
      catch (e) {
        if (ok) throw e;
        throw new HostError(status, { code: "internal", message: text || statusText });
      }
    }
  } else {
    const r = await http();
    ok = r.ok; status = r.status; statusText = r.statusText;
    const text = await r.text();
    try { data = text ? JSON.parse(text) : null; }
    catch (e) {
      if (ok) throw e;
      throw new HostError(status, { code: "internal", message: text || statusText });
    }
  }
  if (!ok) {
    // The lock screen listens: a call that finds Mini locked means the status changed behind our back.
    if ((data?.error?.detail as { reason?: string } | undefined)?.reason === "sealed_locked") { try { window.dispatchEvent(new Event(SEALED_LOCKED_EVENT)); } catch { /* no window */ } }
    throw new HostError(status, data?.error ?? { code: "internal", message: statusText });
  }
  return data as T;
}

const q = (o: Record<string, string | number | undefined>) => {
  const s = Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
  return s ? `?${s}` : "";
};

/** `POST /packages/inspect`: the package's identity and permission lines (same lines as an install review). */
export interface PackageInspect { appId: string; name: string; version: string; publisher: string; sha256: string; capabilities: InstallReview["capabilities"] }

/** An install review as the shell uses it. The host sends it flat (`{id, appId, name, …}`); `normalizeReview` reshapes it. */
export interface InstallReview {
  /** The host's review id: pass it to `confirmInstall`. */
  reviewId: string;
  app: { id: string; name: string; version: string; publisher: string; icon?: string; description?: string; category?: string };
  /** `perUse`: accepting only lets the app ask; every use raises a request (vault). */
  capabilities: { id: string; reason?: string; constraints?: unknown; label?: string; autoGranted: boolean; perUse?: boolean }[];
  scope: { kind: string; id?: string };
  source?: string;
  /** The package's SHA-256, as the host computed it from the bytes it will install. */
  sha256?: string;
  expiresAt?: number;
  /** Set when installing would take over another app's id: the app it removes, and the host's warning (shown above Install). */
  replaces?: ExistingApp;
  warning?: string;
  /** Set when this review is for an update (AK6): the version it moves from and the permissions it adds (marked in the dialog). */
  update?: UpdateInfo;
  /** Set when the package works in the background (AK11): what that means in plain words, and whether the person must turn it on. */
  background?: { lines: string[]; needsEnable: boolean };
  /** Actions of the installed version, by title, that an agent could run with fewer questions in this one (updates.rs `asks_less`). */
  asksLess?: string[];
  /** What Mini fetches once for this app to run, each as "Python, 23 MB, from …" (docs/design/advanced-apps.md). */
  downloads?: string[];
}
/** What the host says an update changes. `added` lists the permissions this version asks for that the installed one did not. */
export interface UpdateInfo { from: string; to?: string; via?: string; added: AddedPermission[] }
export interface AddedPermission { id: string; label?: string; reason?: string; change: "new" | "wider" }
/** The installed app a package would replace (`replaces` of a review, `detail.existing` of `app_id_taken`). */
export interface ExistingApp { appId?: string; name: string; publisher: string; source: string; version: string; publisherId?: string; scope?: { kind: string; id?: string } }

export function normalizeUpdate(u: any): UpdateInfo {
  const added = Array.isArray(u?.added) ? u.added.filter((a: any) => a && typeof a.id === "string").map((a: any) => ({ id: String(a.id), label: typeof a.label === "string" ? a.label : undefined, reason: typeof a.reason === "string" && a.reason ? a.reason : undefined, change: a.change === "wider" ? "wider" : "new" })) : [];
  return { from: String(u?.from ?? ""), to: typeof u?.to === "string" ? u.to : undefined, via: typeof u?.via === "string" ? u.via : undefined, added };
}

/** Host review (HOST_API `POST /apps/install`, CR H1) → `InstallReview`. Also accepts an already-normalised review. */
export function normalizeReview(raw: any): InstallReview {
  if (Array.isArray(raw?.capabilities)) for (const c of raw.capabilities) noteActionNames(c?.actionNames);
  if (raw && typeof raw.reviewId === "string" && raw.app) return raw as InstallReview;
  const appId = String(raw?.appId ?? raw?.app?.id ?? "");
  return {
    reviewId: String(raw?.id ?? raw?.reviewId ?? ""),
    app: { id: appId, name: String(raw?.name ?? appId), version: String(raw?.version ?? ""), publisher: String(raw?.publisher ?? ""), icon: typeof raw?.icon === "string" && raw.icon ? raw.icon : appId ? `${base}/api/v1/apps/${appId}/icon` : undefined, description: raw?.description, category: raw?.category },
    capabilities: Array.isArray(raw?.capabilities) ? raw.capabilities.map((c: any) => ({ id: String(c.id), reason: c.reason || undefined, constraints: c.constraints, label: c.label, autoGranted: Boolean(c.autoGranted), perUse: c.perUse === true ? true : undefined })) : [],
    scope: raw?.scope ?? { kind: "user" },
    source: raw?.source,
    ...(typeof raw?.sha256 === "string" && /^[0-9a-f]{64}$/i.test(raw.sha256) ? { sha256: raw.sha256.toLowerCase() } : {}),
    expiresAt: raw?.expiresAt,
    ...(raw?.replaces && typeof raw.replaces === "object" ? { replaces: raw.replaces as ExistingApp } : {}),
    ...(typeof raw?.warning === "string" && raw.warning ? { warning: raw.warning } : {}),
    ...(raw?.update && typeof raw.update === "object" ? { update: normalizeUpdate(raw.update) } : {}),
    ...(Array.isArray(raw?.background?.lines) && raw.background.lines.length ? { background: { lines: raw.background.lines.map(String), needsEnable: raw.background.needsEnable === true } } : {}),
    ...(Array.isArray(raw?.asksLess) && raw.asksLess.length ? { asksLess: raw.asksLess.map(String) } : {}),
    ...(Array.isArray(raw?.downloads) && raw.downloads.length ? { downloads: raw.downloads.map(String) } : {}),
  };
}
export type UpdatePolicyValue = "click" | "auto-safe" | "off";
/** The policy in force for one app: `source` says who set it; `locked` means the organisation decides and the person cannot change it. */
export interface UpdatePolicy { value: UpdatePolicyValue; source: "person" | "org" | "default"; locked: boolean }
/** One update on offer (`GET /updates`). */
export interface UpdateOfferWire {
  appId: string; name: string; kind?: string; installedVersion: string; version: string; source?: string; sha256?: string;
  permissionsAdded: AddedPermission[]; whatsNew?: string | null; policy: UpdatePolicy; pinned?: string | null;
  error?: { message: string; at?: number; version?: string } | null; firstSeenAt?: number | null;
}
/** How far fetching the newer Mini has got (host: `app_update_stage.rs`). `ready` is a downloaded file that matched the signed checksum. */
export type AppUpdateStageState = "available" | "downloading" | "ready" | "failed";
/** `GET /api/v1/app-update`: Mini's own version and the newer one the last check found, and how far its download has got. */
export interface AppUpdateStatus {
  current: string;
  /** False in a build without a release repository: nothing is ever requested. */
  configured: boolean;
  /** The scheduled check (setting `updates.app.check`). */
  enabled: boolean;
  checkedAt: number | null;
  available: { version: string; url: string; prerelease: boolean; published: string | null } | null;
  /** Only when `available` is set. `error` is a sentence for the person when the state is `failed`. */
  stage: { state: AppUpdateStageState; error: string | null } | null;
  /** False in a build without a release page or release key: it cannot check a download, so none is offered. */
  canDownload: boolean;
  /** Installing the checked download (host: `app_update_install.rs`). Absent on a host from before it could install. */
  install?: {
    /** "Install and restart" can replace this copy of Mini. */
    supported: boolean;
    /** Where it cannot: what to do instead, in the host's words. Only when `available` is set. */
    help: string | null;
    /** False where the checked download would be of no use (a system package, a read-only place). */
    usesDownload: boolean;
    /** The version just put in place; Mini is restarting into it. */
    installed: string | null;
    /** The last update that did not start, and the version Mini went back to. */
    rolledBack: { failed: string; kept: string } | null;
  };
  error: string | null;
}
export interface UpdatesPayload { updates: UpdateOfferWire[]; probation?: { appId: string; version: string; scope?: { kind: string; id?: string | null }; at?: number }[]; checkedAt?: number }
export interface VaultItemMeta { id: string; kind: "login" | "api_key" | "note" | "portal_token"; title: string; site?: string; username?: string; provider?: string; createdAt: number; updatedAt: number }
export interface SessionInfo { appId: string; id: string; title: string; status: "running"; startedAt: number; kind?: string; cwd?: string }
export interface ExternalAgent { id: string; name: string; kind: string; status: string; createdAt: number; lastSeenAt?: number }
export interface ProviderQuotaWindow { label?: string | null; usedPercent: number; durationMinutes: number | null; resetsAt: number | null }
export interface AcpStatus {
  authMethodsOffered: boolean;
  models: string[];
  usage: ProviderQuotaWindow[] | null;
  /** When `usage` was read (ms). A check that got no quota answer keeps the last reading and this time. */
  usageAt?: number;
  checkedAt: number;
}
export type AcpUsageSample =
  | { at: number; kind: "quota"; windows: ProviderQuotaWindow[] }
  | { at: number; kind: "turn"; model: string; tokens: { inputTokens: number; outputTokens: number; cachedInputTokens?: number } };
export interface AcpRegistration {
  id: string;
  name: string;
  allowTurns: boolean;
  canSignIn: boolean;
  status: AcpStatus | null;
  history: AcpUsageSample[];
  /** The last check failed: the agent is unreachable until one succeeds. */
  checkError?: { reason: string; at: number } | null;
  /** The detected agent this registration came from (`claude`, `codex`, …), if it came from one. */
  detectedId?: string | null;
}
export interface ModelProvider { id: string; kind: "anthropic" | "openai" | "ollama" | "openai_compatible"; baseUrl?: string; apiKeyItem?: string; models: string[]; default?: string; speech?: { transcribe?: string; speak?: string; voice?: string } }


/** Cancel work without removing an installed runtime; only old hosts use DELETE as a fallback. */
export async function cancelEngineDownload(id: string, send: (method: string, path: string, body?: unknown) => Promise<unknown> = req) {
  const base = `/api/v1/engines/${encodeURIComponent(id)}`;
  try { return await send("POST", `${base}/cancel`); }
  catch (e) {
    const status = (e as { status?: number } | null)?.status;
    if (status !== 404 && status !== 405) throw e;
    return send("DELETE", `${base}/download`);
  }
}

// ---------------------------------------------------------------- browser engines (CONTRACT § 3.6)

/** What an engine can do. `extensions` is `true` or the extension family ("chrome"); `drm` lists key systems. */
export interface EngineFeatures { extensions?: boolean | string; devtools?: boolean | string; drm?: string[] }
/** One row of `GET /api/v1/engines`. `id` is `"system"` or an engine pack's app id. `current` and `kind` are optional additions. */
export interface EngineInfo {
  id: string;
  family: "webkit" | "chromium";
  label: string;
  builtIn: boolean;
  installed: boolean;
  downloaded: boolean;
  version?: string;
  downloadBytes?: number;
  diskBytes?: number;
  running?: { store: string; pages: number; stats?: { processes: number; memoryBytes: number } | null }[];
  available: boolean;
  reason?: string;
  features: EngineFeatures;
  /** The engine new pages open in (`browser.engine`), when the host says. */
  current?: boolean;
  /** How the engine puts pixels on screen: a native view or frames streamed to the app. Derived from `builtIn` when absent. */
  kind?: "native" | "offscreen";
  /** A download in flight when the list was read. */
  download?: Partial<EngineProgress> | null;
  /** Why the engine last failed to start (cleared when it next starts). `message` is a sentence for the person. */
  startError?: { message: string; cause?: string; at?: number } | null;
  /**
   * How far the pack's build is behind upstream Chrome (ER1). `staleDays` is the host's count of days since `minUpstream`; `stale`
   * is `"warn"` past 21 days and `"refused"` past 42 (the host then will not start it and says so in `reason`). `warning` is the
   * host's sentence for either. All absent for Built-in and for a pack that names no `minUpstream`.
   */
  stale?: "ok" | "warn" | "refused" | null;
  staleDays?: number | null;
  warning?: string | null;
  minUpstream?: string | null;
  /** The last day (`YYYY-MM-DD`) the host starts this version. */
  startsUntil?: string | null;
}
/** Event `engine.progress`. */
export interface EngineProgress { id: string; phase: "downloading" | "verifying" | "unpacking" | "warming" | "cancelled" | "ready" | "error"; received?: number; total?: number; error?: string }
/** Result of `POST /api/v1/engines/switch`. */
export interface SwitchResult { cookies: { moved: number; skipped: number }; notMoved: string[]; warnings: string[] }

/**
 * The body of `GET /api/v1/engines` is `{engines, current, platform}` (a bare list is accepted too). A row gets `current` when it says
 * `current` or `selected`, or is the top-level `current` id. `download` on a row is an in-flight download.
 */
export function normalizeEngines(body: unknown): EngineInfo[] {
  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as { engines?: unknown; current?: unknown }) : undefined;
  const rows = obj ? obj.engines : body;
  if (!Array.isArray(rows)) return [];
  const top = typeof obj?.current === "string" ? obj.current : undefined;
  return (rows as (EngineInfo & { selected?: boolean; family?: unknown; features?: EngineFeatures })[])
    .filter((r) => r && typeof r.id === "string" && r.id)
    .map((r) => ({
      ...r,
      family: r.family === "chromium" ? "chromium" : "webkit",
      features: r.features ?? {},
      current: r.current === true || r.selected === true || (top !== undefined && r.id === top) ? true : undefined,
    }));
}

/**
 * True when the host's own list already has a row (`installed: false`, with `downloadBytes`) for each engine pack the
 * catalog offers (`catalogPacks: true`, EUX7). The shell then uses the host's rows and does not merge the catalog in.
 */
export function hostListsCatalogEngines(body: unknown): boolean {
  return !!body && typeof body === "object" && !Array.isArray(body) && (body as { catalogPacks?: unknown }).catalogPacks === true;
}

/**
 * Only for an older host, which lists only the engine packs that are installed (see `hostListsCatalogEngines`). A pack that
 * the catalog offers but is not installed yet (`dev.mini.engine.chromium`) is added as a row with `installed: false`, so the
 * first-run choice and Settings can offer it: picking it installs the pack, then downloads the engine. The family comes from
 * the id (`dev.mini.engine.<family>`); the size is not known, so it shows as an estimate until the pack is installed.
 */
export function mergeCatalogEngines(list: EngineInfo[], catalog: unknown): EngineInfo[] {
  if (!Array.isArray(catalog)) return list;
  const have = new Set(list.map((e) => e.id));
  const extra: EngineInfo[] = [];
  for (const c of catalog as { packageId?: string; name?: string; availability?: string }[]) {
    const m = typeof c?.packageId === "string" ? /^dev\.mini\.engine\.(chromium|webkit)$/.exec(c.packageId) : null;
    if (!m || have.has(c.packageId!) || (c.availability && c.availability !== "available")) continue;
    have.add(c.packageId!); // two catalogs (this computer's and a portal's) can offer the same pack: one row
    extra.push({ id: c.packageId!, family: m[1] as "chromium" | "webkit", label: c.name || c.packageId!, builtIn: false, installed: false, downloaded: false, available: true, features: {} });
  }
  return extra.length ? [...list, ...extra] : list;
}


// ---------------------------------------------------------------- data protection (D7, D13; HOST_API "Data protection")
export interface RecoveryDoc { key: string; fingerprint: string; clipboard: string; sheet: string; fileName: string; mime: string }
export interface DataProtectionStatus {
  /** `ready`, `locked` (a key exists but is not available) or `needs_setup` (no keychain: choose a passphrase). */
  state: "ready" | "locked" | "needs_setup";
  reason?: "needs_passphrase" | "os_key_lost" | "os_access_denied" | "keyring_lost" | "user_locked";
  why?: string;
  unlockedBy?: "os" | "recovery" | "passphrase";
  protection?: "Strong" | "Standard" | "Passphrase" | "Weak";
  keystore: { backend: string; level: string; available: boolean };
  recovery?: { acknowledged: boolean; fingerprint?: string | null };
  recoveryPending: boolean;
  hasPassphrase?: boolean; hasOsSlot?: boolean;
  canUsePassphrase?: boolean; canUseRecovery?: boolean; canRetryOs?: boolean; keyringLost?: boolean;
  /** Lock when idle / asleep (DP9). `idleMinutes` 0 is off; `custom` is false while the defaults apply. */
  autoLock?: AutoLock;
  /** Touch ID as an extra confirmation (macOS): this Mac can ask, the setting is on, and it can open a Mini locked on purpose. */
  touchId?: { /** What the computer calls the check, inside a sentence: "Touch ID", "your computer password". Older hosts leave it out. */ name?: string; available: boolean; enabled: boolean; canUnlock: boolean };
  migration: { needed: boolean; unsealed: number; running: boolean; state?: { mode: string; done: boolean; fraction: number; sealed: number; total: number } | null };
}
export interface AutoLock { idleMinutes: number; onSleep: boolean; custom: boolean }
/** What the header of a `.minibackup` says (readable without the secret). `wrap` is how it is sealed. */
export interface BackupInfo { version: number; createdAt: number; wrap: "passphrase" | "recovery"; recoveryFingerprint?: string | null; producer: string }
/** `olderLeftOut`: the kinds that were too many for one file, so the oldest of them are not in it (`activity`, `requests`, `history`). */
export interface BackupResult { file: string; bytes: number; counts: Record<string, number>; olderLeftOut?: string[]; /** Pictures past the most one backup takes, the oldest. */ picturesLeftOut?: number; /** Saved entries that could not be read, so they are not in the file. */ unreadable?: number; info: BackupInfo }
/** What a backup made now would hold beside the data of apps. An older Mini does not say. */
export interface BackupContents { pictures: { count: number; bytes: number; leftOut: number; leftOutBytes: number }; skills: number }
export type RestoreSection = { restored: number; skipped: number };
export interface RestoreLeftOut { id: string; name: string; entries: number; reason: "updating" | "backup_newer" | "backup_older"; why: string }
/** What a restore did. In `kv`: `added` and `replaced` make up `restored`; `kept` are the values here that differ and stayed. `undo` is the id of its way back. */
export interface RestoreReport {
  /** `names` and `ids`: the workspaces that were added, in the same order. */
  workspaces?: RestoreSection & { names?: string[]; ids?: string[] };
  kv?: RestoreSection & { added?: number; replaced?: number; same?: number; kept?: number; appsLeftOut?: { appId: string; name?: string; reason?: string; why: string }[] };
  activity?: RestoreSection; requests?: RestoreSection; history?: RestoreSection; vault?: RestoreSection;
  settings?: { restored: number; same: number; kept: number };
  skills?: { restored: number; kept: number };
  pictures?: { restored: number; same: number; renamed: number; noFolder: number; skipped: number };
  missingApps?: MissingApp[];
  /** The workspace here that the backup's came into, when it did. */
  into?: { id: string; name: string } | null;
  undo?: string | null;
}
/** An app the backup names that is not here. `add`: the Library here has it. `from` says where the others came from. */
export interface MissingApp { id: string; name: string; from: "mini" | "organisation" | "folder" | "file"; publisher?: string | null; add: boolean }
/** One app's data in a backup, next to what is here. `id` is `core` for what Mini itself keeps. */
export interface RestorePreviewApp { id: string; name: string; installed: boolean; add: number; same: number; differ: number; backupNewer: number; hereNewer: number }
export interface RestorePreviewCount { add: number; here: number }
/** What is inside a backup: counts only, nothing is written. `wayBack` says, for each answer to "what if something differs", whether the restore could be undone. */
export interface RestorePreview {
  madeAt: number | null;
  apps: RestorePreviewApp[];
  leftOut: RestoreLeftOut[];
  /** `names`: the workspaces that would be added. */
  workspaces: RestorePreviewCount & { names?: string[] }; activity: RestorePreviewCount; requests: RestorePreviewCount; history: RestorePreviewCount;
  vault: RestorePreviewCount | { count: number; locked: true } | null;
  wayBack: { keep: boolean; newer: boolean; days: number };
  // The rest is not in the answer of an older Mini.
  /** `replace`: this Mini is as it was installed, so the backup's settings take the place of those here. */
  settings?: { add: number; same: number; differ: number; replace: boolean };
  skills?: RestorePreviewCount & { differ: number };
  pictures?: RestorePreviewCount & { renamed: number; bytes: number; noFolder: number; skipped: number };
  missingApps?: MissingApp[];
  /** The backup's workspace can come into the one the person is in (`to`), instead of beside it. `into`: what this answer counts with. */
  place?: { from: string; to: string; best: RestoreInto; into: RestoreInto; untouched: boolean } | null;
}
export type RestoreInto = "here" | "own";
export type BackupSecret = { passphrase?: string; recoveryKey?: string };
export type RestoreSectionName = "workspaces" | "kv" | "activity" | "requests" | "history" | "vault" | "settings" | "skills" | "files";
/** Left out, a choice is the host's own default: everything, and what is here stays. */
export interface RestoreChoice { apps?: string[]; sections?: RestoreSectionName[]; whenDifferent?: "keep" | "newer"; withoutWayBack?: boolean; into?: RestoreInto }
export interface RestoreUndoInfo { id: string; at: number; until: number; added: number; replaced: number; madeAt?: number | null }
export interface BackupStatus { lastAt: number | null; undo: RestoreUndoInfo | null }
export type BackupEvery = "day" | "week";
/** Automatic backups. `locked`: Mini is locked and nothing else is said. `problem` is why there is no new one, in words. */
export interface AutoBackupStatus {
  locked?: boolean; canChange: boolean;
  on: boolean; every: BackupEvery; /** The full path; left out where Mini runs on another computer. */ folder?: string; folderName: string; keep: number; includeVault: boolean;
  opensWith: "passphrase" | "recovery" | null; running: boolean;
  last: { at: number; name: string; folderName: string; /** `locked`: wanted, but the vault was locked. */ vault: "in" | "locked" | "off"; /** Saved entries that could not be read, so they are not in it. */ unreadable?: number } | null;
  nextAt: number | null;
  problem: { reason: string; message: string } | null;
}
/** Without a secret the one there is stays. The host makes a key from it and keeps only that. */
export type AutoBackupChange = { on: false } | ({ on: true; every: BackupEvery; folder: string; keep: number; includeVault: boolean } & BackupSecret);
export interface RestoreUndone { removed: number; putBack: number; changed: number; workspacesKept: number }
export type RetentionClass = "transcripts" | "audit" | "history";
export interface RetentionInfo { days: number; personDays: number; default: number; source: "default" | "setting" | "org_max" | "org_hold"; orgMax: number | null; orgMin: number | null; locked: boolean }
export interface RetentionView { classes: Record<RetentionClass, RetentionInfo>; preview: { count: number; answered: string | null }; lastSweep: number | null }
export interface SealedInfo { sealed: { id: string; label: string; where: string }[]; visible: string[]; notProtected: string[] }

/** `GET /models/providers/discover`: what Mini found without asking. */
export interface ProviderDiscovery {
  runtimes: { kind: string; label: string; baseUrl: string; reachable: boolean; models: string[] }[];
}
/** Keep only well-formed rows, so a partial answer never breaks first run. */
export function normalizeDiscovery(raw: unknown): ProviderDiscovery {
  const r = (raw ?? {}) as Partial<Record<keyof ProviderDiscovery, unknown>>;
  const runtimes = (Array.isArray(r.runtimes) ? r.runtimes : []).filter((x: any) => x && typeof x.kind === "string").map((x: any) => ({
    kind: x.kind as string, label: typeof x.label === "string" && x.label ? x.label : x.kind, baseUrl: typeof x.baseUrl === "string" ? x.baseUrl : "",
    reachable: x.reachable === true, models: Array.isArray(x.models) ? x.models.filter((m: unknown): m is string => typeof m === "string") : [],
  }));
  return { runtimes };
}

/** Where a detected coding agent stands, as Settings shows it. */
export type DetectedState = "ready" | "checking" | "unreachable" | "needsSignIn" | "installed" | "removed" | "locked";
const DETECTED_STATES: readonly DetectedState[] = ["ready", "checking", "unreachable", "needsSignIn", "installed", "removed", "locked"];
export interface DetectedAgent {
  /** Stable detection id (`claude`, `claude:naga`, `codex`, …). */
  id: string;
  name: string;
  binaryPath: string;
  state: DetectedState;
  /** Why the last check failed, when `state` is `unreachable`. */
  reason: string | null;
  /** Its own sign-in is on this computer, whatever Mini has made of it so far (`state`). */
  signedIn?: boolean;
  /** The ACP registration it became, if any (absent when removed, locked or not signed in). */
  registration: AcpRegistration | null;
  /** How to launch it, for registering a not-yet-signed-in agent so it can be signed in. */
  command: string;
  args: string[];
  profile?: [string, string];
}
/** A provider read live from an API key in the environment; never stored. */
export interface EnvProvider { id: string; envVar: string; provider: string; name: string; models: string[]; reason: string | null; coveredByOwn: boolean }
/** `GET /models/detected` (and the answer to rescan/restore). */
export interface DetectedView { locked: boolean; agents: DetectedAgent[]; envProviders: EnvProvider[] }
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** Keep only well-formed rows; an unknown state reads as `installed` rather than breaking the list. */
export function normalizeDetected(raw: unknown): DetectedView {
  const r = (raw ?? {}) as Record<string, unknown>;
  const agents = (Array.isArray(r.agents) ? r.agents : []).filter((x: any) => x && typeof x.id === "string").map((x: any): DetectedAgent => ({
    id: x.id, name: str(x.name) ?? x.id, binaryPath: str(x.binaryPath) ?? "",
    state: DETECTED_STATES.includes(x.state) ? x.state : "installed",
    reason: str(x.reason),
    ...(x.detectedStatus === "signedIn" ? { signedIn: true } : {}),
    registration: x.registration && typeof x.registration.id === "string" ? (x.registration as AcpRegistration) : null,
    command: str(x.command) ?? "",
    args: Array.isArray(x.args) ? x.args.filter((a: unknown): a is string => typeof a === "string") : [],
    profile: Array.isArray(x.profile) && x.profile.length === 2 && x.profile.every((p: unknown) => typeof p === "string") ? [x.profile[0], x.profile[1]] : undefined,
  }));
  const envProviders = (Array.isArray(r.envProviders) ? r.envProviders : []).filter((x: any) => x && typeof x.id === "string" && typeof x.envVar === "string").map((x: any): EnvProvider => ({
    id: x.id, envVar: x.envVar, provider: str(x.provider) ?? "", name: str(x.name) ?? x.envVar,
    models: Array.isArray(x.models) ? x.models.filter((m: unknown): m is string => typeof m === "string") : [],
    reason: str(x.reason), coveredByOwn: x.coveredByOwn === true,
  }));
  return { locked: r.locked === true, agents, envProviders };
}
/** `GET /portal/local`: the portal Mini runs for a team on this computer. */
export interface LocalPortalStatus { running: boolean; listenUrl?: string | null; dataDir: string; pid?: number | null; lastError?: string | null; setupCode?: string | null; demoAccounts?: { email: string; role: string; password?: string | null }[] }

const HTTP_ONLY: RequestInit = { cache: "no-store" };

/** What the link to an environment is doing (the host's `LinkState`, tagged by `state`). */
export type LinkState =
  | { state: "connecting" | "connected" | "offline" | "revoked" }
  | { state: "mismatch"; message: string }
  | { state: "port-in-use"; port: number };

/** An environment as the host lists it: `local` first, then each paired remote (`address`, `scope`, `url` only on remotes). */
export type EnvironmentView = {
  id: string;
  name: string;
  kind: "local" | "remote";
  address?: string;
  scope?: "full" | "read-only";
  port?: number;
  lastConnectedAt?: number | null;
  /** The remote endpoint's origin, never its window token. */
  url?: string | null;
  link: LinkState;
};

export interface HostStatus {
  version: string; role: string; profile: string; uptimeMs: number; relaySession?: string | null; portals: { id: string; url: string; status: string }[];
  /** The host API version ("v1"), the embedded shell's SHA-256 and whether the host runs in development mode (Settings › About). */
  api?: string; shellBuild?: string; dev?: boolean;
  /** What this host can do here, apart from what any app is allowed (HOST_API § status). An older host sends none. */
  capabilityAvailability?: Record<string, CapabilityAvailability>;
}

/** An account on a chat platform that reached a channel's bot. `since` is RFC 3339. */
export interface ChannelAccount { id: string; handle?: string; name?: string; state: "pending" | "connected"; since: string }
/** One secret a chat platform needs from the owner. `help` is one plain line on where to find it, or empty. Never carries a value. */
export interface ChannelCredentialField { key: string; label: string; help: string }
/**
 * A chat platform the agent can be reached from. No credential value is ever part of it. `hasToken` says nothing more has to
 * be saved before it can be turned on: every field of `credentials` is stored, or the platform has none.
 */
export interface Channel {
  id: string; name: string; state: "off" | "connecting" | "on" | "error"; error?: string; hasToken: boolean; enabled: boolean;
  /** The secrets to ask for, in order. Empty for a platform that needs none. */
  credentials: ChannelCredentialField[];
  /** False when the platform cannot run on this computer; `unavailableReason` says why ("Needs macOS"). */
  available: boolean; unavailableReason?: string;
  /** Plain text on how to set the platform up, one step per line. May be empty. */
  setupHelp: string;
  /** What the platform calls an account's id ("Telegram ID"). */
  accountLabel: string;
  bot?: { handle: string }; accounts: ChannelAccount[];
  /** A pairing code is live until `expiresAt` (RFC 3339). The code itself comes once, from `pairChannel`. */
  pairing?: { expiresAt: string };
  /** For a platform that delivers by webhook: what to paste into the platform's settings so messages reach Mini. */
  webhook?: { url: string; verifyToken: string };
}
/** A one-time pairing code, returned only when it is made. `expiresAt` is RFC 3339. */
export interface ChannelPairing { code: string; expiresAt: string }

/**
 * `GET /api/v1/bootstrap`: what the shell reads for its first paint, in one round trip. Each part has the shape of its own
 * endpoint, for the active context (`requests` are the pending ones). Every part is optional here: the caller checks what
 * it got, and reads a part the host left out from that part's endpoint.
 */
export interface BootstrapPayload {
  status?: HostStatus;
  settings?: Record<string, unknown>;
  contexts?: ContextsTree;
  /** Slim rows (`?apps=slim`); an older host sends full ones, which have every slim field. */
  apps?: ShellApp[];
  layout?: Layout | null;
  requests?: ApprovalRequest[];
  sessions?: SessionInfo[];
  sidebar?: { entries?: unknown[] };
}

/**
 * An action as a slim app row carries it: no `description` or `output`, and `input` reduced to `{ required }` (typed as the
 * full action types it, so a full manifest is also a slim one).
 */
export type SlimAction = Pick<ActionDef, "id" | "title" | "input" | "sideEffect" | "handler" | "timeoutMs" | "view" | "reads">;
/** A capability as a slim app row carries it: its id and constraints (`privacy`, `hosts`, ...), no `reason`. */
export type SlimCapability = { id: CapabilityId; [constraint: string]: unknown };
/**
 * The manifest in a slim app row (`GET /apps?view=slim`, `GET /bootstrap?apps=slim`): what the shell reads from its `apps`
 * list. The rest (settings, roles, schemas, ...) comes from `GET /apps/{id}` (`api.app`), and action input schemas from
 * `GET /actions` (`api.actions`). A host without slim rows sends the full manifest, which has all of this.
 */
export type SlimManifest = Pick<
  Manifest,
  "id" | "name" | "version" | "publisher" | "description" | "icon" | "iconLayers" | "category" | "audience" | "entry" | "views" | "widgets" | "intents" | "provides" | "consumes" | "kind" | "pack" | "surfaces" | "topbar" | "intro" | "extensionPoints"
> & { needsComputer?: boolean; requires?: string[]; actions: SlimAction[]; capabilities: SlimCapability[] };
/** An app in the shell's `apps` list: an installed app row with a slim manifest. */
/** `firstParty` is the host's word that the app came with Mini (never the manifest's); an older host does not send it. */
/** `removedAt` is null for one that was removed before Mini wrote that down; its name is then its id. */
export interface RemovedApp { id: string; name: string; removedAt: number | null; bytes: number }
export type ShellApp = Omit<InstalledApp, "manifest"> & { manifest: SlimManifest; manifestView?: "slim"; firstParty?: boolean; customisable?: boolean; /** Who shares an app made in Builder, as its Portal names them. */ sharedBy?: string; /** Its name for everyone, when it goes by a second one here (state/toldApart.ts). */ ownName?: string; /** Made in Builder, with a tour for someone new to it (state/appTour.ts). */ tour?: boolean; /** What an app made in Builder was called until now: it goes by its next version's name already. */ nameBefore?: string; /** Marks its new icon, which it shows before that version is taken. */ iconMark?: string };

export interface CatalogWithStatus {
  entries: CatalogEntry[];
  /** Installed apps whose recorded Portal did not return a checked catalogue. Absent on older hosts. */
  uncheckedUpdates?: { id: string; name: string }[];
}

export interface AppAccessUse { capability: string; last: number; agent?: number | null; week: number; month: number; /** One number a day, the last two weeks, the oldest first. */ days: number[] }
export interface AppAccessReport { uses: AppAccessUse[]; once: { capability: string; until: number }[] }

export const api = {
  status: () => req<HostStatus>("GET", "/api/v1/status"),
  /**
   * The whole first load in one request (a host without the endpoint answers 404: the caller then reads each part). The
   * `settings` part also fills the `coreSettings` cache, unless the settings changed while the request was in flight.
   */
  bootstrap: async (): Promise<BootstrapPayload> => {
    const gen = coreSettingsGen;
    const key = `${base}\0${token}`;
    const r = await req<BootstrapPayload>("GET", "/api/v1/bootstrap?apps=slim");
    if (Array.isArray(r?.apps)) r.apps = toldApart(r.apps);
    const settings = r?.settings;
    const st = r?.status;
    entryUrls = !!st && typeof st === "object" && typeof st.version === "string";
    if (token && coreSettingsGen === gen && settings && typeof settings === "object" && !Array.isArray(settings)) {
      coreSettingsCache = { key, value: settings, at: Date.now() };
    }
    return r;
  },

  // context
  contexts: () => req<ContextsTree>("GET", "/api/v1/contexts"),
  setActive: (c: Context) => req<Context>("PUT", "/api/v1/contexts/active", c),
  createLocalWorkspace: (name: string, folder?: string, seedStarter?: boolean) => req<{ id: string; name: string; folder?: string }>("POST", "/api/v1/local/workspaces", { name, folder, seedStarter }),
  /** Where `seedWorkspace` would make the folder. Makes nothing. */
  seedPlace: (id: string) => req<{ folder: string }>("GET", `/api/v1/local/workspaces/${encodeURIComponent(id)}/seed`),
  seedWorkspace: (id: string) => req<{ id: string; name: string; folder?: string }>("POST", `/api/v1/local/workspaces/${encodeURIComponent(id)}/seed`, {}),
  /** The folder a team workspace has on this computer; null takes it away. */
  setTeamFolder: (context: Context, folder: string | null) => req<{ workspace: string; folder: string | null }>("PUT", "/api/v1/team/workspace-folder", { context, folder }),
  updateLocalWorkspace: (id: string, patch: { name?: string; folder?: string | null }) => req("PATCH", `/api/v1/local/workspaces/${encodeURIComponent(id)}`, patch),
  deleteLocalWorkspace: (id: string) => req("DELETE", `/api/v1/local/workspaces/${encodeURIComponent(id)}`),

  // accounts
  accounts: () => req<any[]>("GET", "/api/v1/accounts"),
  connectAccount: (b: { portalUrl: string; email: string; password: string; inviteToken?: string; name?: string; register?: boolean; setupCode?: string; recoveryCode?: string }, init?: RequestInit) => req<any>("POST", "/api/v1/accounts", b, init),
  removeAccount: (id: string) => req("DELETE", `/api/v1/accounts/${id}`),
  /** Re-read the account's organisations and workspaces from its portal (after something was created there). */
  refreshAccount: (id: string) => req<AccountNode>("POST", `/api/v1/accounts/${id}/refresh`),
  /** Change the account's portal password; the portal signs out its other sessions and this computer stays signed in. */
  changeAccountPassword: (id: string, currentPassword: string, newPassword: string) =>
    req<{ ok: true; otherSessionsRevoked: number }>("POST", `/api/v1/accounts/${encodeURIComponent(id)}/password`, { currentPassword, newPassword }),
  // Environments are client-local: plain HTTP to this host, never through the relay (an `init` with anything beyond `signal`
  // makes `RelayRpc.request` hand the call to HTTP). Failures reject with a `HostError` (`code`, `message`).
  environments: () => req<{ environments: EnvironmentView[] }>("GET", "/api/v1/environments", undefined, HTTP_ONLY),
  addEnvironment: (link: string, name: string) => req<EnvironmentView>("POST", "/api/v1/environments", { link, name }, HTTP_ONLY),
  removeEnvironment: (id: string) => req<void>("DELETE", `/api/v1/environments/${encodeURIComponent(id)}`, undefined, HTTP_ONLY),
  /** The portal Mini manages on this computer (`mini portal` in the background). */
  localPortal: () => req<LocalPortalStatus>("GET", "/api/v1/portal/local"),
  /** Start it and wait until it is healthy. */
  localPortalStart: (b: { listen?: string; dataDir?: string; seedDemo?: boolean } = {}) => req<LocalPortalStatus>("POST", "/api/v1/portal/local/start", b),
  localPortalStop: () => req<LocalPortalStatus>("POST", "/api/v1/portal/local/stop", {}),
  portal: <T = any>(account: string, method: string, path: string, body?: unknown, init?: { cache: "no-store" } | { keepalive: true }) => req<T>(method, `/api/v1/portal/${account}/${path.replace(/^\//, "")}`, body, init),

  // Relay: trusted shell controls; tokens never enter an app frame.
  relay: () => req<RelaySnapshot>("GET", "/api/v1/relay"),
  saveRelay: (config: RelayConfig & { tunnelToken?: string }) => req("PUT", "/api/v1/relay", config),
  startRelay: () => req("POST", "/api/v1/relay/start", {}),
  stopRelay: () => req("POST", "/api/v1/relay/stop", {}),
  testRelay: () => req<RelayTest>("POST", "/api/v1/relay/test", {}),
  testRelayWarp: () => req<RelayWarpTest>("POST", "/api/v1/relay/warp/test", {}),
  pairRelay: (scope: RelayScope, remember?: boolean) => req<RelayPair>("POST", "/api/v1/relay/pair", remember ? { scope, remember: true } : { scope }),
  relaySessions: () => req<{ sessions: RelaySession[] }>("GET", "/api/v1/relay/sessions"),
  revokeRelaySession: (id: string) => req<{ revoked: true }>("DELETE", `/api/v1/relay/sessions/${encodeURIComponent(id)}`),
  relayDevices: () => req<{ devices: RelayDevice[] }>("GET", "/api/v1/relay/devices"),
  forgetRelayDevice: (id: string) => req<{ forgotten: true }>("DELETE", `/api/v1/relay/devices/${encodeURIComponent(id)}`),
  relayLink: () => req<RelayLink>("GET", "/api/v1/relay/link"),
  /** Follow host apps for this Relay session (the host fills in the caller's own session): the Remote app's existing command. */
  setRelayFollow: (enabled: boolean) => req<{ ok: boolean; followHostApps: boolean; relaySession: string }>("POST", "/api/v1/remote/act", { op: "set_relay_follow", enabled }),
  setRelayLink: (body: { enabled: boolean; rotate?: boolean }) => req<RelayLink>("PUT", "/api/v1/relay/link", body),

  // Channels: trusted shell controls; the bot token goes in and never comes back.
  channels: () => req<{ channels: Channel[] }>("GET", "/api/v1/channels"),
  setChannel: (id: string, body: { token?: string; credentials?: Record<string, string>; enabled?: boolean }) => req<Channel>("PUT", `/api/v1/channels/${encodeURIComponent(id)}`, body),
  removeChannel: (id: string) => req<unknown>("DELETE", `/api/v1/channels/${encodeURIComponent(id)}`),
  pairChannel: (id: string) => req<ChannelPairing>("POST", `/api/v1/channels/${encodeURIComponent(id)}/pair`, {}),
  connectChannelAccount: (id: string, accountId: string) => req<unknown>("POST", `/api/v1/channels/${encodeURIComponent(id)}/accounts/${encodeURIComponent(accountId)}/connect`, {}),
  disconnectChannelAccount: (id: string, accountId: string) => req<unknown>("DELETE", `/api/v1/channels/${encodeURIComponent(id)}/accounts/${encodeURIComponent(accountId)}`),

  // apps and catalog
  apps: async () => toldApart(await req<InstalledApp[]>("GET", "/api/v1/apps?context=current")),
  /** The space each installed app takes on this computer, and what removed apps left (crates/mini-host/src/app_storage.rs). */
  appsStorage: () => req<{ apps: { id: string; savedItems: number; savedBytes: number; filesBytes: number; serverBytes: number; copiesBytes: number }[]; removed: { apps: number; bytes: number } }>("GET", "/api/v1/apps/storage"),
  /** Slim app rows for `context` (default: the active one): the shell's `apps` list. */
  shellApps: async (context: URLSearchParams = new URLSearchParams({ context: "current" })) => {
    const q = new URLSearchParams(context);
    q.set("view", "slim");
    return toldApart(await req<ShellApp[]>("GET", `/api/v1/apps?${q}`));
  },
  app: (id: string) => req<InstalledApp & { grants: Grant[]; settings: Record<string, unknown>; storageBytes?: number; storage?: { keys: number; bytes: number }; uninstallReview?: { keep: string; purge: string }; actionNames?: unknown; customisable?: boolean; tour?: boolean }>("GET", `/api/v1/apps/${id}`)
    .then((a) => { noteActionNames(a?.actionNames); return a?.storage && a.storageBytes === undefined ? { ...a, storageBytes: a.storage.bytes } : a; }),
  /** Editable Builder source bundled with an installed app (`builder-source.json`). Shell-only. */
  appSource: (id: string) => req<{ source: unknown; teamKey?: string }>("GET", `/api/v1/apps/${encodeURIComponent(id)}/source`),
  /** Shell-mediated save of a personal skill copy (e.g. from a team skill). Local shell only. */
  savePersonalSkill: (body: { name: string; description: string; body: string }) =>
    req<{ id: string; name: string; description: string; source: string; bytes: number; hash?: string }>("POST", "/api/v1/skills/personal", body),
  /** Which of these program names are on this computer, found the way Mini finds the programs it starts. */
  programsOnPath: (names: string[]) => req<{ programs: Record<string, boolean> }>("GET", `/api/v1/catalog/programs${q({ names: names.join(",") })}`),
  catalog: (search?: string) => req<CatalogEntry[]>("GET", `/api/v1/catalog${q({ context: "current", q: search })}`),
  catalogWithStatus: async (opts?: { localOnly?: boolean; refresh?: boolean }): Promise<CatalogWithStatus> => {
    const qs = q({
      context: "current",
      includeStatus: 1,
      local: opts?.localOnly ? 1 : undefined,
      refresh: opts?.refresh ? 1 : undefined,
      swr: !opts?.localOnly && !opts?.refresh ? 1 : undefined,
    });
    const catalog = await req<CatalogWithStatus | CatalogEntry[]>("GET", `/api/v1/catalog${qs}`);
    const read = Array.isArray(catalog) ? { entries: catalog } : catalog;
    noteCatalog(read?.entries);
    return read;
  },
  // widgets (AK8, AK19): the lightweight runtime draws them in the shell; no app frame is involved
  /** `GET /widgets` answers `{widgets: [...]}`. */
  widgets: async (): Promise<WidgetInfo[]> => { const r = await req<{ widgets?: WidgetInfo[] } | WidgetInfo[] | null>("GET", "/api/v1/widgets?context=current"); return Array.isArray(r) ? r : Array.isArray(r?.widgets) ? r.widgets : []; },
  widgetRead: (app: string, widget: string, input?: unknown, force = false) => req<WidgetState>("POST", "/api/v1/widgets/read", { app, widget, input, force }),
  widgetDetail: (app: string, widget: string, input?: unknown) => req<{ data: unknown; wallMs: number }>("POST", "/api/v1/widgets/detail", { app, widget, input }),
  widgetWatch: (holder: string, keys: { app: string; widget: string; input?: unknown }[]) => req<{ watching: number }>("POST", "/api/v1/widgets/watch", { holder, keys }),
  widgetResume: (app: string, widget: string, input?: unknown) => req<WidgetState>("POST", "/api/v1/widgets/resume", { app, widget, input }),
  widgetUsage: () => req<WidgetUsage>("GET", "/api/v1/widgets/usage"),
  // services and background tasks (AK11): Settings, Running
  running: () => req<RunningList>("GET", "/api/v1/running"),
  runningAct: (app: string, what: "enable" | "disable" | "pause" | "resume") => req<RunningRow>("POST", `/api/v1/running/${encodeURIComponent(app)}/${what}`, {}),
  runningRun: (app: string, trigger?: string) => req<{ started: boolean; skipped?: boolean; reason?: string; row: RunningRow }>("POST", `/api/v1/running/${encodeURIComponent(app)}/run`, trigger ? { trigger } : {}),
  // widget suggestions (AK10): local usage counters (counts of apps opened and actions pressed, no content)
  usage: () => req<UsageInfo>("GET", "/api/v1/usage"),
  usageRecord: (app: string, action?: string) => req<{ recorded: boolean }>("POST", "/api/v1/usage/record", { app, action }),
  usageClear: () => req<{ cleared: boolean }>("DELETE", "/api/v1/usage"),
  /** `replace: true` is the person's answer to `app_id_taken`: the review then carries `replaces` and a warning. */
  /**
   * Install a package. `trustFirstParty` (first run's express install of bundled apps) asks the host to install a
   * first-party package without a review; a host that still wants one answers `status: "review"` as usual.
   */
  install: async (source: unknown, scope: { kind: string; id?: string; trustFirstParty?: boolean }, replace = false): Promise<{ status: "installed"; app: InstalledApp } | { status: "review"; review: InstallReview }> => {
    const { trustFirstParty, ...sc } = scope;
    const r = await req<any>("POST", "/api/v1/apps/install", { source, scope: sc, ...(replace ? { replace: true } : {}), ...(trustFirstParty ? { trustFirstParty: true } : {}) });
    return r?.status === "review" ? { status: "review", review: normalizeReview(r.review) } : r;
  },
  confirmInstall: (reviewId: string, grants: string[]) => req<{ status: "installed"; app: InstalledApp }>("POST", "/api/v1/apps/install/confirm", { reviewId, grants }),
  // updates (AK6): the offers, one click to update, the per-app policy, and the shell's report that the new version started.
  appUpdate: () => req<AppUpdateStatus>("GET", "/api/v1/app-update"),
  appUpdateCheck: () => req<AppUpdateStatus>("POST", "/api/v1/app-update/check"),
  /** Start fetching the newer Mini; answers at once with stage `downloading`, the end comes as the `app.update.stage` event. */
  appUpdateDownload: () => req<AppUpdateStatus>("POST", "/api/v1/app-update/download"),
  /** Check the held download again, put it in place of the installed Mini (the old one is kept) and restart. */
  appUpdateInstall: () => req<AppUpdateStatus>("POST", "/api/v1/app-update/install"),
  updates: () => req<UpdatesPayload>("GET", `/api/v1/updates${q({ context: "current" })}`),
  updateApp: async (id: string, o: { version?: string; scope?: { kind: string; id?: string }; expectedSource?: string; expectedSha256?: string } = {}): Promise<{ status: "updated"; app: InstalledApp } | { status: "review"; review: InstallReview }> => {
    const r = await req<any>("POST", `/api/v1/apps/${encodeURIComponent(id)}/update`, o);
    return r?.status === "review" ? { status: "review", review: normalizeReview(r.review) } : r;
  },
  updatePolicy: (id: string) => req<UpdatePolicy>("GET", `/api/v1/apps/${encodeURIComponent(id)}/update-policy`),
  setUpdatePolicy: (id: string, value: UpdatePolicyValue) => req<UpdatePolicy>("PUT", `/api/v1/apps/${encodeURIComponent(id)}/update-policy`, { value }),
  started: (app: Pick<InstalledApp, "id" | "scope" | "sha256" | "installedAt">, ok: boolean, error?: string) =>
    req<{ probation: boolean; rolledBack?: boolean; kept?: string; version?: string }>("POST", `/api/v1/apps/${encodeURIComponent(app.id)}/started`, {
      scope: app.scope, sha256: app.sha256, installedAt: app.installedAt, ok, error,
    }),
  /** The person puts the version before back, while the host keeps it (24 hours after an update). Not a failed start: that is `started`. */
  rollBackApp: (app: Pick<InstalledApp, "id" | "scope" | "sha256" | "installedAt">) =>
    req<{ rolledBack: boolean; from: string; version: string }>("POST", `/api/v1/apps/${encodeURIComponent(app.id)}/rollback`, {
      scope: app.scope, sha256: app.sha256, installedAt: app.installedAt,
    }),
  uninstall: (id: string, scope?: string, purge = false) => req("DELETE", `/api/v1/apps/${id}${q({ scope, purge: purge ? 1 : undefined })}`),
  uninstallReviewed: (id: string, scope: string, review: string, purge: boolean) =>
    req("POST", `/api/v1/apps/${encodeURIComponent(id)}/uninstall-reviewed`, { scope, review, purge }),
  /** End the app's running worker calls, terminals and tokens without turning it off (CR F5). */
  stopApp: (id: string) => req<{ id: string; stopped: { workerCalls: number; terminals: number; uiInvocations: number; tokens: number } }>("POST", `/api/v1/apps/${id}/stop`),
  /** Running sessions (terminals) of the apps in the active context (CR F4). */
  sessions: () => req<SessionInfo[]>("GET", "/api/v1/sessions?context=current"),
  enable: (id: string, on: boolean) => req("POST", `/api/v1/apps/${id}/${on ? "enable" : "disable"}`),
  settings: (id: string): Promise<Record<string, unknown>> => {
    const key = `${base}\0${token}`;
    const hit = appSettingsCache.get(id);
    if (token && hit && hit.key === key && Date.now() - hit.at < CORE_SETTINGS_TTL_MS) {
      return Promise.resolve(hit.value);
    }
    const inflight = appSettingsInFlight.get(id);
    if (inflight && inflight.key === key) return inflight.promise;
    const gen = appSettingsGen.get(id) ?? 0;
    const promise = req<Record<string, unknown>>("GET", `/api/v1/apps/${id}/settings`).then((value) => {
      if (token && (appSettingsGen.get(id) ?? 0) === gen) {
        appSettingsCache.set(id, { key, value, at: Date.now() });
      }
      return value;
    }).finally(() => {
      if (appSettingsInFlight.get(id)?.promise === promise) appSettingsInFlight.delete(id);
    });
    appSettingsInFlight.set(id, { key, gen, promise });
    return promise;
  },
  saveSettings: (id: string, s: Record<string, unknown>): Promise<any> => {
    const key = `${base}\0${token}`;
    const nextGen = (appSettingsGen.get(id) ?? 0) + 1;
    appSettingsGen.set(id, nextGen);
    appSettingsInFlight.delete(id);
    return req<any>("PUT", `/api/v1/apps/${id}/settings`, s).then((value) => {
      if (token && (appSettingsGen.get(id) ?? 0) === nextGen && value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0) {
        appSettingsCache.set(id, { key, value: value as Record<string, unknown>, at: Date.now() });
        lastSelfAppSave.set(id, Date.now());
      } else {
        invalidateAppSettingsCache(id);
      }
      return value;
    }, (err) => {
      invalidateAppSettingsCache(id);
      throw err;
    });
  },
  /**
   * Token an app iframe uses to call the host as that app (handed over in the bridge `init` message). A local host also
   * names where the app's entry is served under a fresh file grant (`entryUrl`, `/_grant/{grant}/apps/{id}/{selector}/{entry}`,
   * with its `grant` and `selector`); an older host, and a host reached over Relay, leaves them out.
   */
  appToken: (id: string, view?: { id: string; instance: string; surface?: string; context?: Context; install?: Pick<InstalledApp, "scope" | "sha256" | "installedAt"> }) =>
    req<{ token: string; expiresAt?: number; context?: Context; entryUrl?: string; selector?: string; grant?: string }>("POST", `/api/v1/apps/${id}/token`, view ? {
      view: view.id, instance: view.instance, surface: view.surface, context: view.context, install: view.install,
    } : {}),
  /** Surfaces (CONTRACT § 3.14): every enabled app's surfaces with the person's choice applied. */
  surfaces: () => req<AppSurfaces[]>("GET", "/api/v1/surfaces"),
  /** The person's switch and placement for one surface of one app. */
  setSurface: (id: string, surface: string, body: { on?: boolean; placement?: string }) => req<SurfaceInfo>("PUT", `/api/v1/apps/${encodeURIComponent(id)}/surfaces/${encodeURIComponent(surface)}`, body),
  /** One look at a status surface: the host runs the surface's own action under its claim and checks the answer. */
  surfaceStatus: (id: string, surface: string) => req<{ data: StatusData; cached: boolean }>("POST", `/api/v1/surfaces/${encodeURIComponent(id)}/${encodeURIComponent(surface)}/status`),
  /** Open a view *as an app* (host enforces the `shell.views` grant); the host then emits `view.open` to the shell. Without `viewId`, the app's first view. */
  openViewAs: async (appToken: string, body: { appId: string; viewId?: string; slot?: string; instance?: string; newInstance?: boolean; params?: unknown; context?: Context }) => {
    const r = await fetch(`${base}/api/v1/views/open`, { method: "POST", headers: { Authorization: `Bearer ${appToken}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { const d = await r.json().catch(() => null); throw new HostError(r.status, d?.error ?? { code: "forbidden", message: r.statusText }); }
  },
  /**
   * Call a capability *as an app*, with a token from `appToken`. Settings › Browser engine reads and edits the Browser's own site
   * rules this way (its `storage.kv`), so the list and the Browser's menus share one store; nothing else is reached.
   */
  capAs: async <T>(appToken: string, capability: string, op: string, args: unknown, signal?: AbortSignal): Promise<T> => {
    if (PREVIEW) throw new Error("a pack preview makes no request");
    const r = await fetch(`${base}/api/v1/cap/${encodeURIComponent(capability)}/${encodeURIComponent(op)}`, { method: "POST", headers: { Authorization: `Bearer ${appToken}`, "Content-Type": "application/json" }, body: JSON.stringify(args ?? {}), signal });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new HostError(r.status, d?.error ?? { code: "internal", message: r.statusText });
    return d as T;
  },
  /** The same for a capability that streams (`model/complete`): one parsed event at a time. Aborting `signal` ends the call at the host too. */
  capStreamAs: async function* <T>(appToken: string, capability: string, op: string, args: unknown, signal?: AbortSignal): AsyncGenerator<T> {
    if (PREVIEW) throw new Error("a pack preview makes no request");
    const r = await fetch(`${base}/api/v1/cap/${encodeURIComponent(capability)}/${encodeURIComponent(op)}`, { method: "POST", headers: { Authorization: `Bearer ${appToken}`, "Content-Type": "application/json" }, body: JSON.stringify(args ?? {}), signal });
    if (!r.ok || !r.body) {
      const d = await r.json().catch(() => null);
      throw new HostError(r.status, d?.error ?? { code: "internal", message: r.statusText });
    }
    yield* readEvents<T>(r.body);
  },
  /** Where an app's icon is drawn from: the icon pack in use when it has one for this app (state/iconPacks.ts), else the app's own from the host (a new address once the app was replaced, state/iconFresh.ts). `pack=classic` says that it is the own one that is wanted: without it the host serves Mini's, for the apps that show another app. */
  iconUrl: (id: string) => { const v = iconVersion(id); return packIcon(id) ?? `${base}/api/v1/apps/${id}/icon${v ? `${v}&` : "?"}pack=classic`; },
  /**
   * The layers of the icon `iconUrl` gives, back first, as image URLs. They come from the pack when the icon does;
   * otherwise from the app itself, which has `own` of them (the length of its manifest's `iconLayers`). Fewer than two
   * means the icon is one piece.
   */
  iconLayers: (id: string, own: number): Promise<readonly string[]> =>
    packIcon(id) ? packLayers(id) : Promise.resolve(Array.from({ length: own > 1 ? own : 0 }, (_, n) => `${base}/api/v1/apps/${id}/icon/${n}${iconVersion(id)}`)),
  /** What a .minipkg on this computer is and asks for (host `POST /packages/inspect`); nothing is installed. */
  inspectPackage: (path: string) => req<PackageInspect>("POST", "/api/v1/packages/inspect", { path }),
  publish: (b: { path?: string; base64?: string; account: string; scope: { kind: string; id?: string }; people?: string[]; vibe?: { result: unknown; confirmed: boolean; note?: string } }) => req<any>("POST", "/api/v1/packages/publish", b),
  /** Has Builder read an app against the style of the place it is for: a package in hand, or one that is shared or waits there. */
  /** The page of an app that is listed but not added, to look at before adding it. */
  listedSource: (b: { account: string; packageId: string; version: string }) => req<{ source: unknown }>("POST", "/api/v1/packages/source", b),
  vibeCheck: (b: { account: string; scope: { kind: string; id: string }; pkg?: string; listing?: { packageId: string; version: string } }) => req<{ sha256: string; result: unknown }>("POST", "/api/v1/vibe/check", b),
  devLink: (path: string) => req<any>("POST", "/api/v1/dev/link", { path }),

  // layout and views
  layout: (workspace: string) => req<Layout>("GET", `/api/v1/layout${q({ workspace })}`),
  /** `last`: sent as the page goes away. A browser lets such a request finish, up to 64 KB of it. */
  saveLayout: (workspace: string, l: Layout, last = false) => req("PUT", `/api/v1/layout${q({ workspace })}`, l, last && JSON.stringify(l).length < 60_000 ? { keepalive: true } : undefined),

  // actions, grants, rules, requests, activity
  actions: () => req<ActionInfo[]>("GET", "/api/v1/actions?context=current"),
  /** What agents may do with one app, or one connected tool (`mcp.<server>`). The host keeps it and holds every agent to it. */
  setAgentUse: (appId: string, use: "all" | "read" | "off") => {
    invalidateCoreSettingsCache();
    return req<{ apps: Record<string, string> }>("PUT", `/api/v1/agent/apps/${encodeURIComponent(appId)}`, { use });
  },
  // The invocation id is noted (only the id), so Activity can tell this window's calls from a terminal's (state/windowCalls.ts).
  invoke: (r: InvokeRequest, init?: { signal: AbortSignal }) => req<InvokeResponse>("POST", "/api/v1/actions/invoke", r, init).then((res) => { noteWindowCall(res?.invocation); return res; }),
  uiResult: (invocation: string, result: { output?: unknown; error?: MiniError }) => req("POST", "/api/v1/actions/ui-result", { invocation, ...result }),
  grants: (app?: string) => req<Grant[]>("GET", `/api/v1/grants${q({ app })}`),
  /** `ended`: how many terminals or programs of the app ended with it. */
  revokeGrant: (id: string) => req<{ ended?: number }>("DELETE", `/api/v1/grants/${id}`),
  /**
   * The person allows an access they had declined or revoked, from the app's page. Only its name goes: the host reads the limits
   * from the installed app's manifest, and refuses what the app does not ask for or the organisation keeps off.
   */
  allowGrant: (appId: string, capability: string, how: { forMs?: number; once?: true } = {}) => req<{ grant?: Grant; once?: { capability: string; until: number } }>("POST", `/api/v1/apps/${appId}/grants`, { capability, ...how }),
  /** What the app really used in the last 30 days, and the yeses for one call that wait for it (docs/CONTRACT.md § 3.22). */
  appAccess: (appId: string) => req<AppAccessReport>("GET", `/api/v1/apps/${appId}/access`),
  /** Take back a yes for one call that was not used yet. */
  forgetOnce: (appId: string, capability: string) => req<{ ended: boolean }>("DELETE", `/api/v1/apps/${appId}/access/${capability}`),
  rules: () => req<Rule[]>("GET", "/api/v1/rules"),
  createRule: (r: Omit<Rule, "id" | "createdAt" | "source">) => req<Rule>("POST", "/api/v1/rules", r),
  updateRule: (id: string, p: Partial<Rule>) => req<Rule>("PATCH", `/api/v1/rules/${id}`, p),
  deleteRule: (id: string) => req("DELETE", `/api/v1/rules/${id}`),
  /** The Trust ledger's lines (TRUST-HOST.md "The read model"). An older host without it (404): `null`, and the ledger builds lines from the rules. */
  trust: async (opts: { includeBlocks?: boolean; includeEnded?: boolean } = {}): Promise<{ lines: TrustLine[] } | null> => {
    if (trustUnsupported) return null; // an older host answered 404 once: do not ask (and log a network error) again this session
    const include = [opts.includeBlocks ? "blocks" : "", opts.includeEnded ? "ended" : ""].filter(Boolean).join(",");
    try { return await req<{ lines: TrustLine[] }>("GET", `/api/v1/trust${include ? `?include=${include}` : ""}`); }
    catch (e) { if ((e as { status?: number })?.status === 404) { trustUnsupported = true; return null; } throw e; }
  },
  /** Stain's own health check (Labs "Stain"): the last 30 days of stained cards on this device, counts only. An older host (404): `null`. */
  stainStats: async (): Promise<StainStats | null> => {
    try { return await req<StainStats>("GET", "/api/v1/trust/stain-stats"); }
    catch (e) { if ((e as { status?: number })?.status === 404) return null; throw e; }
  },
  /** What Stain's origin index keeps (Labs "Stain", Settings › Labs › Stain). The lab off, or an older host (404): `null`. */
  stainKept: async (): Promise<StainKeptList | null> => {
    try { return await req<StainKeptList>("GET", "/api/v1/trust/stain-origins"); }
    catch (e) { if ((e as { status?: number })?.status === 404) return null; throw e; }
  },
  /**
   * Forget one entry `stainKept` listed, in every run that kept it, or everything Stain kept (`"all"`). Asked with `undo: true`
   * (round one hundred and ninety-one): the host keeps what went for two minutes and answers the id `restoreStainKept` takes.
   */
  forgetStainKept: (which: { id: string } | "all") => req<{ forgotten: number; undo?: string }>("POST", "/api/v1/trust/stain-origins/forget", which === "all" ? { all: true, undo: true } : { id: which.id, undo: true }),
  /** Undo a forget by the id `forgetStainKept` answered: how many entries came back, 0 when it can no longer be undone. */
  restoreStainKept: (undo: string) => req<{ restored: number }>("POST", "/api/v1/trust/stain-origins/restore", { undo }),
  /** Every line as `mini-trust.v1` JSON from the host (spec 6.10, TRUST-HOST.md Part 6). An older host without it (404): `null`. */
  trustExport: async (): Promise<TrustExport | null> => {
    try { return await req<TrustExport>("GET", "/api/v1/trust/export"); }
    catch (e) { if ((e as { status?: number })?.status === 404) return null; throw e; }
  },
  /**
   * Renew a line in place (TRUST-HOST.md Part 6): its id, limits and use count stay; a line that ended or ended while struck
   * comes back. A line only the ledger may make needs the preview's sentence typed back (`confirm`), else `confirm_mismatch`.
   */
  renewTrust: (lineId: string, body: TrustRenewBody) => req<{ line: TrustLine }>("POST", `/api/v1/trust/${encodeURIComponent(lineId)}/renew`, body),
  /** The renewed line's end, and the sentence to type back when `needsConfirm`. It changes nothing. */
  previewRenewTrust: (lineId: string, body: Omit<TrustRenewBody, "confirm"> = {}) =>
    req<TrustRenewPreview>("POST", `/api/v1/trust/${encodeURIComponent(lineId)}/renew/preview`, body),
  /** Give yeses with no end an end in place (spec 6.11 "Keep 30 days"), keeping their limits. Lines that can't be kept are `skipped`. */
  keepTrust: (body: TrustKeepBody) => req<TrustKeepResult>("POST", "/api/v1/trust/keep", body),
  /**
   * Strike a line: a rule or grant is removed with a 30-day tombstone, a task yes ends now. Org lines are refused. A harness line
   * (TRUST-HOST.md Part 3) ends its agent: `body.when` is `after_turn` (the host's default) or `now`; it can't be restored.
   */
  revokeTrust: (lineId: string, body?: TrustRevokeBody) => req<{ line: TrustLine }>("POST", `/api/v1/trust/${encodeURIComponent(lineId)}/revoke`, body),
  /** Put a struck line back within 30 days, same id and end; `conflict` with `reason: "expired_while_struck"` if it ended meanwhile. */
  restoreTrust: (lineId: string) => req<{ line: TrustLine }>("POST", `/api/v1/trust/${encodeURIComponent(lineId)}/restore`),
  /**
   * The sentence the person must type back for a line made in the ledger, and its end (TRUST-HOST.md Part 2). It makes nothing.
   * An older host without the endpoint (404): `null`. A draft the host refuses throws, with `detail.reason`.
   */
  previewTrustLine: async (draft: TrustLineDraft): Promise<TrustLinePreview | null> => {
    try { return await req<TrustLinePreview>("POST", "/api/v1/trust/lines/preview", draft); }
    catch (e) { if ((e as { status?: number })?.status === 404) return null; throw e; }
  },
  /** Whether this host makes lines from the ledger: an empty preview is refused by a host that has the endpoint, and 404s on one that doesn't. */
  trustLinesSupported: async (): Promise<boolean> => {
    try { await req("POST", "/api/v1/trust/lines/preview", {}); return true; }
    catch (e) { return (e as { status?: number })?.status !== 404; }
  },
  /** Make a line from the ledger, with the sentence typed back (`confirm`); refused with `reason: "confirm_mismatch"` if it differs. */
  createTrustLine: (body: TrustLineCreate) => req<{ line: TrustLine }>("POST", "/api/v1/trust/lines", body),
  /**
   * Earned leash (TRUST-HOST.md Part 4): widen a line one level, as its proposal says. `to` is the level the person saw on the
   * card (refused with `proposal_changed` when it moved), `via` where they answered: only main, settings, ledger or requests.
   */
  acceptLeash: (lineId: string, body: LeashAnswerBody) => req<{ line: TrustLine }>("POST", `/api/v1/trust/${encodeURIComponent(lineId)}/leash/accept`, body),
  /** "Not now" on a proposal: the level stays, a widened line ends within 7 days, and Mini waits for 3 clean uses. */
  declineLeash: (lineId: string, body: Pick<LeashAnswerBody, "via">) => req<{ line: TrustLine }>("POST", `/api/v1/trust/${encodeURIComponent(lineId)}/leash/decline`, body),
  /** Forgive a rewind of a step the line approved: the red tick becomes a ring and counts as clean. It never widens anything. */
  forgiveLeash: (lineId: string, body: LeashForgiveBody) => req<{ line: TrustLine }>("POST", `/api/v1/trust/${encodeURIComponent(lineId)}/leash/forgive`, body),
  /** `pending`: every one that waits (the host's most, 1,000), since the oldest are the first to run out. `all`: the host's newest 200. */
  requests: (status: "pending" | "all" = "pending") => req<ApprovalRequest[]>("GET", `/api/v1/requests${q({ status, limit: status === "pending" ? 1000 : undefined })}`),
  /** `via`: the surface the person decided on when it was not the main window; the host keeps it as `detail.decidedVia`. */
  /** `seenSwaps`: how many Stain swaps the surface showed (`seenSwapsOf`); the host takes a yes on a swapped send only with it. */
  decide: (id: string, decision: Decision, limits?: unknown, note?: string, answer?: QuestionAnswer, via?: "menubar" | "island", seenSwaps?: number) =>
    req<ApprovalRequest>("POST", `/api/v1/requests/${id}/decide`, { decision, limits, note, ...(answer ? { answer } : {}), ...(via ? { via } : {}), ...(seenSwaps !== undefined ? { seenSwaps } : {}) }),
  /**
   * Labs Stain, "Send to my address instead" on Mini's own card: put the person's own signed-in address `to` in place of the
   * address `from` the host marked on a waiting stained request (the shell's alone). The send is rewritten and still asks.
   */
  stainSwap: (id: string, from: string, to: string) =>
    req<{ request: string; note?: string | null }>("POST", `/api/v1/requests/${encodeURIComponent(id)}/stain-swap`, { from, to }),
  /** "Undo swap" on Mini's own card: every swap on the waiting request is undone in one step. */
  stainUnswap: (id: string) => req<{ request: string; note?: string | null }>("POST", `/api/v1/requests/${encodeURIComponent(id)}/stain-unswap`, {}),
  mcpServers: () => req<McpServersResponse>("GET", "/api/v1/mcp/servers"),
  /** Agent IDs (Labs): the issuer, the documents to publish and the recent grants. */
  agentIds: () => req<AgentIdsStatus>("GET", "/api/v1/mcp/agent-ids"),
  setAgentIdsIssuer: (issuer: string | null) => req<AgentIdsStatus>("PUT", "/api/v1/mcp/agent-ids", { issuer }),
  /** Rotate the Agent IDs key; `leaked` stops publishing the old key at once instead of after the grace period. */
  rotateAgentIdsKey: (leaked = false) => req<AgentIdsStatus>("POST", "/api/v1/mcp/agent-ids/rotate", leaked ? { leaked: true } : {}),
  /** Make the next Agent IDs key ahead of a rotation (published now, signs after the next planned rotation). */
  prepareNextAgentIdsKey: () => req<AgentIdsStatus>("POST", "/api/v1/mcp/agent-ids/next", {}),
  mcpPut: (name: string, body: Record<string, unknown>) => req<McpServer>("PUT", `/api/v1/mcp/servers/${encodeURIComponent(name)}`, body),
  /** One tool on or off, or the person's yes to tools that changed, each named by exactly what they read (`fp`). */
  mcpTools: (name: string, body: { tool: string; on: boolean } | { agree: Record<string, string> }) => req<McpServer & { agreed?: number }>("POST", `/api/v1/mcp/servers/${encodeURIComponent(name)}/tools`, body),
  mcpDelete: (name: string) => req("DELETE", `/api/v1/mcp/servers/${encodeURIComponent(name)}`),
  /** Signing in to a server on its own page: what it asks for and the page to open. Nothing is opened, and no key comes back here. */
  mcpSignIn: (name: string, app?: { clientId: string; clientSecret?: string; for: string }) => req<McpSignIn>("POST", `/api/v1/mcp/servers/${encodeURIComponent(name)}/sign-in`, app ?? {}),
  mcpSignInStep: (name: string, id: string) => req<McpSignInStep>("GET", `/api/v1/mcp/servers/${encodeURIComponent(name)}/sign-in/${encodeURIComponent(id)}`),
  /** The address the browser ended on, when it could not reach Mini by itself. */
  mcpSignInAddress: (name: string, id: string, address: string) => req<McpSignInStep>("POST", `/api/v1/mcp/servers/${encodeURIComponent(name)}/sign-in/${encodeURIComponent(id)}`, { address }),
  mcpSignInCancel: (name: string, id: string) => req("DELETE", `/api/v1/mcp/servers/${encodeURIComponent(name)}/sign-in/${encodeURIComponent(id)}`),
  /** Forgets the sign-in and takes it back at the service. `told` false: the service could not be told. */
  mcpSignOut: (name: string) => req<McpServer & { told?: boolean }>("POST", `/api/v1/mcp/servers/${encodeURIComponent(name)}/sign-out`),
  mcpAction: (name: string, action: "start" | "stop" | "enable" | "disable") => req<McpServer>("POST", `/api/v1/mcp/servers/${encodeURIComponent(name)}/${action}`),
  policy: () => req<OrgPolicyInfo>("GET", "/api/v1/policy?context=current"),
  /** The host's copy of the policy in force in one workspace (the same `GET /api/v1/policy`, for a context other than the current one). */
  policyIn: (c: { account?: string; org?: string; workspace: string }) => req<OrgPolicyInfo>("GET", `/api/v1/policy${q({ account: c.account, org: c.org, workspace: c.workspace })}`),
  /** The live entries that are up now (CONTRACT § 3.11 "What is up now"). Parsed by `parseKept` (state/islandKept.ts). */
  liveActivities: () => req<unknown>("GET", "/api/v1/island/activities"),
  clearEnded: () => req<unknown>("DELETE", "/api/v1/island/activities/ended"),
  /** Top-bar alerts (AK18): each app's proactive activities, the person's switches and what was held back. Parsed by `overviewOf`. */
  proactive: () => req<unknown>("GET", "/api/v1/proactive"),
  refreshPolicy: () => req<OrgPolicyInfo>("POST", "/api/v1/policy/refresh"),
  activity: (f: { actor?: string; app?: string; q?: string; result?: string; kind?: string; since?: number; before?: number; beforeId?: string; limit?: number } = {}) => req<ActivityEvent[]>("GET", `/api/v1/activity${q(f as any)}`),
  /** `tz`: days on this computer's clock (`local` in the answer). `windows`: who did what in each stretch; an older host leaves both out of its answer. */
  activityStats: (weeks = 20, more: { tz?: string; windows?: string; by?: "hour" } = {}) => req<ActivityStats>("GET", `/api/v1/activity/stats${q({ weeks, ...more })}`),

  // settings, models, vault, agents
  /** An app's organisation settings for the active context (cached by the host for offline use): `{values, sources, level, stale}`. */
  orgConfig: (appId: string) => req<{ values?: Record<string, unknown>; sources?: Record<string, string>; level?: string | null; stale?: boolean }>("GET", `/api/v1/apps/${encodeURIComponent(appId)}/org-config?context=current`),
  coreSettings: (): Promise<Record<string, unknown>> => {
    const key = `${base}\0${token}`;
    // Only retain a post-settlement TTL cache once bootstrapped with a real token (keeps isolated unit tests stateless).
    if (token && coreSettingsCache && coreSettingsCache.key === key && Date.now() - coreSettingsCache.at < CORE_SETTINGS_TTL_MS) {
      return Promise.resolve(coreSettingsCache.value);
    }
    if (coreSettingsInFlight && coreSettingsInFlight.key === key) {
      return coreSettingsInFlight.promise;
    }
    const gen = coreSettingsGen;
    const promise = req<Record<string, unknown>>("GET", "/api/v1/settings").then((value) => {
      if (token && coreSettingsGen === gen) {
        coreSettingsCache = { key, value, at: Date.now() };
      }
      return value;
    }).finally(() => {
      if (coreSettingsInFlight?.promise === promise) coreSettingsInFlight = null;
    });
    coreSettingsInFlight = { key, gen, promise };
    return promise;
  },
  saveCoreSettings: (s: Record<string, unknown>): Promise<any> => {
    const key = `${base}\0${token}`;
    const nextGen = ++coreSettingsGen;
    coreSettingsInFlight = null;
    return req<any>("PUT", "/api/v1/settings", s).then((value) => {
      if (token && coreSettingsGen === nextGen && value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0) {
        coreSettingsCache = { key, value: value as Record<string, unknown>, at: Date.now() };
        lastSelfCoreSave = { at: Date.now(), keys: new Set(Object.keys(s)) };
      } else {
        invalidateCoreSettingsCache();
      }
      return value;
    }, (err) => {
      invalidateCoreSettingsCache();
      throw err;
    });
  },
  background: () => req<unknown>("GET", "/api/v1/background"),
  backgroundResume: () => req("POST", "/api/v1/background/resume"),
  /** The link clicked outside Mini that the host holds for the shell, given once (state/hostLinks.ts). */
  linksTake: () => req<{ url: string | null }>("POST", "/api/v1/links/take", {}),
  notifications: () => req<unknown>("GET", "/api/v1/notifications"),
  notificationsTest: () => req("POST", "/api/v1/notifications/test"),
  acpRegistrations: () => req<AcpRegistration[]>("GET", "/api/v1/models/acp"),
  registerAcp: (body: { name: string; command: string; args: string[]; profile?: [string, string] }) => req<AcpRegistration>("POST", "/api/v1/models/acp", body),
  /** `quiet`: a refresh nobody asked for. If it fails the host records nothing, so the agent is not marked unreachable. */
  checkAcp: (id: string, opts?: { quiet?: boolean }) => req<AcpStatus>("POST", `/api/v1/models/acp/${encodeURIComponent(id)}/check${opts?.quiet ? "?quiet=1" : ""}`),
  setAcpTurns: (id: string, allowTurns: boolean) => req<AcpRegistration>("PATCH", `/api/v1/models/acp/${encodeURIComponent(id)}`, { allowTurns }),
  signInAcp: (id: string) => req<{ sessionId: string; instruction: string | null }>("POST", `/api/v1/models/acp/${encodeURIComponent(id)}/login`),
  acpRegistry: () => req<import("../pages/settings/AcpRegistry").AcpRegistryRow[]>("GET", "/api/v1/models/acp/registry"),
  registerAcpRegistry: (id: string) => req<AcpRegistration>("POST", `/api/v1/models/acp/registry/${encodeURIComponent(id)}`),
  removeAcp: (id: string) => req("DELETE", `/api/v1/models/acp/${encodeURIComponent(id)}`),
  /** Coding agents found on this Mac and env-key providers. An older host (404): nothing detected. */
  detected: (): Promise<DetectedView> => {
    const key = `${base}\0${token}`;
    if (detectedInFlight && detectedInFlight.key === key) return detectedInFlight.promise;
    const promise = (async () => {
      try { return normalizeDetected(await req<unknown>("GET", "/api/v1/models/detected")); }
      catch (e) { if ((e as { status?: number })?.status === 404) return { locked: false, agents: [], envProviders: [] }; throw e; }
    })().finally(() => {
      if (detectedInFlight?.promise === promise) detectedInFlight = null;
    });
    detectedInFlight = { key, promise };
    return promise;
  },
  rescanDetected: async () => normalizeDetected(await req<unknown>("POST", "/api/v1/models/detected/rescan")),
  restoreDetected: async (id: string) => normalizeDetected(await req<unknown>("POST", `/api/v1/models/detected/${encodeURIComponent(id)}/restore`)),
  providers: () => req<ModelProvider[]>("GET", "/api/v1/models/providers"),
  fetchProviderCatalog: (p: Pick<ModelProvider, "kind" | "baseUrl"> & { apiKey?: string }) => req<string[]>("POST", "/api/v1/models/providers/catalog", p),
  addProvider: (p: Omit<ModelProvider, "id" | "apiKeyItem"> & { apiKey?: string }) => req<ModelProvider>("POST", "/api/v1/models/providers", p),
  deleteProvider: (id: string) => req("DELETE", `/api/v1/models/providers/${id}`),
  /** Local runtimes (Ollama, LM Studio) and model keys in the host's environment. An older host (404) or no host: nothing found. */
  discoverProviders: async (): Promise<ProviderDiscovery> => {
    try { return normalizeDiscovery(await req<unknown>("GET", "/api/v1/models/providers/discover")); }
    catch { return { runtimes: [] }; }
  },
  /** 1-click connect: register a discovered local runtime. A key in the environment is never copied: it shows up through `detected`. */
  autoConnectProvider: (b: { kind: string }) => req<ModelProvider>("POST", "/api/v1/models/providers/auto-connect", b),
  routing: () => req<Record<string, string>>("GET", "/api/v1/models/routing"),
  saveRouting: (r: Record<string, string>) => req("PUT", "/api/v1/models/routing", r),
  dpStatus: () => req<DataProtectionStatus>("GET", "/api/v1/data-protection/status"),
  dpSetup: (passphrase: string) => req<DataProtectionStatus>("POST", "/api/v1/data-protection/setup", { passphrase }),
  dpUnlock: (b: { passphrase?: string; recoveryKey?: string; retryOs?: boolean; touchId?: boolean }) => req<DataProtectionStatus>("POST", "/api/v1/data-protection/unlock", b),
  dpRecoveryKey: () => req<{ pending: boolean; recovery?: RecoveryDoc }>("GET", "/api/v1/data-protection/recovery-key"),
  dpAcknowledge: () => req<DataProtectionStatus>("POST", "/api/v1/data-protection/recovery-key/acknowledge"),
  dpRegenerate: (rotate = true) => req<{ recovery: RecoveryDoc }>("POST", "/api/v1/data-protection/recovery-key/regenerate", { rotate }),
  dpSetPassphrase: (passphrase: string) => req<DataProtectionStatus>("PUT", "/api/v1/data-protection/passphrase", { passphrase }),
  dpRemovePassphrase: () => req<DataProtectionStatus>("DELETE", "/api/v1/data-protection/passphrase"),
  dpErase: () => req<DataProtectionStatus>("POST", "/api/v1/data-protection/erase", { confirm: "erase" }),
  dpSealed: () => req<SealedInfo>("GET", "/api/v1/data-protection/sealed"),
  dpRetention: () => req<RetentionView>("GET", "/api/v1/data-protection/retention"),
  dpSaveRetention: (days: Partial<Record<RetentionClass, number>>) => req<RetentionView>("PUT", "/api/v1/data-protection/retention", days),
  dpRetentionAnswer: (choice: "keep" | "delete") => req<RetentionView>("POST", "/api/v1/data-protection/retention/answer", { choice }),
  /** Lock Mini now (DP9). `reason` is only for the activity log: the person pressed the button, or the idle timer / sleep did. */
  dpLock: (reason: "manual" | "idle" | "sleep" = "manual") => req<DataProtectionStatus>("POST", "/api/v1/data-protection/lock", { reason }),
  /** Turns the Touch ID confirmation on or off; the host asks for Touch ID (or the account password) first. */
  dpTouchId: (enabled: boolean) => req<DataProtectionStatus>("PUT", "/api/v1/data-protection/touch-id", { enabled }),
  dpAutoLock: (b: Partial<Pick<AutoLock, "idleMinutes" | "onSleep">>) => req<DataProtectionStatus>("PUT", "/api/v1/data-protection/auto-lock", b),
  /** An encrypted backup (DP8). Exactly one of `passphrase` / `recoveryKey`. `file` comes back as base64. */
  dpBackupContents: () => req<BackupContents>("GET", "/api/v1/data/backup/contents"),
  dpBackup: (b: BackupSecret & { includeVault?: boolean; includePictures?: boolean }) => req<BackupResult>("POST", "/api/v1/data/backup", b),
  dpBackupInspect: (file: string) => req<BackupInfo>("POST", "/api/v1/data/backup/inspect", { file }),
  /** When a backup was last made and which restore can be undone. */
  dpBackupStatus: () => req<BackupStatus>("GET", "/api/v1/data/backup"),
  dpAutoBackup: () => req<AutoBackupStatus>("GET", "/api/v1/data/backup/auto"),
  dpAutoBackupSet: (b: AutoBackupChange) => req<AutoBackupStatus>("PUT", "/api/v1/data/backup/auto", b),
  /** Makes one now and answers with the state after it: a failure is in `problem`. */
  dpAutoBackupRun: () => req<AutoBackupStatus>("POST", "/api/v1/data/backup/auto/run", {}),
  dpRestorePreview: (file: string, secret: BackupSecret, into: RestoreInto | "auto" = "auto") => req<RestorePreview>("POST", "/api/v1/data/restore/preview", { file, ...secret, into }),
  dpRestore: (file: string, secret: BackupSecret, choice: RestoreChoice = {}) => req<{ restored: RestoreReport }>("POST", "/api/v1/data/restore", { file, ...secret, ...choice }),
  /** Takes the last restore back; with its id, so a second press never undoes an earlier one. */
  dpRestoreUndo: (id: string) => req<{ undone: RestoreUndone }>("POST", "/api/v1/data/restore/undo", { id }),
  /** What apps that are not installed any more left on this computer, the largest first. */
  removedApps: () => req<{ apps: RemovedApp[] }>("GET", "/api/v1/data/removed-apps"),
  removedAppDelete: (id: string) => req<{ ok: boolean }>("DELETE", `/api/v1/data/removed-apps/${encodeURIComponent(id)}`),
  dpExport: () => req<Record<string, unknown>>("POST", "/api/v1/data/export", {}),
  /** `GET /api/v1/history`: host-owned browsing history, newest first (the host caps `limit` at 1000). Read by the data receipt. */
  historyList: (f: { since?: number; before?: number; limit?: number } = {}) => req<{ entries: { id: string; visitedAt?: number }[] }>("GET", `/api/v1/history${q(f as any)}`),
  /** `agentStorage` also deletes what agents saved for web sites (only with a clear of everything); the answer then counts the sites. */
  clearBrowsingHistory: (b: { since?: number; agentOnly?: boolean; agentStorage?: boolean } = {}) => req<{ cleared: number; agentStorage?: number }>("POST", "/api/v1/data/clear-browsing", b),
  /** With `problem` the vault cannot be opened, and the other fields are left out; `reason` says which problem it is. */
  vaultStatus: () => req<{ initialized: boolean; locked: boolean; itemCount: number; problem?: string; reason?: "vault_missing" | "vault_damaged" | null }>("GET", "/api/v1/vault/status"),
  /** An empty vault in place of one that is missing or damaged. A damaged file is kept. */
  vaultStartEmpty: () => req("POST", "/api/v1/vault/start-empty", {}),
  vaultUnlock: (passphrase?: string) => req("POST", "/api/v1/vault/unlock", { passphrase }),
  vaultItems: () => req<VaultItemMeta[]>("GET", "/api/v1/vault/items"),
  vaultCreate: (item: Record<string, unknown>) => req<VaultItemMeta>("POST", "/api/v1/vault/items", item),
  vaultUpdate: (id: string, patch: Record<string, unknown>) => req<VaultItemMeta>("PATCH", `/api/v1/vault/items/${id}`, patch),
  vaultDelete: (id: string) => req("DELETE", `/api/v1/vault/items/${id}`),
  vaultReveal: (id: string) => req<Record<string, unknown>>("GET", `/api/v1/vault/items/${id}?reveal=1`),
  agents: () => req<ExternalAgent[]>("GET", "/api/v1/agents"),
  revokeAgent: (id: string) => req("DELETE", `/api/v1/agents/${id}`),

  // browser engines (CONTRACT § 3.6)
  engines: async () => {
    const body = await api.enginesRaw();
    const list = normalizeEngines(body);
    if (hostListsCatalogEngines(body)) return list;
    const catalog = await req<unknown>("GET", `/api/v1/catalog${q({ context: "current" })}`).catch(() => []);
    return mergeCatalogEngines(list, catalog);
  },
  /** The raw body of `GET /api/v1/engines` (developer mode and running pages included). */
  enginesRaw: (): Promise<unknown> => {
    const key = `${base}\0${token}`;
    if (enginesRawInFlight && enginesRawInFlight.key === key) return enginesRawInFlight.promise;
    const promise = req<unknown>("GET", "/api/v1/engines").finally(() => {
      if (enginesRawInFlight?.promise === promise) enginesRawInFlight = null;
    });
    enginesRawInFlight = { key, promise };
    return promise;
  },
  /** Start or resume an engine pack's download. Progress arrives as `engine.progress` events. */
  downloadEngine: (id: string) => req<unknown>("POST", `/api/v1/engines/${encodeURIComponent(id)}/download`),
  /** Remove downloaded runtime files (the pack stays installed). */
  dropEngineDownload: (id: string) => req<unknown>("DELETE", `/api/v1/engines/${encodeURIComponent(id)}/download`),
  cancelEngineDownload,
  /** Start the engine now and say whether it runs ("Try again" in Settings). Rejects with the reason it cannot start. */
  checkEngine: (id: string) => req<{ id: string; ok: boolean; product?: string }>("POST", `/api/v1/engines/${encodeURIComponent(id)}/check`),
  /** Move the shared profile to another engine: cookies are carried across, site storage is not. */
  switchEngine: (to: string, migrate = true) => req<SwitchResult>("POST", "/api/v1/engines/switch", { engine: to, copyCookies: migrate }),
};

/**
 * Phone as a remote hand (labs `remotehand`; @mini/types/remoteHand), the last of the shell's checks: while a click from the paired
 * phone's cursor is being dispatched in this window, no host call it sets off may answer yes to the agent or change what the agent
 * may do (a grant, a rule, a trust line, a leash, an install, an MCP server, a model provider) or what a waiting send carries (a
 * Stain swap or its undo), nor delete a rule, an MCP server or an app. A request may still be answered no (`decide` with `deny`).
 * The shell's own verdict refuses such controls before any press; this holds even if one slips past it.
 */
export class HandHeldError extends Error {
  constructor() { super("That needs your hand on your computer."); this.name = "HandHeldError"; }
}
const HAND_HELD = [
  "decide", "allowGrant", "stainSwap", "stainUnswap", "acceptLeash", "createRule", "updateRule", "deleteRule", "setAgentUse", "createTrustLine", "renewTrust", "keepTrust", "restoreTrust",
  "confirmInstall", "mcpPut", "mcpAction", "mcpTools", "mcpDelete", "mcpSignIn", "mcpSignInAddress", "mcpSignOut", "autoConnectProvider", "uninstall", "uninstallReviewed",
] as const satisfies readonly (keyof typeof api)[];
for (const k of HAND_HELD) {
  const call = api[k] as (...a: unknown[]) => Promise<unknown>;
  (api as Record<string, unknown>)[k] = (...a: unknown[]) =>
    handPressing(globalThis.document) && !(k === "decide" && a[1] === "deny") ? Promise.reject(new HandHeldError()) : call(...a);
}

export type Api = typeof api;

/**
 * Labs Stain: how many times the person swapped an address on this waiting send, as the surface shows it now. A swap rewrites
 * the send, so the host takes a yes only from a surface that passes the same count (`decide`'s `seenSwaps`).
 */
export function seenSwapsOf(r: { detail?: unknown }): number | undefined {
  const n = (r.detail as { stainSwaps?: unknown } | undefined)?.stainSwaps;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined;
}

/** `api.decide` for a request a surface shows: it passes the Stain swaps that surface showed, and nothing more when there are none. */
export function decideShown(r: { id: string; detail?: unknown }, decision: Decision, limits?: unknown): Promise<ApprovalRequest> {
  const n = seenSwapsOf(r);
  return n === undefined ? api.decide(r.id, decision, limits) : api.decide(r.id, decision, limits, undefined, undefined, undefined, n);
}
