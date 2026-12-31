// Remote's two transports behind one interface.
//
//  A. Inside Mini (dock, pane, full page, sidebar panel, window): the host's Remote Control Plane
//     (`/api/v1/remote/*`) through `mini.request`, live through the `remote.state` host event. On a host without it,
//     a snapshot is put together from the ordinary APIs (apps, actions, requests, sessions, activity).
//  B. Standalone on a phone, opened from a pairing link (`/remote/{sessionId}#pair=CODE`): the pairing channel
//     (`{apiBase}/pair`, `/state`, `/events`, `/command`) with a client token, live over Server-Sent Events.
import type { Mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import {
  REMOTE_APP_ID,
  REMOTE_BOOTSTRAP_META,
  type PairExchangeResponse,
  type PairingStatus,
  type RemoteAppDescriptor,
  type RemoteBootstrapMeta,
  type RemoteCommand,
  type RemoteCommandResult,
  type RemoteSnapshot,
  type StartPairingRequest,
} from "./protocol";
import { deviceName, disconnectedMessage, emptySnapshot, friendlyError, isObj, isUnreachable, normalizeSnapshot, pairCodeFrom, pairProblem, sessionGone, stripPairCode } from "./model";

import { createTerminalLink, type TerminalLink } from "./terminalview";

export type Via = "mini" | "relay" | "direct";
export type ConnState = "connecting" | "live" | "reconnecting" | "offline" | "unpaired";

export function displayedActionContext(snapshot: RemoteSnapshot): Readonly<Context> | null {
  if (!("contextBoundActions" in snapshot) || snapshot.contextBoundActions !== true) return null;
  const { workspace, account, org, project } = snapshot.context;
  if (typeof workspace !== "string" || !workspace) return null;
  return { workspace, account: account ?? undefined, org: org ?? undefined, project: project ?? undefined };
}

const unboundAction = (): RemoteCommandResult => ({
  ok: false,
  error: { code: "unsupported", message: "Update Mini and refresh Remote to run actions in the workspace and project shown." },
});

function commandBody(cmd: RemoteCommand, context: Readonly<Context> | null | undefined) {
  if (cmd.op !== "invoke_action") return cmd;
  return context ? { ...cmd, context } : null;
}

export interface SourceListener {
  snapshot(s: RemoteSnapshot): void;
  command?(lifecycle:string):void;
  pairing?(p: PairingStatus | null): void;
  state(c: ConnState, error?: string): void;
  /** Something the person should know that is no change of the connection. */
  note?(text: string): void;
  slot?(slot: string): void;
  settings?(s: Record<string, unknown>): void;
  visibility?(visible: boolean): void;
}

export interface PairingApi {
  status(): Promise<PairingStatus | null>;
  start(req: StartPairingRequest): Promise<PairingStatus>;
  rotate(): Promise<PairingStatus>;
  revoke(deviceId: string): Promise<PairingStatus>;
  stop(): Promise<PairingStatus>;
}

export interface RemoteSource {
  via: Via;
  start(l: SourceListener): () => void;
  send(cmd: RemoteCommand, actionContext?: Readonly<Context> | null): Promise<RemoteCommandResult>;
  refresh(): Promise<void>;
  pairing?: PairingApi;
  /** Cancel this source's most recently submitted relay command before it starts. */
  cancel?():Promise<RemoteCommandResult>;
  /** A paired phone's way to watch (and, if allowed, type into) a terminal on the computer. Not on the desktop window. */
  terminal?: TerminalLink;
}

const errMessage = (e: unknown) => (e instanceof Error ? e.message : isObj(e) && typeof e.message === "string" ? e.message : String(e));
const errCode = (e: unknown) => (isObj(e) || e instanceof Error ? String((e as { code?: unknown }).code ?? "error") : "error");
export const failure = (e: unknown): RemoteCommandResult => ({ ok: false, error: { code: errCode(e), message: errMessage(e) } });

/** The host has no such route (older host) or this app may not use it: use the fallback. */
export function isMissing(e: unknown): boolean {
  const x = e as { status?: number; code?: string } | null;
  if (!x || typeof x !== "object") return false;
  return x.status === 404 || x.status === 405 || x.status === 501 || x.status === 403 || x.code === "not_found" || x.code === "forbidden" || x.code === "unsupported" || x.code === "unsupported_role";
}

// ================================================================ A. inside Mini

export type MiniApi = Pick<Mini, "request" | "invoke" | "on" | "ui" | "activity" | "view" | "settings" | "context"> & Partial<Pick<Mini, "visible" | "onActive">> & { hostUrl?: string };

const list = (v: unknown, key: string): any[] => (Array.isArray(v) ? v : isObj(v) && Array.isArray(v[key]) ? (v[key] as any[]) : []);

/** Build a snapshot from the ordinary host APIs, for hosts without `/api/v1/remote/state`. */
export async function synthesizeSnapshot(mini: MiniApi, prev?: RemoteSnapshot | null): Promise<RemoteSnapshot> {
  const safe = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const [apps, actions, requests, sessions, activity] = await Promise.all([
    safe(mini.request<unknown>("GET", "/api/v1/apps")),
    safe(mini.request<unknown>("GET", "/api/v1/actions?context=current")),
    safe(mini.request<unknown>("GET", "/api/v1/requests?status=pending")),
    safe(mini.request<unknown>("GET", "/api/v1/sessions")),
    safe(mini.activity.list({ limit: 20 } as never)),
  ]);
  let hostUrl = "";
  try { hostUrl = mini.hostUrl ?? ""; } catch { /* not ready in tests */ }
  const actionsByApp = new Map<string, any[]>();
  for (const a of list(actions, "actions")) {
    if (!isObj(a) || typeof a.appId !== "string") continue;
    actionsByApp.set(a.appId, [...(actionsByApp.get(a.appId) ?? []), a]);
  }
  const descriptors: RemoteAppDescriptor[] = [];
  for (const raw of list(apps, "apps")) {
    if (!isObj(raw)) continue;
    const m: Record<string, any> = isObj(raw.manifest) ? raw.manifest : raw;
    const id = String(raw.id ?? m.id ?? "");
    if (!id || raw.enabled === false) continue;
    const acts = (actionsByApp.get(id) ?? (Array.isArray(m.actions) ? m.actions : [])) as any[];
    descriptors.push({
      id, name: String(m.name ?? raw.name ?? id), version: String(raw.version ?? m.version ?? ""), kind: String(raw.kind ?? "app"),
      ...(typeof m.category === "string" ? { category: m.category } : {}),
      iconUrl: `${hostUrl}/api/v1/apps/${encodeURIComponent(id)}/icon`,
      views: (Array.isArray(m.views) ? m.views : []).filter(isObj).map((v: any) => ({ id: String(v.id), title: String(v.title ?? v.id), slots: Array.isArray(v.slots) ? v.slots : [], ...(v.default ? { defaultSlot: String(v.default) } : {}) })),
      topbarActions: (Array.isArray(m.topbar?.actions) ? m.topbar.actions : []).filter(isObj).map((t: any) => ({ id: String(t.id), title: String(t.title ?? t.id), icon: String(t.icon ?? "zap"), action: String(t.action), ...(isObj(t.input) ? { input: t.input } : {}), ...(t.confirm ? { confirm: String(t.confirm) } : {}), ...(t.shortcut ? { shortcut: String(t.shortcut) } : {}) })),
      proactiveAlerts: (Array.isArray(m.topbar?.activities) ? m.topbar.activities : []).filter(isObj).map((a: any) => ({ id: String(a.id), title: String(a.title ?? a.id), kind: String(a.kind ?? "generic"), ...(a.priority ? { priority: String(a.priority) } : {}) })),
      actions: acts.filter(isObj).map((a: any) => ({ id: String(a.id), title: String(a.title ?? a.id), ...(a.description ? { description: String(a.description) } : {}), sideEffect: a.sideEffect ?? "local", handler: a.handler ?? "worker", ...(isObj(a.input) ? { input: a.input } : {}), previewed: isObj(a.preview) })),
      widgets: (Array.isArray(m.widgets) ? m.widgets : []).filter(isObj).map((w: any) => ({ id: String(w.id), title: String(w.title ?? w.id), action: String(w.action ?? ""), ...(w.description ? { description: String(w.description) } : {}), ...(typeof w.refreshSec === "number" ? { refreshSec: w.refreshSec } : {}) })),
      settingsSchema: (Array.isArray(m.settings) ? m.settings : []).filter((s: any) => isObj(s) && s.type !== "secret").map((s: any) => ({ key: String(s.key), type: String(s.type), title: String(s.title ?? s.key), ...(s.description ? { description: String(s.description) } : {}), ...(Array.isArray(s.options) ? { options: s.options.map((o: any) => (isObj(o) ? String(o.value) : String(o))) } : {}), ...(s.default !== undefined ? { default: s.default } : {}) })),
      settingsValues: prev?.apps.find((a) => a.id === id)?.settingsValues ?? {},
    });
  }
  const snap = normalizeSnapshot({
    ...(prev ?? emptySnapshot()),
    version: 1, at: Date.now(), contextBoundActions: false,
    context: { ...(prev?.context ?? {}), workspace: (() => { try { return mini.context.workspace; } catch { return ""; } })() },
    apps: descriptors,
    requests: list(requests, "requests").filter((r) => isObj(r) && (r.status === undefined || r.status === "pending")).map((r: any) => ({
      id: String(r.id), kind: String(r.kind ?? "action"), ...(r.appId ? { appId: r.appId } : {}), ...(r.action ? { action: r.action } : {}),
      summary: String(r.summary ?? r.detail?.prompt ?? "A request needs you"), risk: r.risk ?? "low", actor: isObj(r.actor) ? r.actor : { kind: "user" },
      createdAt: Number(r.createdAt ?? Date.now()), expiresAt: Number(r.expiresAt ?? Date.now() + 600_000),
      ...(r.detail?.prompt ? { prompt: String(r.detail.prompt) } : {}),
      ...(Array.isArray(r.detail?.choices) ? { choices: r.detail.choices } : {}),
      ...(r.detail?.allowText !== undefined ? { allowText: !!r.detail.allowText } : {}),
      ...(isObj(r.detail?.card) ? { card: r.detail.card } : {}),
    })),
    sessions: list(sessions, "sessions").filter(isObj).map((x: any) => ({ id: String(x.id), appId: String(x.appId ?? ""), title: String(x.title ?? x.id), kind: String(x.kind ?? "session"), status: String(x.status ?? "running"), startedAt: Number(x.startedAt ?? 0) })),
    recentActivity: (Array.isArray(activity) ? activity : []).filter(isObj).map((e: any) => ({ id: String(e.id), at: Number(e.at ?? 0), ...(e.appId ? { appId: e.appId } : {}), ...(e.action ? { action: e.action } : {}), kind: String(e.kind ?? ""), summary: String(e.summary ?? ""), result: String(e.result ?? "ok"), actorKind: String(e.actor?.kind ?? "user") })),
  });
  return snap;
}

/** Run a command without the Remote Control Plane: the parts the ordinary APIs can do. */
export async function fallbackCommand(mini: MiniApi, cmd: RemoteCommand, snap: RemoteSnapshot | null): Promise<RemoteCommandResult> {
  try {
    switch (cmd.op) {
      case "invoke_action": return unboundAction();
      case "decide_request": {
        const body: Record<string, unknown> = { decision: cmd.decision };
        if (cmd.answer) body.answer = cmd.answer;
        if (cmd.note) body.note = cmd.note;
        await mini.request("POST", `/api/v1/requests/${encodeURIComponent(cmd.requestId)}/decide`, body);
        return { ok: true, status: "ok" };
      }
      case "focus_app":
      case "open_view": {
        // A message for the desktop shell itself (Send to my phone, Say it, land it): only the control plane carries those.
        if (cmd.appId === "core") return { ok: false, error: { code: "unsupported", message: "This Mini is too old for that control. Update Mini to use it from Remote." } };
        const app = snap?.apps.find((a) => a.id === cmd.appId);
        const view = cmd.viewId ?? app?.views[0]?.id ?? "main";
        mini.ui.openView({ app: cmd.appId, view, ...(cmd.slot ? { slot: cmd.slot as never } : {}), ...(cmd.params !== undefined ? { params: cmd.params } : {}) });
        return { ok: true, status: "ok" };
      }
      case "update_app_settings": {
        const out = await mini.request("PUT", `/api/v1/apps/${encodeURIComponent(cmd.appId)}/settings`, cmd.patch);
        return { ok: true, status: "ok", output: out };
      }
      case "read_widget": {
        const w = snap?.apps.find((a) => a.id === cmd.appId)?.widgets.find((x) => x.id === cmd.widgetId);
        if (!w) return { ok: false, error: { code: "not_found", message: "That widget is not available." } };
        const r = await mini.invoke(w.action, cmd.input ?? {});
        if (r.status !== "ok") return { ok: false, widget: { status: r.status, data: null }, error: r.status === "denied" ? r.error : { code: "pending", message: "Waiting for approval." } };
        return { ok: true, widget: { status: "ok", data: r.output, updatedAt: Date.now() } };
      }
      default:
        return { ok: false, error: { code: "unsupported", message: "This Mini is too old for that control. Update Mini to use it from Remote." } };
    }
  } catch (e) {
    return failure(e);
  }
}

export interface MiniSourceOptions { debounceMs?: number; pollMs?: number }

/** Mode A: Remote inside Mini. */
export function createMiniSource(mini: MiniApi, opts: MiniSourceOptions = {}): RemoteSource {
  const debounceMs = opts.debounceMs ?? 120;
  const pollMs = opts.pollMs ?? 5000;
  let fallback = false;
  let actMissing = false;
  let pairingMissing = false;
  let last: RemoteSnapshot | null = null;
  let listener: SourceListener | null = null;
  let snapshotVersion = 0;
  let pairingVersion = 0;

  async function snapshot(): Promise<RemoteSnapshot> {
    if (!fallback) {
      try { return normalizeSnapshot(await mini.request("GET", "/api/v1/remote/state")); }
      catch (e) { if (!isMissing(e)) throw e; fallback = true; }
    }
    return synthesizeSnapshot(mini, last);
  }

  async function pairingStatus(): Promise<PairingStatus | null> {
    if (pairingMissing) return null;
    try { return await mini.request<PairingStatus>("GET", "/api/v1/remote/pairing"); }
    catch (e) { if (isMissing(e)) { pairingMissing = true; return null; } throw e; }
  }

  async function publishPairing<T extends PairingStatus | null>(request: () => Promise<T>): Promise<T> {
    const l = listener;
    const version = ++pairingVersion;
    const pairing = await request();
    if (listener === l && version === pairingVersion) l?.pairing?.(pairing);
    return pairing;
  }

  async function refresh() {
    const l = listener;
    if (!l) return;
    const version = ++snapshotVersion;
    const update = snapshot().then((s) => {
      if (listener !== l || version !== snapshotVersion) return;
      last = s;
      l.snapshot(s);
      l.state("live");
    }, (error: unknown) => {
      if (listener === l && version === snapshotVersion) l.state("offline", friendlyError(error));
    });
    await Promise.all([update, publishPairing(() => pairingStatus().catch(() => null))]);
  }

  const pairCall = (method: string, path: string, body?: unknown) =>
    publishPairing(() => mini.request<PairingStatus>(method, path, body));

  return {
    via: "mini",
    refresh,
    start(l) {
      listener = l;
      l.state("connecting");
      let visible = true;
      let debounce: ReturnType<typeof setTimeout> | undefined;
      let poll: ReturnType<typeof setInterval> | undefined;
      let offState: (() => void) | undefined;
      // Event-driven refreshes run only for the listener of this start and only while its frame is on screen.
      const schedule = () => {
        if (listener !== l || !visible) return;
        if (debounce !== undefined) clearTimeout(debounce);
        debounce = setTimeout(() => { debounce = undefined; if (listener === l) void refresh(); }, debounceMs);
      };
      const startPoll = () => { if (listener === l && fallback && visible && poll === undefined) poll = setInterval(() => { if (listener === l) void refresh(); }, pollMs); };
      const stopPoll = () => { if (poll !== undefined) { clearInterval(poll); poll = undefined; } };
      const offs: (() => void)[] = [];
      const sub = (event: string, cb: (v: any) => void) => { try { offs.push(mini.on(event as never, cb as never)); } catch { /* not ready (tests) */ } };
      const onState = (e: unknown) => {
        if (listener !== l) return;
        if (!isObj(e)) { schedule(); return; }
        if (isObj(e.snapshot)) {
          snapshotVersion++;
          last = normalizeSnapshot(e.snapshot);
          l.snapshot(last);
          l.state("live");
        } else schedule();
        if (isObj(e.pairing)) {
          pairingVersion++;
          l.pairing?.(e.pairing as unknown as PairingStatus);
        }
      };
      // A parked frame holds no `remote.state` subscription, so the shell can tell the host that nobody is watching.
      const watchState = () => {
        if (offState !== undefined) return;
        try { offState = mini.on("remote.state" as never, onState as never); } catch { /* not ready (tests) */ }
      };
      const park = () => {
        if (debounce !== undefined) { clearTimeout(debounce); debounce = undefined; }
        stopPoll();
        offState?.();
        offState = undefined;
      };
      const setVisible = (v: boolean) => {
        if (listener !== l || v === visible) return;
        visible = v;
        l.visibility?.(v);
        if (v) { watchState(); schedule(); startPoll(); } else park();
      };
      sub("requests.changed", schedule);
      sub("sessions.changed", schedule);
      sub("apps.changed", schedule);
      sub("context", schedule);
      sub("slot", (s: string) => l.slot?.(s));
      sub("settings", (s: Record<string, unknown>) => l.settings?.(s));
      // `onActive` reports the shell's visibility and the document's, and reports the current one at once. A host
      // object without it (an older SDK, a test) gives the shell's `visibility` event and maybe a `visible` flag.
      if (typeof mini.onActive === "function") {
        try { offs.push(mini.onActive(setVisible)); } catch { /* not ready (tests) */ }
      } else {
        if (mini.visible === false) setVisible(false);
        sub("visibility", (v: boolean) => setVisible(!!v));
      }
      if (visible) watchState();
      void refresh().then(startPoll);
      return () => {
        if (listener === l) listener = null;
        park();
        offs.splice(0).forEach((off) => off());
      };
    },
    async send(cmd, actionContext) {
      const body = commandBody(cmd, actionContext);
      if (!body) return unboundAction();
      if (!fallback && !actMissing) {
        try { return await mini.request<RemoteCommandResult>("POST", "/api/v1/remote/act", body); }
        catch (e) { if (cmd.op === "invoke_action" || !isMissing(e)) return failure(e); actMissing = true; }
      }
      const r = await fallbackCommand(mini, cmd, last);
      setTimeout(() => void refresh(), debounceMs);
      return r;
    },
    pairing: {
      status: () => publishPairing(pairingStatus),
      start: (req) => pairCall("POST", "/api/v1/remote/pairing/start", req),
      rotate: () => pairCall("POST", "/api/v1/remote/pairing/rotate", {}),
      revoke: (id) => pairCall("DELETE", `/api/v1/remote/pairing/devices/${encodeURIComponent(id)}`),
      stop: () => pairCall("POST", "/api/v1/remote/pairing/stop", {}),
    },
  };
}

// ================================================================ B. pairing link (phone)

interface LocationLike { pathname: string; search: string; hash: string }
interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
interface EventSourceLike {
  readyState: number;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  addEventListener(type: string, cb: (e: { data: string }) => void): void;
  close(): void;
}
type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface LinkEnv {
  fetch: FetchFn;
  EventSource?: new (url: string) => EventSourceLike;
  location: LocationLike;
  history?: { replaceState(data: unknown, unused: string, url?: string): void };
  storage?: StorageLike[];
  userAgent?: string;
  platform?: string;
  document?: Document;
}

export function defaultLinkEnv(): LinkEnv {
  const g = globalThis as any;
  const stores: StorageLike[] = [];
  try { if (g.localStorage) stores.push(g.localStorage); } catch { /* blocked */ }
  try { if (g.sessionStorage) stores.push(g.sessionStorage); } catch { /* blocked */ }
  return {
    fetch: (u, i) => g.fetch(u, i), EventSource: g.EventSource, location: g.location, history: g.history, storage: stores,
    userAgent: g.navigator?.userAgent ?? "", platform: g.navigator?.platform ?? "", document: g.document,
  };
}

const PATH_RE = /^\/remote\/([^/?#]+)/;

/** The bootstrap `<meta>` the host or relay injects into `/remote/{sessionId}`, if any. */
export function readBootstrapMeta(doc: Document | undefined): RemoteBootstrapMeta | null {
  const el = doc?.querySelector?.(`meta[name="${REMOTE_BOOTSTRAP_META}"]`);
  const content = el?.getAttribute("content");
  if (!content) return null;
  try {
    const v = JSON.parse(content);
    if (isObj(v) && typeof v.sessionId === "string" && v.sessionId && typeof v.apiBase === "string" && v.apiBase) {
      return { sessionId: v.sessionId, apiBase: v.apiBase.replace(/\/+$/, ""), via: v.via === "direct" ? "direct" : "relay" };
    }
  } catch { /* not JSON */ }
  return null;
}

/** The session id in a `/remote/{sessionId}` path, if this page is a pairing link. */
export function linkSessionId(loc: LocationLike | undefined): string | null {
  const m = loc?.pathname ? PATH_RE.exec(loc.pathname) : null;
  return m ? decodeURIComponent(m[1]) : null;
}

/** Is this page a standalone pairing link (Mode B)? Synchronous: meta tag or path. */
export function isLinkPage(env: Pick<LinkEnv, "document" | "location">): boolean {
  return !!readBootstrapMeta(env.document) || !!linkSessionId(env.location);
}

/** Find the API base for a pairing link: the meta tag, else probe the relay and then the direct host route. */
export async function resolveBootstrap(env: LinkEnv): Promise<RemoteBootstrapMeta | null> {
  const meta = readBootstrapMeta(env.document);
  if (meta) return meta;
  const id = linkSessionId(env.location);
  if (!id) return null;
  const enc = encodeURIComponent(id);
  const candidates: RemoteBootstrapMeta[] = [
    { sessionId: id, apiBase: `/portal/v1/relay/sessions/${enc}`, via: "relay" },
    { sessionId: id, apiBase: `/api/v1/remote/client/${enc}`, via: "direct" },
  ];
  for (const c of candidates) {
    try {
      const r = await env.fetch(`${c.apiBase}/state`, { method: "GET", headers: { Accept: "application/json" } });
      if (r.status !== 404) return c;
    } catch { /* try the next */ }
  }
  return candidates[0];
}

export interface SavedClient { clientToken: string; deviceId: string; /** When its access ends, by this phone's clock. Absent for one that connected before this was kept. */ until?: number }

const storeKey = (sessionId: string) => `mini.remote.client.${sessionId}`;

export function loadSavedClient(env: Pick<LinkEnv, "storage">, sessionId: string): SavedClient | null {
  for (const s of env.storage ?? []) {
    try {
      const raw = s.getItem(storeKey(sessionId));
      if (!raw) continue;
      const v = JSON.parse(raw);
      if (isObj(v) && typeof v.clientToken === "string" && v.clientToken) return { clientToken: v.clientToken, deviceId: String(v.deviceId ?? ""), ...(typeof v.until === "number" && v.until > 0 ? { until: v.until } : {}) };
    } catch { /* unreadable */ }
  }
  return null;
}

function saveClient(env: Pick<LinkEnv, "storage">, sessionId: string, c: SavedClient | null) {
  for (const s of env.storage ?? []) {
    try { if (c) s.setItem(storeKey(sessionId), JSON.stringify(c)); else s.removeItem(storeKey(sessionId)); } catch { /* blocked */ }
  }
}

/** Takes one token out of the browser's storage. Another tab of this phone may have been given a newer one since: that stays. */
function dropClient(env: Pick<LinkEnv, "storage">, sessionId: string, token: string) {
  for (const s of env.storage ?? []) if (loadSavedClient({ storage: [s] }, sessionId)?.clientToken === token) saveClient({ storage: [s] }, sessionId, null);
}

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly code = "error") { super(message); }
}

async function readBody(r: Response): Promise<unknown> {
  const t = await r.text();
  if (!t) return null;
  try { return JSON.parse(t); } catch { return t; }
}

function httpError(r: Response, body: unknown): HttpError {
  const e = isObj(body) && isObj(body.error) ? body.error : isObj(body) ? body : {};
  const msg = typeof e.message === "string" ? e.message : r.status === 401 ? "This phone is no longer connected." : `Request failed (${r.status})`;
  return new HttpError(r.status, msg, typeof e.code === "string" ? e.code : r.status === 401 ? "unauthorized" : "error");
}

const timedOut = (message: string): RemoteCommandResult => ({ ok: false, error: { code: "timeout", message } });
/** It may have been done, so "try again" alone could do it twice. */
const noAnswer = () => timedOut("Your computer did not answer in time. It may still have done it, so look there before you try again.");
const cutOff = () => timedOut("The connection broke off before your computer answered. It may have done it, so look there before you try again.");
const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === "AbortError";
/** The relay's answer for a command whose own answer never came: still being done, or given up on after it may have begun. */
const isOpenEnded = (r: unknown) => isObj(r) && (r.lifecycle === "expired" || (r.lifecycle === "accepted" && r.status === undefined && r.output === undefined));

/** Why a press on the phone came to nothing, in words for the person: never the browser's own ("Failed to fetch"). */
function notSent(e: unknown): RemoteCommandResult {
  if (isAbort(e)) return noAnswer();
  // Both come as a 504, which is no problem on the computer.
  if (e instanceof HttpError && e.code === "timeout") return /offline/i.test(e.message) ? timedOut(friendlyError("")) : noAnswer();
  if (e instanceof HttpError && e.code === "request_expired") return { ok: false, error: { code: e.code, message: "It reached your computer too late, so nothing was done. Try again." } };
  return { ok: false, error: { code: isUnreachable(e) ? "network_error" : errCode(e), message: friendlyError(e) } };
}

export interface LinkSource extends RemoteSource {
  sessionId: string;
  deviceId(): string | null;
  /** When this phone's access ends, or null when the computer did not say. */
  until?(): number | null;
  /** Exchange a pairing code for a client token, then connect. */
  pair(code: string): Promise<void>;
  /** Forget this phone's token (sign out). */
  forget(): void;
}

/** The Date of an answer is in whole seconds, and it was on its way for a moment. */
const CLOCK_SLACK_MS = 5000;
/** How long the phone only says that it reconnects. */
export const LOST_MS = 60_000;
const LOST_SAID = "Check that Mini is open and your computer is awake and online. If Mini was closed or restarted there, choose Connect a phone and scan the new code.";

export interface LinkOptions { backoffMs?: number; maxBackoffMs?: number }

/** Mode B: a phone opened from a pairing link. */
export function createLinkSource(boot: RemoteBootstrapMeta, env: LinkEnv = defaultLinkEnv(), opts: LinkOptions = {}): LinkSource {
  const base = boot.apiBase.replace(/\/+$/, "");
  const minBackoff = opts.backoffMs ?? 1000;
  const maxBackoff = opts.maxBackoffMs ?? 30_000;
  let saved = loadSavedClient(env, boot.sessionId);
  let listener: SourceListener | null = null;
  let es: EventSourceLike | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const activeCommands = new Set<string>();
  let dataVersion = 0;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let backoff = minBackoff;
  let stopped = false;
  /** Since when nothing came from the computer. */
  let lostAt: number | null = null;
  /** How far the other side's clock is from this phone's: what a command is good until is read there. */
  let ahead = 0;
  const readClock = (r: Response) => { const at = Date.parse(r.headers?.get("date") ?? ""); if (Number.isFinite(at)) ahead = Math.abs(at - Date.now()) > CLOCK_SLACK_MS ? at - Date.now() : 0; };
  /** Mini is trying again. After a while it says that a Mini that was closed or restarted does not know this phone any more. */
  const lost = (why?: string) => {
    lostAt ??= Date.now();
    if (Date.now() - lostAt < LOST_MS) listener?.state("reconnecting", why);
    else listener?.state("offline", LOST_SAID);
  };
  const visible = () => env.document?.visibilityState !== "hidden";

  const authed = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    if (!saved) throw new HttpError(401, "This phone is not connected yet.", "unauthorized");
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),35_000);
    try {
    const r = await env.fetch(`${base}${path}`, {
      method,
      signal:controller.signal,
      headers: { Accept: "application/json", Authorization: `Bearer ${saved.clientToken}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    readClock(r);
    const data = await readBody(r);
    if (!r.ok) throw httpError(r, data);
    return data;
    } finally {clearTimeout(timeout);}

  };

  const signedOut = (why?: string) => {
    saved = null;
    activeCommands.clear();
    closeStream();
    listener?.state("unpaired", why);
  };
  /** This token's access ended. When another tab of this phone was connected again in the meantime, this one goes on with that. */
  const unpaired = (why?: string) => {
    if (saved) dropClient(env, boot.sessionId, saved.clientToken);
    const other = loadSavedClient(env, boot.sessionId);
    if (!other) { signedOut(why); return; }
    activeCommands.clear();
    closeStream();
    saved = other;
    listener?.state("reconnecting");
    void resync().then((ok) => { if (ok) connect(); });
  };

  function closeStream() {
    if (poll !== undefined) { clearTimeout(poll); poll = undefined; }
    if (retry !== undefined) { clearTimeout(retry); retry = undefined; }
    if (es) { es.onopen = es.onmessage = es.onerror = null; es.close(); es = null; }
  }

  const onData = (raw: string) => {
    let v: unknown;
    try { v = JSON.parse(raw); } catch { return; }
    if (!isObj(v)) return;
    if (v.type === "revoked" || v.type === "unpaired") { unpaired(disconnectedMessage(v.reason)); return; }
    const snap = isObj(v.snapshot) ? v.snapshot : v.version === 1 && isObj(v.shell) ? v : null;
    if (snap) { publish(snap); backoff = minBackoff; }
  };

  function publish(value: unknown) {
    dataVersion++;
    lostAt = null;
    const snapshot = normalizeSnapshot(value);
    listener?.snapshot(snapshot);
    listener?.state(snapshot.hostOnline === false ? "offline" : (snapshot.snapshotAgeMs ?? 0) > 30_000 ? "reconnecting" : "live",
      snapshot.hostOnline === false ? "Your desktop is offline. Keep Mini open and reconnect it to the network." : (snapshot.snapshotAgeMs ?? 0) > 30_000 ? "Waiting for a fresh desktop snapshot." : undefined);
  }

  function pollState() {
    if (stopped || !saved || !listener || !visible() || poll !== undefined) return;
    // EventSource hides keepalive comments, so reconcile even a quiet open stream.
    poll = setTimeout(() => {
      poll = undefined;
      void resync().then((ok) => { if (ok) pollState(); });
    }, es?.readyState === 1 ? 30_000 : 3000 + Math.random() * 1000);
  }

  function restartPoll() {
    if (poll !== undefined) clearTimeout(poll);
    poll = undefined;
    pollState();
  }

  async function resync(): Promise<boolean> {
    const version = dataVersion;
    const client = saved;
    try {
      const s = await authed("GET", "/state");
      if (stopped || !saved || saved !== client) return false;
      if (version !== dataVersion) return true;
      publish(isObj(s) && isObj(s.snapshot) ? s.snapshot : s);
      return true;
    } catch (e) {
      if (stopped || !saved || saved !== client) return false;
      if (e instanceof HttpError && (e.status === 401 || e.status === 403 || e.status === 404 || e.status === 410)) { unpaired(sessionGone(e.message)); return false; }
      if (version === dataVersion) {
        if (es) streamError(es);
        lost(friendlyError(e));
      }
      return true;
    }
  }

  function connect() {
    closeStream();
    if (stopped || !saved || !listener || !visible()) return;
    const ES = env.EventSource;
    pollState();
    if (!ES) { void resync(); return; }
    const url = `${base}/events?token=${encodeURIComponent(saved.clientToken)}`;
    const src = new ES(url);
    es = src;
    src.onopen = () => { if (es !== src) return; backoff = minBackoff; restartPoll(); void resync(); };
    src.addEventListener("snapshot", (e) => { if (es === src) onData(e.data); });
    src.addEventListener("command", e=>{if(es!==src)return;try{const value:unknown=JSON.parse(e.data);if(isObj(value)&&typeof value.lifecycle==="string")listener?.command?.(value.lifecycle);}catch{/* Ignore malformed events. */}});
    src.addEventListener("revoked", (e) => {
      if (es !== src) return;
      let reason: unknown;
      try { const v: unknown = JSON.parse(e.data); reason = isObj(v) ? v.reason : undefined; } catch { /* no reason given */ }
      unpaired(disconnectedMessage(reason));
    });
    src.onmessage = (e) => { if (es === src) onData(e.data); };
    src.onerror = () => streamError(src);
  }

  function streamError(src: EventSourceLike) {
    if (es !== src) return;
    src.close();
    es = null;
    restartPoll();
    lost();
    const wait = backoff * (0.8 + Math.random() * 0.4);
    backoff = Math.min(maxBackoff, backoff * 2);
    retry = setTimeout(() => {
      retry = undefined;
      void resync().then((ok) => { if (ok) connect(); });
    }, wait);
  }

  async function begin() {
    const l = listener;
    if (!l) return;
    const code = pairCodeFrom(env.location);
    if (code) {
      try { await exchange(code); } catch (e) {
        // An old link opened once more: its code is used up, and this phone may well be connected still.
        if (saved && listener === l && (await resync())) { connect(); return; }
        if (!saved && listener === l) l.state("unpaired", pairProblem(e));
      }
      return;
    }
    if (!saved) { l.state("unpaired"); return; }
    if (!visible()) return;
    if (await resync()) connect();
  }

  function onVisibilityChange() {
    if (!visible()) {
      dataVersion++;
      closeStream();
    } else if (saved && listener && !stopped) {
      listener.state("reconnecting");
      void resync();
      connect();
    }
  }

  async function exchange(code: string) {
    const r = await env.fetch(`${base}/pair`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ code: code.trim(), deviceName: deviceName(env.userAgent ?? "", env.platform ?? "") }),
    });
    readClock(r);
    const data = await readBody(r);
    // The code is single use: drop it from the address bar whatever happened.
    try { env.history?.replaceState(null, "", stripPairCode(env.location)); } catch { /* sandboxed */ }
    if (!r.ok) throw httpError(r, data);
    const res = data as PairExchangeResponse;
    if (!isObj(res) || typeof res.clientToken !== "string") throw new Error("The answer from your computer was not understood.");
    saved = { clientToken: res.clientToken, deviceId: String(res.deviceId ?? ""), ...(typeof res.expiresAt === "number" && res.expiresAt > 0 ? { until: res.expiresAt - ahead } : {}) };
    saveClient(env, boot.sessionId, saved);
    // The code is used up by now: a phone that keeps nothing (its storage is full or blocked) should not find that out when the page is gone.
    const held = (env.storage ?? []).some((s) => loadSavedClient({ storage: [s] }, boot.sessionId)?.clientToken === res.clientToken);
    if (!held) listener?.note?.("This phone has no room to remember the connection. Keep this page open, or you will need a new code.");
    if (isObj(res.snapshot)) publish(res.snapshot);
    else listener?.state("connecting");
    connect();
  }

  return {
    via: boot.via,
    sessionId: boot.sessionId,
    deviceId: () => saved?.deviceId ?? null,
    until: () => saved?.until ?? null,
    start(l) {
      listener = l;
      stopped = false;
      l.state("connecting");
      env.document?.addEventListener("visibilitychange", onVisibilityChange);
      // A link with a new code, opened in the tab that shows this page: only what follows the # changes, so the page is not loaded again.
      const opened = () => { if (pairCodeFrom(env.location)) void begin(); };
      globalThis.addEventListener?.("hashchange", opened);
      void begin();
      return () => { globalThis.removeEventListener?.("hashchange", opened); stopped = true; dataVersion++; listener = null; env.document?.removeEventListener("visibilitychange", onVisibilityChange); closeStream(); };
    },
    async refresh() { if (saved && (await resync()) && !es) connect(); },
    async pair(code) {
      if (!code.trim()) throw new Error("Enter the code shown in Mini.");
      await exchange(code);
    },
    forget() { saveClient(env, boot.sessionId, null); signedOut(); },
    terminal: createTerminalLink({ base, token: () => saved?.clientToken ?? null, fetch: (u, i) => env.fetch(u, i) }),
    async cancel() {
      const id=[...activeCommands].at(-1);
      if(!id)return {ok:false,error:{code:"not_found",message:"No command is waiting."}};
      try {return await authed("DELETE",`/command/${encodeURIComponent(id)}`) as RemoteCommandResult;}catch(e){return notSent(e);}
    },
    async send(cmd, actionContext) {
      const client = saved;
      const subscriber = listener;
      const stale = () => saved !== client || listener !== subscriber;
      const priorLink = (): RemoteCommandResult => ({ ok: false, error: { code: "stale_link", message: "That command belonged to an earlier phone connection." } });
      const body = commandBody(cmd, actionContext);
      if (!body) return unboundAction();
      const commandId=globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      activeCommands.add(commandId);
      const post = { ...body, commandId, deadline: Date.now() + ahead + 30_000 };
      try {
        const r = (await authed("POST", "/command", post).catch((e: unknown) => {
          // Cut off on the way. The relay does a command once however often it is told of it, so it is asked what came of this one.
          if (boot.via !== "relay" || e instanceof HttpError || isAbort(e) || stale()) throw e;
          return authed("POST", "/command", post);
        })) as RemoteCommandResult | null;
        if (stale()) return priorLink();
        if (isOpenEnded(r)) return noAnswer();
        if (!es) void resync(); // no live stream: pick up the result
        return isObj(r) && typeof r.ok === "boolean" ? r : { ok: true, output: r };
      } catch (e) {
        if (stale()) return priorLink();
        if (e instanceof HttpError && e.status === 401) unpaired(sessionGone(e.message));
        else if (isAbort(e)) void resync();
        else if (!(e instanceof HttpError)) {
          // The stream may not have noticed yet that the computer is gone. When it is there after all, it may have heard this one.
          const back = lostAt === null;
          const there = await Promise.race([resync().then(() => lostAt === null), new Promise<boolean>((r) => { setTimeout(r, 3000, false); })]);
          if (stale()) return priorLink();
          if (back && there) return cutOff();
        }
        return notSent(e);
      } finally {activeCommands.delete(commandId);}
    },
  };
}

export { REMOTE_APP_ID };
