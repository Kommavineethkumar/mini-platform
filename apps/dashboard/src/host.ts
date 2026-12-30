// The real HostApi: the SDK for what it covers (invoke, activity, kv, views), plain fetch with the app token for the rest.
import { oneAsk } from "@mini/kit";
import { actionsPath, type ActionsWanted, mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import { appIconMark } from "@mini/types/appNames";
import type { Bridge } from "./bridge";
import { BLOCKS_ACTION, DAY_ACTION, HOURS_ACTION, OUTCOMES_ACTION, DashError, asDashError, hasApp, parseActions, parseActivity, parseRequests, parseWidgets, widgetsFromApps, type AppSummary, type HostApi, type OpenArgs, type PressOptions, type RequestsResult, type WidgetList } from "./client";

const code = (e: unknown) => (e as { code?: string })?.code ?? "";

export function createHost(bridge: Bridge): HostApi {
  /** GET with the app token; routes via mini.request() (RelayRpc WS) when available to avoid CORS OPTIONS preflights. */
  async function get<T = unknown>(path: string): Promise<T> {
    const token = bridge.token(), base = bridge.hostUrl() ?? mini.hostUrl;
    if (!token) throw new DashError("unauthenticated", "Dashboard has not been given access yet. Reopen it from Mini.");
    if (typeof mini.request === "function" && mini.hostUrl === base) {
      try { return await mini.request<T>("GET", path); }
      catch (e) { throw asDashError(e); }
    }
    let r: Response;
    try { r = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } }); }
    catch { throw new DashError("network_error", "Can't reach Mini right now. Is it still running?"); }
    const text = await r.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!r.ok) throw new DashError(body?.error?.code ?? (r.status === 404 ? "not_found" : r.status === 403 ? "forbidden" : "internal"), body?.error?.message ?? `The host answered ${r.status}.`);
    return body as T;
  }

  /** POST JSON with the app token; routes via mini.request() (RelayRpc WS) when available. */
  async function post<T = unknown>(path: string, payload: unknown, init?: RequestInit): Promise<T> {
    const token = bridge.token(), base = bridge.hostUrl() ?? mini.hostUrl;
    if (!token) throw new DashError("unauthenticated", "Dashboard has not been given access yet. Reopen it from Mini.");
    if (typeof mini.request === "function" && mini.hostUrl === base) {
      try { return await mini.request<T>("POST", path, payload, init); }
      catch (e) { throw asDashError(e); }
    }
    let r: Response;
    try { r = await fetch(`${base}${path}`, { ...init, method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) }); }
    catch { throw new DashError("network_error", "Can't reach Mini right now. Is it still running?"); }
    const text = await r.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!r.ok) throw new DashError(body?.error?.code ?? (r.status === 404 ? "not_found" : r.status === 403 ? "forbidden" : "internal"), body?.error?.message ?? `The host answered ${r.status}.`);
    return body as T;
  }

  const unwrap = async (action: string, input: unknown, wait: boolean, o?: PressOptions, at?: Context) => {
    try {
      if (wait) return await mini.call(action, input, o);
      const r = await (at ? mini.invoke(action, input, { context: at }) : mini.invoke(action, input));
      if (r.status === "ok") return r.output;
      if (r.status === "pending") throw new DashError("pending", "This needs your approval first. Open Requests to allow it, then refresh.", true);
      throw new DashError(r.error.code, r.error.message);
    } catch (e) { throw asDashError(e); }
  };

  /** Every action a tile, the widget builder or a pinned button names goes through here. */
  const named = (action: string, input: unknown, wait: boolean, o?: PressOptions, at?: Context) =>
    action === OUTCOMES_ACTION ? Promise.reject(new DashError("forbidden", "What came of your meetings cannot be shown in a widget.")) : action === BLOCKS_ACTION ? Promise.reject(new DashError("forbidden", "The time you set aside for tasks cannot be shown in a widget.")) : action === HOURS_ACTION ? Promise.reject(new DashError("forbidden", "Your working hours cannot be shown in a widget.")) : action === DAY_ACTION ? Promise.reject(new DashError("forbidden", "The day with its titles cannot be shown in a widget. Use Schedule's Up next widget.")) : unwrap(action, input, wait, o, at);
  /** Only the named ones: the whole list is a couple of megabytes. Tiles that ask the same at the same moment share an answer. */
  const listed = (only?: ActionsWanted) => oneAsk(mini, `listed ${JSON.stringify([mini.context ?? null, only ?? null])}`, async () => parseActions(await get(actionsPath(only))));
  /** Whether an action only these reads call is there. A card that needs a few (the day, the working hours, the time set aside) asks each by itself: one answer serves all. */
  const has = async (id: string) => (await listed({ ids: [DAY_ACTION, HOURS_ACTION, BLOCKS_ACTION, OUTCOMES_ACTION] })).some((a) => a.id === id);

  // The host keeps one list of widgets for each name (60 letters of it), so every open Dashboard has a name of its own: with one for all,
  // a second one in its own window took the first one's list, and took it away when it closed. The end of a view's id tells it apart.
  const holder = () => ["dashboard", mini.view?.instance?.slice(-50)].filter(Boolean).join("~");

  let requestsDenied = false;
  return {
    async widgets(): Promise<WidgetList> {
      try {
        const decls = parseWidgets(await get("/api/v1/widgets?context=current"));
        return { decls, source: "widgets" };
      } catch (e) {
        // An older host has no widgets endpoint (CONTRACT § 3.7): fall back to the apps' manifests, when this app may read them.
        if (code(e) === "not_found" || code(e) === "forbidden" || code(e) === "unsupported_role") {
          try { return { decls: widgetsFromApps(await get("/api/v1/apps?context=current")), source: "apps", note: "Read from the apps' manifests: this Mini has no widgets endpoint." }; }
          catch { return { decls: [], source: "none", note: "This Mini does not list apps' widgets for Dashboard yet. Your own widgets still work." }; }
        }
        throw asDashError(e);
      }
    },
    async widgetRead(app, widget, input, force) {
      try { return await post("/api/v1/widgets/read", { app, widget, ...(input && Object.keys(input).length ? { input } : {}), ...(force ? { force: true } : {}) }); }
      catch (e) { throw asDashError(e); }
    },
    // An empty list may be the last thing this page says: the host forgets a name only when it is told, so that one is sent out even as the page goes.
    async widgetWatch(list) { try { await post("/api/v1/widgets/watch", { holder: holder(), keys: list }, list.length ? undefined : { keepalive: true }); } catch { /* an older host: nothing to watch */ } },
    async actions(only) { try { return (await listed(only)).filter((a) => a.id !== DAY_ACTION && a.id !== HOURS_ACTION && a.id !== BLOCKS_ACTION && a.id !== OUTCOMES_ACTION); } catch (e) { throw asDashError(e); } },
    invokeRead: (a, i, at) => named(a, i, false, undefined, at),
    invokePerson: (a, i, o) => named(a, i, true, o),
    async readDay(input) { return await has(DAY_ACTION).catch(() => false) ? unwrap(DAY_ACTION, input, false) : null; },
    async readHours(input) { return await has(HOURS_ACTION).catch(() => false) ? unwrap(HOURS_ACTION, input, false) : null; },
    async readBlocks(input) { return await has(BLOCKS_ACTION).catch(() => false) ? unwrap(BLOCKS_ACTION, input, false) : null; },
    async readOutcomes(input) { return await has(OUTCOMES_ACTION) ? unwrap(OUTCOMES_ACTION, input, false) : null; },
    async activity(limit) { try { return parseActivity(await mini.activity.list({ limit })); } catch (e) { throw asDashError(e); } },
    async requests(): Promise<RequestsResult> {
      // An app token may not read requests today (CHANGE_REQUESTS DB3): ask once, then stop knocking.
      if (requestsDenied) return { ok: false, reason: "forbidden", message: "Dashboard may not list requests yet." };
      try { return { ok: true, requests: parseRequests(await get("/api/v1/requests?status=pending&limit=20")) }; }
      catch (e) {
        const d = asDashError(e);
        const denied = d.code === "forbidden" || d.code === "unauthenticated";
        if (denied) requestsDenied = true;
        return { ok: false, reason: denied ? "forbidden" : "error", message: d.message };
      }
    },
    async summary(): Promise<AppSummary> {
      // Apps and sessions are shell/CLI-only reads today (CHANGE_REQUESTS DB2); work out what an app may see.
      try {
        const apps = (await get<any[]>("/api/v1/apps?context=current")).filter((a) => a?.enabled !== false).map((a) => ({ id: String(a.id), name: String(a.name ?? a.id) }));
        let sessions: number | null = null;
        try { sessions = (await get<any[]>("/api/v1/sessions?context=current")).length; } catch { /* not allowed for apps */ }
        return { count: apps.length, apps, sessions, source: "apps" };
      } catch {
        const acts = await this.actions();
        const ids = [...new Set(acts.map((a) => a.appId).filter(Boolean))];
        return { count: ids.length, apps: ids.map((id) => ({ id, name: id })), sessions: null, source: "actions" };
      }
    },
    appIconUrl: (id) => `${bridge.hostUrl() ?? mini.hostUrl}/api/v1/apps/${encodeURIComponent(id)}/icon${appIconMark(id)}`,
    openView(a: OpenArgs) { mini.ui.openView({ app: a.app, view: a.view ?? "main", ...(a.slot ? { slot: a.slot as any } : {}), ...(a.params !== undefined ? { params: a.params } : {}), ...(a.context ? { context: a.context } : {}) }); },
    async askAgent(prompt, attachments, asked) {
      // The shell's chooser decides who takes `ask.agent`; "Always use this" is remembered there.
      const unconfirmed = () => new DashError("handoff_unconfirmed", "Couldn’t confirm the handoff. Check Agent and Requests before trying again.");
      const r = await mini.intents.send({ intent: "ask.agent", data: { prompt, ...(attachments?.length ? { attachments } : {}), ...(asked ? { asked: true } : {}) } })
        .catch(() => { throw unconfirmed(); });
      if (r.ok) return "intent";
      if (r.status === "cancelled") return "cancelled";
      if (r.status === "pending") return "pending";
      if (r.status === "denied") throw new DashError("request_denied", "The Agent request wasn’t approved.");
      if (r.status !== "none") throw unconfirmed();
      // The chooser explicitly found no handler. Only then is it safe to open the Agent directly.
      // Ask the host if Agent is installed; a list that cannot be read is no reason to refuse.
      let apps: unknown = null;
      try { apps = await get("/api/v1/apps?context=current"); } catch { /* unreadable: try to open it anyway */ }
      if (Array.isArray(apps) && !hasApp(apps, "dev.mini.agent")) throw new DashError("not_found", "The Agent is not installed.");
      mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt, send: true, source: "dashboard", ...(attachments?.length ? { attachments } : {}) } });
      return "view";
    },
    async sendIntent(intent, data, choose) {
      const r = await mini.intents.send({ intent, data, ...(choose ? { choose: true } : {}) });
      return { ok: r.ok, status: r.status ?? (r.ok ? "ok" : "error"), handler: r.handler, ...(r.output !== undefined ? { output: r.output } : {}), ...(r.error?.message ? { message: r.error.message } : {}) };
    },
    toast: (t) => mini.ui.toast(t),
    async policy() { try { return await get("/api/v1/policy?context=current"); } catch { return null; } },
    async orgConfig() {
      try {
        const r = await get<{ values?: Record<string, unknown>; stale?: boolean }>(`/api/v1/apps/${encodeURIComponent(mini.app.id)}/org-config?context=current`);
        return r && typeof r.values === "object" && r.values ? { values: r.values, stale: r.stale === true } : null;
      } catch { return null; }
    },
  };
}
