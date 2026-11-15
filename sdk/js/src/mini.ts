import type { Actor, AudienceContext, CapabilityAvailability, Context, HostStatus, InvokeResponse, MiniEvent, MiniError, OrgPolicyInfo, RedactedWidget, Slot, WidgetSurface } from "@mini/types";
import { audiencePolicyOf, redactWidgetOutput } from "@mini/types/redaction";
import { Bridge, BridgeEnv, windowEnv } from "./bridge";
import { makeActivity, makeFs, makeKv, makeModel, makeNet, makeNotify, makePortal, makeVault, CapCaller } from "./caps";
import { EventsSocket, WSCtor } from "./events";
import { MiniApiError, toMiniError } from "./errors";
import { FetchLike, HostClient, errorFrom, isHostPath, readJson } from "./http";
import { makePty } from "./pty";
import { Envelope, InitInfo, SLOTS, Theme, isRecord } from "./protocol";
import type { ActionMap } from "./worker";
import { sseEvents } from "./sse";
import { makeUi, MiniUi } from "./ui";
import { makeIsland } from "./island";
import { Bounds, makeWebview } from "./webview";
import { makeSidebar, sidebarCommandOf } from "./sidebar";
import { intentOf, makeIntents, type IntentDelivery } from "./intents";
import { makeStatus } from "./status";
import { makeActivities } from "./activities";
import { makeLink } from "./link";
import { makeWidgets } from "./widgets";
import { makeCollab } from "./collab";

export interface MiniEventMap {
  theme: Theme;
  context: Context;
  visibility: boolean;
  rect: Bounds;
  settings: Record<string, unknown>;
  command: { name: string; args?: unknown };
  /** A view handler got an intent (CONTRACT § 3.8): at open (`init.view.params`) and on later hand-offs. */
  intent: IntentDelivery;
  /** The person moved this view to another slot (CONTRACT § 5 `slot`); `mini.view.slot` already shows it. */
  slot: Slot;
  /** The shell renewed the app token (CONTRACT § 5 `token`). The SDK already uses it for every later call and WebSocket; listen only to reopen sockets of your own. */
  token: { at: number };
  /** The shell's sidebar was shown or hidden (CONTRACT § 5 `sidebar`); `mini.sidebarVisible` has the current state. */
  sidebar: { visible: boolean };
  /** Who is looking at widgets changed (CONTRACT § 5 `audience`: locked, presenting, ...); `mini.audience` has the current state. */
  audience: AudienceContext;
}
const LOCAL_EVENTS = new Set(["theme", "context", "visibility", "rect", "settings", "command", "intent", "slot", "token", "sidebar", "audience"]);

/** Second argument of a `mini.handle` function: who is calling and under which org policy (`policy` is fetched only when the function declares this parameter). */
export interface UiHandlerCtx {
  actor: Actor;
  context: Context;
  /** The agent run, when the call belongs to one. */
  task?: string;
  /** Published org policy for this context (`{}` when none). */
  readonly policy: Readonly<Record<string, Record<string, unknown>>>;
}

export interface InvokeOptions { task?: string; waitMs?: number; context?: Context }
export interface InvokeOrWaitOptions extends InvokeOptions { /** Give up waiting for a person's decision after this long (default 10 minutes). */ timeoutMs?: number; signal?: AbortSignal }

export interface ReadyOptions {
  /** How long to wait for the shell's `init` (default 4000 ms). */
  timeoutMs?: number;
  /** Development outside the shell: skip the handshake and use this init info. */
  standalone?: Partial<InitInfo> & Pick<InitInfo, "hostUrl" | "token">;
}

/** Environment seams (replaced in tests; defaults come from `window`). */
export interface MiniEnv {
  bridge: BridgeEnv;
  fetch: FetchLike;
  WebSocket?: WSCtor;
  /** Element receiving the `dark` class (default `document.documentElement`). */
  root?: { classList: { toggle(c: string, on?: boolean): unknown } } | null;
  document?: Document;
}

function defaultEnv(): MiniEnv {
  const g = globalThis as any;
  return {
    bridge: windowEnv(g.window),
    fetch: (u, i) => g.fetch(u, i),
    WebSocket: g.WebSocket,
    root: g.document?.documentElement ?? null,
    document: g.document,
  };
}

export function createMini(envOverride?: Partial<MiniEnv>) {
  let env: MiniEnv | null = envOverride && envOverride.bridge && envOverride.fetch ? (envOverride as MiniEnv) : null;
  const getEnv = (): MiniEnv => (env ??= { ...defaultEnv(), ...envOverride } as MiniEnv);

  let bridge: Bridge | null = null;
  let client: HostClient | null = null;
  let state: InitInfo | null = null;
  let readyPromise: Promise<InitInfo> | null = null;
  let events: EventsSocket | null = null;
  let settingsRevision = 0;
  const local = new Map<string, Set<(v: any) => void>>();
  const handlers = new Map<string, (input: unknown, ctx: UiHandlerCtx) => unknown | Promise<unknown>>();
  /** The init params' intent goes to the first `intent` listener only once. */
  let initialIntentSeen = false;

  const notReady = () => new MiniApiError("not_ready", "mini is not ready yet: `await mini.ready()` before using it.");
  const need = (): InitInfo => { if (!state) throw notReady(); return state; };
  const http = (): HostClient => { if (!client) throw notReady(); return client; };
  /** Is the shell's sidebar on screen? Unknown (assumed shown) until the shell says. */
  let sidebarVisible = true;
  /** Who is looking at widgets (locked, presenting, ...). Not locked, not presenting until the shell says. */
  let audience: AudienceContext = {};
  const emit = <K extends keyof MiniEventMap>(k: K, v: MiniEventMap[K]) => local.get(k)?.forEach((cb) => { try { cb(v); } catch (e) { console.error("[mini] listener failed", e); } });

  function applyTheme(t: Theme) {
    const root = getEnv().root;
    root?.classList.toggle("mini", true);
    root?.classList.toggle("dark", t === "dark");
  }

  /** Bridge listeners registered before the bridge exists (`mini.collab`); attached in `wire`. */
  const bridgeSubs: [string, (m: Envelope) => void][] = [];

  function wire(b: Bridge) {
    for (const [type, cb] of bridgeSubs) b.on(type, cb);
    b.on("theme", (m) => { if (m.theme === "light" || m.theme === "dark") { need().theme = m.theme; applyTheme(m.theme); emit("theme", m.theme); } });
    b.on("context", (m) => { if (isRecord(m.context)) { need().context = m.context as unknown as Context; emit("context", need().context); } });
    b.on("visibility", (m) => emit("visibility", !!m.visible));
    b.on("sidebar", (m) => {
      if (typeof m.visible !== "boolean" || m.visible === sidebarVisible) return;
      sidebarVisible = m.visible;
      emit("sidebar", { visible: m.visible });
    });
    b.on("audience", (m) => {
      const a = m.audience;
      if (!isRecord(a)) return;
      audience = {
        locked: a.locked === true, presenting: a.presenting === true,
        widgetsWhenLocked: a.widgetsWhenLocked === "hide" || a.widgetsWhenLocked === "show" ? a.widgetsWhenLocked : "redact",
        policy: audiencePolicyOf(a.policy),
      };
      emit("audience", audience);
    });
    b.on("rect", (m) => emit("rect", { x: Number(m.x), y: Number(m.y), w: Number(m.w), h: Number(m.h) }));
    b.on("settings", (m) => { if (isRecord(m.settings)) { settingsRevision++; need().settings = m.settings; emit("settings", m.settings); } });
    b.on("command", (m) => void onCommand(b, m));
    b.on("slot", (m) => {
      if (typeof m.slot !== "string" || !SLOTS.has(m.slot)) return;
      const slot = m.slot as Slot;
      if (need().view.slot === slot) return;
      need().view = { ...need().view, slot };
      emit("slot", slot);
    });
    // Tokens last 24 h and the shell pushes a new one about an hour before the old one expires. A view that stays open
    // keeps its host access only if the new token replaces the old one for fetch and for every later WebSocket, and the
    // live events socket (opened with the old token) moves over.
    b.on("token", (m) => {
      if (typeof m.token !== "string" || m.token.length < 8 || !client) return;
      client.setToken(m.token);
      need().token = m.token;
      events?.reconnect();
      emit("token", { at: Date.now() });
    });
  }

  /** Run context for a `handler: "ui"` action (CONTRACT § 4 "Run context in handlers"). The shell may pass `actor`,
   *  `context` and `task` beside `args`; without `actor` it is the agent when there is a `task`, otherwise the person. */
  async function handlerCtx(m: Envelope, wantPolicy: boolean): Promise<UiHandlerCtx> {
    const task = typeof m.task === "string" && m.task ? m.task : undefined;
    const actor: Actor = isRecord(m.actor) && typeof m.actor.kind === "string"
      ? (m.actor as unknown as Actor)
      : task ? { kind: "agent", runId: task, appId: "" } : { kind: "user" };
    const context = isRecord(m.context) ? (m.context as unknown as Context) : (state?.context ?? { workspace: "" });
    let policy: Record<string, Record<string, unknown>> = {};
    if (wantPolicy && client) {
      try { policy = (await client.request<OrgPolicyInfo>("GET", "/api/v1/policy?context=current")).policy ?? {}; } catch { /* no policy: nothing is restricted */ }
    }
    return { actor, context, ...(task ? { task } : {}), policy: Object.freeze(policy) as UiHandlerCtx["policy"] };
  }

  async function onCommand(b: Bridge, m: Envelope) {
    const name = String(m.name ?? "");
    emit("command", { name, args: m.args });
    if (name === "view.params") {
      const it = intentOf(isRecord(m.args) ? m.args.params : undefined);
      if (it) { initialIntentSeen = true; emit("intent", it); }
    }
    const h = handlers.get(name);
    if (!h) {
      // Not a `handler: "ui"` action of ours (`mini.on("command")` listeners are notifications; answer a command with `mini.handle`).
      // A command that expects an answer gets one: a view with no handler says `not_found` at once, so the shell tries the
      // app's next frame instead of waiting for a timeout (CONTRACT § 5).
      if (m.id) b.reply(m.id, "commandResult", { error: { code: "not_found", message: `This view does not handle "${name}".` } satisfies MiniError });
      return;
    }
    let output: unknown, error: MiniError | undefined;
    try { output = (await h(m.args, await handlerCtx(m, h.length > 1))) ?? null; } catch (e) { error = toMiniError(e); }
    if (m.id) b.reply(m.id, "commandResult", error ? { error } : { output });
    const invocation = typeof m.invocation === "string" ? m.invocation : undefined;
    if (invocation && client) {
      try { await client.request("POST", "/api/v1/actions/ui-result", { invocation, ...(error ? { error } : { output }) }); } catch (e) { console.error("[mini] could not report ui action result", e); }
    }
  }

  function ready(opts: ReadyOptions = {}): Promise<InitInfo> {
    if (readyPromise) return readyPromise;
    const e = getEnv();
    const p = (async () => {
      bridge = new Bridge(e.bridge);
      let init: InitInfo;
      if (opts.standalone) {
        const s = opts.standalone;
        init = { hostUrl: s.hostUrl.replace(/\/+$/, ""), token: s.token, app: s.app ?? { id: "dev.local", version: "0.0.0" }, view: s.view ?? { id: "main", instance: "dev", slot: "full-page" }, context: s.context ?? { workspace: "local:dev" }, theme: s.theme ?? "light", settings: s.settings ?? {} };
      } else {
        init = await bridge.handshake(opts.timeoutMs ?? 4000);
      }
      state = init;
      client = new HostClient(init.hostUrl, init.token, e.fetch);
      events = new EventsSocket(() => http().wsUrl("/api/v1/events"), e.WebSocket);
      applyTheme(init.theme);
      wire(bridge);
      return init;
    })();
    readyPromise = p;
    p.catch(() => { readyPromise = null; bridge?.dispose(); bridge = null; });
    return p;
  }

  // ---------------------------------------------------------------- host calls
  async function cap<T = any>(capability: string, op: string, args: unknown = {}): Promise<T> {
    return http().request<T>("POST", `/api/v1/cap/${capability}/${op}`, args ?? {});
  }

  async function* capStream<T = any>(capability: string, op: string, args: unknown = {}): AsyncGenerator<T> {
    const r = await http().raw("POST", `/api/v1/cap/${capability}/${op}`, args ?? {}, { headers: { Accept: "text/event-stream" } });
    if (!r.ok) throw errorFrom(r.status, r.statusText, await r.text().then((t) => { try { return JSON.parse(t); } catch { return t; } }));
    const ct = r.headers.get("content-type") ?? "";
    if (!ct.includes("text/event-stream") || !r.body) {
      // A capability that answered with plain JSON: hand it over as a single chunk.
      yield (await readJson(r)) as T;
      return;
    }
    for await (const ev of sseEvents(r.body)) {
      if (ev.data === "[DONE]") return;
      let v: any;
      try { v = JSON.parse(ev.data); } catch { v = ev.data; }
      if (ev.event === "error") throw new MiniApiError(isRecord(v) && isRecord(v.error) ? String((v.error as any).code ?? "upstream_error") as any : "upstream_error", isRecord(v) ? String((isRecord(v.error) ? (v.error as any).message : v.message) ?? "Stream failed") : String(v));
      if (isRecord(v) && v.type === undefined && ev.event !== "message") v = { type: ev.event, ...v };
      yield v as T;
    }
  }

  async function invoke(action: string, input?: unknown, opts: InvokeOptions = {}): Promise<InvokeResponse> {
    const body: Record<string, unknown> = { action, input: input ?? {} };
    if (opts.task) body.task = opts.task;
    if (opts.waitMs !== undefined) body.waitMs = opts.waitMs;
    if (opts.context) body.context = opts.context;
    // 200 ok / 202 pending / 403 denied all carry an InvokeResponse body: only other failures throw.
    const r = await http().raw("POST", "/api/v1/actions/invoke", body);
    const text = await r.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (isRecord(data) && (data.status === "ok" || data.status === "pending" || data.status === "denied")) return data as unknown as InvokeResponse;
    throw errorFrom(r.status, r.statusText, data);
  }

  async function invokeOrWait(action: string, input?: unknown, opts: InvokeOrWaitOptions = {}): Promise<InvokeResponse> {
    const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
    let res = await invoke(action, input, { task: opts.task, context: opts.context, waitMs: opts.waitMs ?? 0 });
    while (res.status === "pending") {
      if (opts.signal?.aborted) throw new MiniApiError("timeout", "Cancelled while waiting for a decision.");
      const left = deadline - Date.now();
      if (left <= 0) throw new MiniApiError("timeout", "Timed out waiting for a person to decide on this request.");
      const req = await http().request<{ status: string }>("GET", `/api/v1/requests/${encodeURIComponent(res.request)}/wait?timeoutMs=${Math.min(left, 25_000)}`);
      if (req.status === "pending") continue;
      if (req.status === "denied") return { status: "denied", error: { code: "request_denied", message: "The request was denied." }, invocation: res.invocation };
      if (req.status === "expired") return { status: "denied", error: { code: "request_expired", message: "The request expired before anyone decided." }, invocation: res.invocation };
      res = await invoke(action, input, { task: opts.task, context: opts.context, waitMs: 0 }); // allowed: run it now
    }
    return res;
  }

  /** Invoke and return just the output; throws MiniApiError when denied or failed. Waits for approvals. */
  async function call<O = unknown>(action: string, input?: unknown, opts?: InvokeOrWaitOptions): Promise<O> {
    const r = await invokeOrWait(action, input, opts);
    if (r.status === "ok") return r.output as O;
    if (r.status === "denied") throw new MiniApiError(r.error.code, r.error.message, 403, r.error.detail);
    throw new MiniApiError("timeout", "The request is still waiting for a decision.");
  }

  /** Typed view over your own action map: `const notes = mini.typed<NotesActions>(); await notes.call("notes.create.v1", { text })`. */
  function typed<M extends ActionMap>() {
    return {
      invoke: <K extends keyof M & string>(action: K, input: M[K]["input"], opts?: InvokeOptions) => invoke(action, input, opts),
      call: <K extends keyof M & string>(action: K, input: M[K]["input"], opts?: InvokeOrWaitOptions): Promise<M[K]["output"]> => call<M[K]["output"]>(action, input, opts),
      handle: <K extends keyof M & string>(action: K, fn: (input: M[K]["input"], ctx: UiHandlerCtx) => M[K]["output"] | Promise<M[K]["output"]>) => mini.handle(action, fn),
    };
  }

  // ---------------------------------------------------------------- events
  function on<K extends keyof MiniEventMap>(event: K, cb: (v: MiniEventMap[K]) => void): () => void;
  function on(event: string, cb: (e: MiniEvent) => void): () => void;
  function on(event: string, cb: (v: any) => void): () => void {
    const sc = sidebarCommandOf(event);
    if (sc) return sidebar.on(sc, cb);
    if (LOCAL_EVENTS.has(event)) {
      let set = local.get(event);
      if (!set) local.set(event, (set = new Set()));
      set.add(cb);
      if (event === "intent" && !initialIntentSeen && state) {
        const it = intentOf(state.view.params);
        if (it) { initialIntentSeen = true; queueMicrotask(() => { try { cb(it); } catch (e) { console.error("[mini] listener failed", e); } }); }
      }
      return () => { set!.delete(cb); };
    }
    if (!events) throw notReady();
    return events.subscribe(event, cb);
  }

  const callerBase: CapCaller = { cap, capStream, request: (m, p, b) => http().request(m, p, b), fetch: (p, init) => http().fetch(p, init) };
  const hostEvent = (t: string, cb: (e: MiniEvent) => void) => { if (!events) throw notReady(); return events.subscribe(t, cb); };
  const ui = () => makeUi(bridge ?? (() => { throw notReady(); })());
  const uiProxy: MiniUi = new Proxy({} as MiniUi, { get: (_t, k) => (ui() as any)[k] });
  const sidebar = makeSidebar(callerBase, (name, fn) => mini.handle(name, fn));
  const status = makeStatus(callerBase, (name, fn) => mini.handle(name, fn));
  const activities = makeActivities(callerBase, (name, fn) => mini.handle(name, fn));
  const link = makeLink(() => bridge ?? (() => { throw notReady(); })(), (name, fn) => mini.handle(name, fn));
  const intents = makeIntents(async (type, payload, timeoutMs) => {
    const b = bridge ?? (() => { throw notReady(); })();
    return (await b.request(type, payload, timeoutMs)) as Record<string, unknown>;
  }, () => state?.view.params);

  const collab = makeCollab(callerBase, {
    init: need,
    onBridge: (type, cb) => { bridgeSubs.push([type, cb]); if (state && bridge) bridge.on(type, cb); },
    post: (type, payload) => (bridge ?? (() => { throw notReady(); })()).post(type, payload),
    request: async (type, payload, timeoutMs) => (await (bridge ?? (() => { throw notReady(); })()).request(type, payload, timeoutMs)) as Record<string, unknown>,
    hostEvent,
    onVisibility: (cb) => on("visibility", cb),
  });

  const mini = {
    ready,
    /** `true` once `ready()` has resolved. */
    get isReady() { return !!state; },
    get context(): Context { return need().context; },
    get app() { return need().app; },
    get view() { return need().view; },
    get theme(): Theme { return need().theme; },
    get sidebarVisible(): boolean { return sidebarVisible; },
    /** Who is looking at widgets right now (AK9). Pass widget output through `mini.redactWidget` before drawing it. */
    get audience(): AudienceContext { return audience; },
    /** The one call every widget output goes through before it is drawn: `redactWidgetOutput` with the shell's current audience. */
    redactWidget: (data: unknown, privacy: string | undefined, surface: WidgetSurface = "dashboard"): RedactedWidget => redactWidgetOutput(data, privacy, { ...audience, surface }),
    get settings(): Record<string, unknown> { return need().settings; },
    get hostUrl() { return need().hostUrl; },
    /** Whether the host event WebSocket is currently open. */
    get eventsConnected() { return events?.connected ?? false; },

    cap, capStream, invoke, invokeOrWait, call, typed, on,

    /**
     * Call the host API with the app token: `await mini.request("GET", "/api/v1/status")`. JSON in, JSON out; a `FormData`,
     * `Blob` or bytes body is sent as it is (multipart uploads). Non-2xx answers throw `MiniApiError`. `path` starts with "/".
     */
    request: <T = unknown>(method: string, path: string, body?: unknown, init?: RequestInit) => http().request<T>(method, path, body, init),
    /** Capability support on this host runtime (independent of this app's grants). */
    capabilities: async (): Promise<Record<string, CapabilityAvailability>> => {
      const status = await http().request<HostStatus>("GET", "/api/v1/status");
      return status.capabilityAvailability ?? {};
    },
    /** Whether a capability can run on this host runtime. App permission grants are checked separately when it is called. */
    hasCapability: async (id: string): Promise<boolean> => (await mini.capabilities())[id]?.available === true,
    /** Like `fetch`, against the host, with the app token added. For answers that are not JSON (downloads, streams). `path` starts with "/". */
    hostFetch: (path: string, init?: RequestInit): Promise<Response> => http().fetch(path, init),
    /**
     * A `ws://` URL for a host WebSocket (`/api/v1/ws/pty/{id}`, `/api/v1/service/{app}/{id}/…`), carrying the current app
     * token. Call it again when you reconnect: after a `token` renewal it holds the new token.
     */
    wsUrl: (path: string, query?: Record<string, string | number | undefined>): string => {
      if (!isHostPath(path)) throw new MiniApiError("invalid_input", `"${String(path).slice(0, 60)}" is not a host path: use a path that starts with "/".`);
      return http().wsUrl(path, query);
    },

    /** Answer a `handler: "ui"` action. Returns an unsubscribe function. */
    handle<I = any, O = any>(actionId: string, fn: (input: I, ctx: UiHandlerCtx) => O | Promise<O>): () => void {
      handlers.set(actionId, fn as any);
      return () => { if (handlers.get(actionId) === fn) handlers.delete(actionId); };
    },

    /** Save app settings (validated by the host against manifest `settings`). */
    async updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
      const path = `/api/v1/apps/${encodeURIComponent(need().app.id)}/settings`;
      let revision = settingsRevision;
      let result = await http().request<Record<string, unknown> | null>("PUT", path, patch);
      let reconciled = false;
      // Events and HTTP responses have no shared ordering. Read again after a collision.
      while (revision !== settingsRevision) {
        revision = settingsRevision;
        reconciled = true;
        // ponytail: a failed refresh cannot undo an acknowledged PUT; the snapshot may be stale.
        try { result = await http().request<Record<string, unknown>>("GET", path); }
        catch { break; }
      }
      need().settings = isRecord(result) ? result : { ...need().settings, ...patch };
      if (reconciled) emit("settings", need().settings);
      return need().settings;
    },

    /** The effective org policy for the current context (`GET /api/v1/policy`). */
    policy: () => http().request<OrgPolicyInfo>("GET", "/api/v1/policy?context=current"),
    /** Invocable actions visible to this app (`GET /api/v1/actions`). */
    actions: { list: () => http().request<any[]>("GET", "/api/v1/actions?context=current") },

    kv: makeKv({ ...callerBase }),
    fs: makeFs({ ...callerBase }),
    net: makeNet({ ...callerBase }),
    model: makeModel({ ...callerBase }),
    vault: makeVault({ ...callerBase }),
    portal: makePortal({ ...callerBase }),
    activity: makeActivity({ ...callerBase }),
    pty: makePty({ ...callerBase, wsUrl: (p) => http().wsUrl(p), openSocket: (u) => { const W = getEnv().WebSocket; if (!W) throw new MiniApiError("unsupported_role", "WebSocket is not available in this environment."); return new W(u); } }),
    webview: makeWebview({ ...callerBase, hostEvent, rect: () => uiProxy.rect(), onRect: (cb) => on("rect", cb), getDocument: () => getEnv().document, viewInstance: () => state?.view.instance }),
    /** `notify` without writing the call by hand: `mini.notify.toast({ text, undo })`, `island`, `badge`. Status items and activities have `mini.status` and `mini.activities`. */
    notify: makeNotify({ ...callerBase }),
    ui: uiProxy,
    /** Take over the top bar or the voice stage: `mini.island.setMode("bar")`. CONTRACT § 5, "Island takeover". */
    island: makeIsland(),
    sidebar,
    /** Hand content to other apps: `mini.intents.send({intent: "share.url", data: {url}})`. CONTRACT § 3.8. */
    intents,
    /** One small item in the top band: `mini.status.set({icon: "download", text: "2"})`. CONTRACT § 5. */
    status,
    /** Live-Activity-style entries in the top band: `mini.activities.start({id, kind, title})`. CONTRACT § 3.11. */
    activities,
    /** Provide or consume a versioned interface of another app, through the shell: `mini.link.consume("voice.session", {range: "^1.0.0"})`. docs/INTEGRATION.md. */
    link,
    /** Collaborative rooms with personal/team isolation and role-based access: `await mini.collab.room("board")`. docs/design/collaborative-sdk-and-accessibility.md. */
    collab,
    /** Installed apps' widgets and their data. CONTRACT § 3.7. */
    widgets: makeWidgets(callerBase, (action, input) => call(action, input), async (type, payload, timeoutMs) => {
      const b = bridge ?? (() => { throw notReady(); })();
      return (await b.request(type, payload, timeoutMs)) as Record<string, unknown>;
    }),
  };
  return mini;
}

export type Mini = ReturnType<typeof createMini>;
