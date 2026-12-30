import { inShell, keepInProject, watchProjectHere, type TrailEntry } from "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { mini, workFeedbackSource, workHereSource, type MiniLink, type MiniShared } from "@mini/sdk";
import type { TaskLink } from "@mini/sdk/taskLink";
import { DEFAULT_BLUEPRINT, draftOf } from "./core/blueprints";
import { sentencePrefill } from "./core/draftCreate";
import { HANDOFF_SEEN_KEY, makerStartParam, projectParam, readyParam, startParam } from "./core/handoff";
import { FEEDBACK_DONE_KEY } from "./core/feedback";
import { BOARDS_KEY, SESSIONS_KEY } from "./core/inStep";
import { installedRows, type InstalledRow } from "./core/installedRows";
import { SKETCHES_KEY } from "./core/arrivedSketch";
import { ORIGINS_KEY } from "./core/seed";
import { ASKS_KEY } from "./core/ask";
import { canvasShelf, localKitShelf, resilientKitShelf } from "./core/kitShelf";
import { CHAT_OPEN_KEY, CHAT_WIDTH_KEY, NO_MODEL_KEY } from "./core/chatWidth";
import { type TypedBook, TYPED_KEY } from "./core/typedWords";
import { START_PREFS_KEY, type StartPrefs } from "./core/startPrefs";
import { TRAIL_BOOK_KEY } from "./core/trail";
import { TOGETHER_CREDITS_KEY, TOGETHER_KEY } from "./core/together";
import { connect } from "./core/connect";
import { carryAway, carryLook, carryWord } from "./core/carried";
import type { CarryParcel } from "./core/carry";
import { liveCardWord } from "./core/liveCard";
import { Store, type KvLike } from "./core/persist";
import type { SentTo } from "./core/types";
import type { SharePackage } from "./ui/ShareButton";
import { App, paneFrom, type Host } from "./ui/App";
import type { FanOutStart } from "./ui/FanOut";
import { FAN_OUT_INTENT, handOffOf } from "./core/fanOut";
import { hostModel } from "./core/app/model";
import type { FsState } from "./ui/Ship";
import "./styles.css";
import "./press.css";
import "./stage.css";
import "./studio.css";
import { applyVisual, visualOf } from "./core/visual";
import type { HostRequest, ScopeLike, WorkshopStore } from "./core/workshopStore";
import type { InstalledAction } from "./core/visual";
import { watchTouch } from "./core/touch";
import type { AccessWord } from "./core/accessTaken";

const root = document.getElementById("app")!;

// What it can touch (Labs): the shell says whether the lab is on; until then the composer keeps its list.
try { watchTouch(mini); } catch { /* outside Mini there is no shell to hear from */ }
// Projects (Labs): the project the person is in, for its apps first on Start (@mini/kit projectHere.ts).
try { watchProjectHere(mini); } catch { /* the same */ }

async function probe(): Promise<FsState> {
  try { await mini.fs.list("."); return "ready"; } catch (e) {
    const code = (e as { code?: string }).code;
    return code === "invalid_input" ? "no-folder" : "denied";
  }
}

/** Where this copy of Builder lives: a team project, a workspace, or the person's own. Unknown means their own. */
function teamScope(): ScopeLike | null {
  try { return mini.collab.scope() as ScopeLike; } catch { return null; }
}

async function openInitialDraft(inside: boolean, store: Store) {
  let draft = draftOf(DEFAULT_BLUEPRINT);
  // A view opened for a new app (another view of Builder is building) starts with none: a copy of the last app here would be
  // older than the one being built there.
  if (inside && (startParam(mini.view.params) || makerStartParam(mini.view.params) || readyParam(mini.view.params))) return draft;
  try { draft = await store.open(); } catch { /* the studio opens on the first blueprint */ }
  if (inside) {
    const p = mini.view.params;
    // Opened on one of the person's apps (its row in the sidebar): that app from the first frame, not the one used last.
    const project = projectParam(p);
    if (project) { try { draft = await store.project(project); } catch { /* gone since: App says so on Start */ } }
    if (p && typeof p === "object" && "source" in p && p.source === "shell") {
      const title = "appName" in p && typeof p.appName === "string" ? p.appName : "My widget";
      draft = await store.create(`${title} widget`, "live");
      draft = applyVisual({ ...draft, surfaces: ["main", "widget"] }, { ...visualOf(draft), blocks: [{ id: "widget", kind: "Metric", text: title, color: "#7770d9", padding: 20, align: "left", ...("action" in p && typeof p.action === "string" ? { action: p.action } : {}) }] });
      await store.save(draft);
    }
  }
  return draft;
}

async function fetchInstalledActions(inside: boolean): Promise<InstalledAction[]> {
  if (!inside) return [];
  try {
    const result: unknown = await mini.request("GET", "/api/v1/actions?context=current");
    const rows = Array.isArray(result) ? result : result && typeof result === "object" && "actions" in result && Array.isArray(result.actions) ? result.actions : [];
    return rows.filter(a => a && typeof a.id === "string").map(a => ({ id: a.id, title: String(a.title ?? a.id), appName: String(a.appName ?? a.appId ?? "Mini"), sideEffect:String(a.sideEffect??"local"), ...(a.input && typeof a.input === "object" ? { input: a.input } : {}), ...(typeof a.description === "string" ? { description: a.description } : {}), ...(typeof a.handler === "string" ? { handler: a.handler } : {}), ...(a.output && typeof a.output === "object" ? { output: a.output } : {}) }));
  } catch { /* The visual studio works without connected actions. */ return []; }
}

/** Mini's installed apps, id, version and name: Publish looks here to see when the person added the app. */
const installedApps = async (): Promise<InstalledRow[]> => installedRows(await mini.request("GET", "/api/v1/apps"));

/** The pane a deep link names: `open` in the view's params, or `?open=` on the page's own address. */
function openParam(inside: boolean): ReturnType<typeof paneFrom> {
  const fromView = inside ? (mini.view.params as Record<string, unknown> | null | undefined)?.open : undefined;
  return paneFrom(fromView) ?? paneFrom(new URLSearchParams(location.search).get("open"));
}

/** A `builder.fanout` hand-off, checked; anything else is not one. */
function fanOutStart(i: { intent?: unknown; data?: unknown } | null | undefined): FanOutStart | null {
  if (!i || i.intent !== FAN_OUT_INTENT) return null;
  return handOffOf(i.data);
}

async function boot() {
  // Live cards (Labs): the shell says so as soon as this document is ready, so listen from the start and keep the word.
  let liveCardsOn = false;
  const liveCardsTold = new Set<(on: boolean) => void>();
  mini.on("command", (cmd: unknown) => { const on = liveCardWord(cmd); if (on !== null) { liveCardsOn = on; for (const f of liveCardsTold) f(on); } });
  // Move or copy to another workspace: whether the person has another one, said the same way.
  let otherWorkspace = false;
  const otherTold = new Set<(on: boolean, look?: boolean, away?: string) => void>();
  mini.on("command", (cmd: unknown) => { const on = carryWord(cmd); if (on !== null) { if (carryLook(cmd)) mini.kv.invalidate?.(); otherWorkspace = on; for (const f of otherTold) f(on, carryLook(cmd), carryAway(cmd)); } });
  const inside = await connect({ ready: () => mini.ready(), framed: inShell(), timeoutMs: 1500 });
  // Framed but unanswered: running standalone would silently keep drafts in memory only, so say so instead.
  if (!inside && inShell()) throw new Error("Builder could not reach Mini. Close this view and open it again.");
  const store = new Store(inside ? (mini.kv as unknown as KvLike) : null);
  const actionsPromise = fetchInstalledActions(inside);
  const scope = inside ? teamScope() : null;
  const request: HostRequest | null = inside ? (method, path, body) => mini.request(method, path, body) : null;
  const workshopStoreMod = () => import("./core/workshopStore");
  let workshopPromise: Promise<WorkshopStore> | null = null;
  const loadWorkshop = () => (workshopPromise ??= Promise.all([
    workshopStoreMod(),
    import("./core/workshopTemplates"),
  ]).then(([{ openWorkshop }, { templateById }]) => openWorkshop({
    scope,
    kv: inside ? (mini.kv as unknown as KvLike) : null,
    request,
    fixtures: (appId) => templateById(appId)?.fixture,
  })));
  // Read beside the draft, so the first frame already has the chat at the person's own width, open or not, and Start the way it was.
  const kept = Promise.all([CHAT_WIDTH_KEY, CHAT_OPEN_KEY, NO_MODEL_KEY].map((key): Promise<unknown> => (inside ? mini.kv.get(key).catch(() => null) : Promise.resolve(null))));
  const draft = await openInitialDraft(inside, store);
  const [chatWidth, chatOpen, noModel] = await kept;
  let themeNow: "light" | "dark" = inside && mini.theme === "dark" ? "dark" : document.documentElement.classList.contains("dark") ? "dark" : "light";
  const listeners: Array<(t: "light" | "dark") => void> = [];
  if (inside) mini.on("theme", (t) => { themeNow = t === "dark" ? "dark" : "light"; listeners.forEach((f) => f(themeNow)); });
  const host: Host = {
    store,
    actionsPromise,
    fs: inside ? mini.fs : null,
    fsState: inside ? probe() : Promise.resolve<FsState>("standalone"),
    theme: () => themeNow,
    onTheme: (f) => listeners.push(f),
    // Read-only and dry: the agent only answers with a plan. It rejects when Agent is not installed, and Builder drafts by itself.
    ask: inside
      ? (prompt) => Promise.race([
          mini.call("agent.ask.v1", { prompt, mode: "read", dryRun: true, maxSteps: 1 }).then((r) => String((r as { text?: string } | null)?.text ?? "")),
          new Promise<string>((_, no) => setTimeout(() => no(new Error("The agent took too long.")), 45000)),
        ])
      : null,
    ...(inside ? {
      importBot: (botJson: string) => import("./core/botImport").then((m) => m.sendBotToAgent(botJson, { invoke: (action, input) => mini.call(action, input) })),
    } : {}),
    kits: inside ? resilientKitShelf(canvasShelf((action, input) => mini.call(action, input)), localKitShelf(mini.kv)) : null,
    ...(inside ? { kitTeam: () => import("./core/kitTeam").then((m) => m.openKitTeam(mini.collab)) } : {}),
    // Apps shown to the team while they are being made (core/teamApps.ts), and the open one as a shared item.
    ...(inside ? {
      teamApps: () => import("./core/teamApps").then((m) => m.openTeamApps(mini.collab)),
      onTeam: (f: () => void) => {
        const now = () => { try { return mini.collab.scope().key; } catch { return undefined; } };
        let key = now();
        return mini.collab.onScope((s) => { if (s.key !== key) { key = s.key; f(); } });
      },
      teamSeen: { get: () => mini.kv.get("team-seen"), set: (v: Record<string, number>) => mini.kv.set("team-seen", v) },
      // App styles (core/vibe/place.ts): the settings of the place on screen, or the person's own.
      styles: {
        where: () => { try { const s = mini.collab.scope(); return s.kind === "personal" || !s.account || !s.orgId ? null : { account: s.account, org: s.orgId, workspace: s.workspaceId.split("/").pop(), ...(s.projectId ? { project: s.projectId.split("/").pop() } : {}) }; } catch { return null; } },
        request: (method: string, path: string, body?: unknown) => mini.request(method, path, body),
        kv: mini.kv,
      },
      placeNames: () => { try { return mini.collab.scope().label; } catch { return undefined; } },
      ...((mini as { shared?: MiniShared }).shared ? { shared: mini.shared } : {}),
    } : {}),
    setTitle: (t, s) => { if (inside) { try { mini.ui?.setTitle?.(t, s); } catch { /* not hosted */ } } else document.title = s ? `${t} · ${s}` : t; },
    ...(inside && mini.ui?.besideItem ? { besideItem: mini.ui.besideItem } : {}),
    embedded: inShell(),
    loadWorkshop,
    // Builder's own Labs switches (manifest `settings`). Outside Mini there are none, so every lab is off.
    settings: () => (inside ? mini.settings : null),
    onSettings: (f) => { if (inside) mini.on("settings", (s) => f(s as Record<string, unknown>)); },
    prefill: inside ? sentencePrefill(mini.view.params) : "",
    // Lines another app sent to fan out (intent `builder.fanout`): as Builder was opened, and while it is open.
    fanOut: inside ? fanOutStart(mini.intents.initial()) : null,
    onFanOut: (f) => { if (inside) mini.on("intent", (i) => { const start = fanOutStart(i); if (start) f(start); }); },
    // Make an app from this (core/seed.ts): what another app handed over, as Builder was opened and while it is open.
    ...(inside ? {
      onHanded: (f: (i: { intent: string; data: unknown; from?: string }) => void) => { const first = mini.intents.initial(); if (first) f(first); return mini.on("intent", f); },
      origins: { get: () => mini.kv.get(ORIGINS_KEY), set: (v: unknown) => mini.kv.set(ORIGINS_KEY, v) },
    } : {}),
    // What it can touch (core/accessTaken.ts): the shell's word that the person took the workspace folder back, or put it back.
    ...(inside ? {
      onAccess: (f: (c: AccessWord) => void) => mini.on("access", f),
      probeFs: probe,
      onShown: (f: () => void) => mini.on("visibility", (shown: boolean) => { if (shown) f(); }),
      onHidden: (f: () => void) => mini.on("visibility", (shown: boolean) => { if (!shown) f(); }),
      away: { now: () => mini.visible === false, tell: (note) => { void mini.activities.trigger(note.name, {}, note.fallback).catch(() => {}); } } satisfies Host["away"],
      openView: (target: Parameters<typeof mini.ui.openView>[0]) => { mini.ui.openView(target); },
      addToTask: (link: TaskLink) => mini.intents.send(link),
      onLiveCards: (f: (on: boolean) => void) => { liveCardsTold.add(f); f(liveCardsOn); return () => { liveCardsTold.delete(f); }; },
      // Hand-offs (core/handoff.ts): view params now and later, the ids already offered, and the installed apps.
      onViewParams: (f: (params: unknown) => void | Promise<void>) => mini.onViewParams((params) => f(params)),
      handoffsSeen: { get: () => mini.kv.get(HANDOFF_SEEN_KEY), set: (ids: string[]) => mini.kv.set(HANDOFF_SEEN_KEY, ids) },
      startPrefs: { get: () => mini.kv.get(START_PREFS_KEY), set: (prefs: StartPrefs) => mini.kv.set(START_PREFS_KEY, prefs) },
      starters: mini.kv as unknown as KvLike,
      teamStarters: {
        where: () => {
          try {
            const s = mini.collab.scope();
            return s.kind === "personal" || !s.account || !s.orgId
              ? null
              : { account: s.account, org: s.orgId, label: s.label.org || s.label.workspace || s.label.project };
          } catch { return null; }
        },
        request: (method: string, path: string, body?: unknown) => mini.request(method, path, body),
        kv: mini.kv as unknown as KvLike,
      },
      typedWords: { get: () => mini.kv.get(TYPED_KEY), set: (book: TypedBook) => mini.kv.set(TYPED_KEY, book) },
      chatWidth: { kept: chatWidth, set: (width: number | null) => mini.kv.set(CHAT_WIDTH_KEY, width) },
      chatOpen: { kept: chatOpen, set: (on: boolean) => mini.kv.set(CHAT_OPEN_KEY, on) },
      noModel: { kept: noModel, set: (none: boolean) => mini.kv.set(NO_MODEL_KEY, none) },
      // Trail (Labs, core/trail.ts): the path each app made from a hand-off came by, kept on this device.
      trails: { get: () => mini.kv.get(TRAIL_BOOK_KEY), set: (book: TrailEntry[]) => mini.kv.set(TRAIL_BOOK_KEY, book) },
      // Trail (Labs): who is at a stop now, asked of Canvas and Creative over `work.here` while the trail is on screen.
      trailHere: { source: () => { const link = (mini as { link?: MiniLink }).link; return link ? workHereSource(link) : null; }, onActive: mini.onActive },
      // Feedback comes home (Labs, core/feedback.ts): notes on this app from Canvas and Creative over `work.feedback`, and the
      // ones ticked off, kept on this device.
      feedback: {
        source: () => { const link = (mini as { link?: MiniLink }).link; return link ? workFeedbackSource(link) : null; }, onActive: mini.onActive,
        done: { get: () => mini.kv.get(FEEDBACK_DONE_KEY), set: (v: unknown) => mini.kv.set(FEEDBACK_DONE_KEY, v) },
        // Keeping the board in step (Labs, core/inStep.ts): what was last put on a board, per app.
        boards: { get: () => mini.kv.get(BOARDS_KEY), set: (v: unknown) => mini.kv.set(BOARDS_KEY, v) },
        // Keeping the session in step (Labs): what a review session was last sent or told, per app.
        sessions: { get: () => mini.kv.get(SESSIONS_KEY), set: (v: unknown) => mini.kv.set(SESSIONS_KEY, v) },
        // Ask the session (Labs, core/ask.ts): the questions asked of an app's review session, per app.
        asks: { get: () => mini.kv.get(ASKS_KEY), set: (v: unknown) => mini.kv.set(ASKS_KEY, v) },
        // Make an app from a sketch (Labs, core/arrivedSketch.ts): the sketch each app was made from, per app.
        sketches: { get: () => mini.kv.get(SKETCHES_KEY), set: (v: unknown) => mini.kv.set(SKETCHES_KEY, v) },
      },
      request: (method: string, path: string) => mini.request(method, path),
      // Build together (Labs, core/together.ts): the frame link a Creative session on this device asks Builder over, and which
      // app that link last built, kept on this device.
      together: {
        link: () => (mini as { link?: MiniLink }).link ?? null,
        last: { get: () => mini.kv.get(TOGETHER_KEY), set: (v: unknown) => mini.kv.set(TOGETHER_KEY, v) },
        credits: { get: () => mini.kv.get(TOGETHER_CREDITS_KEY), set: (v: unknown) => mini.kv.set(TOGETHER_CREDITS_KEY, v) },
      },
      // The shell's install review takes it from here (ui/shell/src/state/builderHook.ts); it does not answer Builder.
      install: (name: string, base64: string, how?: { appId?: string; naming?: true; row?: string }) => { parent.postMessage({ type: "mini.builder.install", name, base64, ...(how ?? {}) }, "*"); },
      keepInProject,
      installed: installedApps,
      readApp: (action, input) => mini.call(action, input),
      webApi: { list: () => mini.webApi.list() },
      sharedSets: { list: () => mini.sharedData.list() },
      webData: { list: () => mini.webData.list(), describe: (id) => mini.webData.describe(id) },
      rows: { kv: mini.kv, call: (action: string, input: unknown) => mini.call(action, input) },
      side: { api: mini.sidebar, me: mini.view.instance, shown: () => mini.visible },
      another: (params: Record<string, unknown>) => { mini.ui.openView({ view: "main", params, newInstance: true }); },
      settle: (appId: string) => { parent.postMessage({ type: "mini.builder.settle", appId }, "*"); },
      share: (pkg: SharePackage) => { parent.postMessage({ type: "mini.builder.share", ...pkg }, "*"); },
      // The shell's own window asks where it goes (ui/shell/src/frame/CarryApp.tsx); Builder is not told which workspaces there are.
      carry: (parcel: CarryParcel) => { parent.postMessage({ type: "mini.builder.carry", ...parcel }, "*"); },
      onOtherWorkspace: (f: (on: boolean, look?: boolean, away?: string) => void) => { otherTold.add(f); f(otherWorkspace); return () => { otherTold.delete(f); }; },
      whereIs: (project: string) => { parent.postMessage({ type: "mini.builder.where", project }, "*"); },
      // What was said to somebody's ask about an app: Mini's window looks it up in the team's own room and writes to whoever asked (ui/shell/src/state/appAsksStore.ts).
      answered: (appId: string, ask: string) => { parent.postMessage({ type: "mini.builder.answered", appId, ask }, "*"); },
      // Where a version went once the person pressed there (Mini's Share window): that it went, never to whom.
      onSent: (f: (appId: string, version: string, to: SentTo) => void) => {
        const heard = (e: MessageEvent) => {
          const m: unknown = e.source === parent ? e.data : null;
          if (!m || typeof m !== "object" || !("type" in m) || m.type !== "mini.builder.sent") return;
          const { appId, version, to } = m as { appId?: unknown; version?: unknown; to?: unknown };
          if (typeof appId === "string" && typeof version === "string" && (to === "shared" || to === "file" || to === "asked")) f(appId, version, to);
        };
        addEventListener("message", heard);
        return () => removeEventListener("message", heard);
      },
      inProject: scope?.kind === "project",
    } : {}),
    model: inside ? hostModel(mini.model) : null,
  };
  render(h(App, { initial: draft, host, forceOpen: openParam(inside) }), root);
}

boot().catch((e) => { root.textContent = (e as Error).message; });
