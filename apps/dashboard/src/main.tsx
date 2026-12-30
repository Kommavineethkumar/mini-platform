import { mayWriteHere, watchProjectHere } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { followAppNames } from "@mini/sdk/appNamesNow";
import { wireAudience } from "./ui/Redacted";
import { createBridge, watchPortal } from "./bridge";
import { explain, parseWidgets } from "./client";
import { createHost } from "./host";
import { Store } from "./store";
import { DashWriter } from "./dashWriter";
import { App } from "./ui/App";
import { watchSuggestions, wireSuggestions } from "./ui/Suggested";
import { watchCopyCall } from "./ui/copyCall";
import { isTeamWorkspace } from "@mini/types/workspace";
import { wirePastedTile } from "./ui/pastedTile";
import { wirePins } from "./pinState";
import { INBOX_PREFIX } from "./core/inbox";
import { PAGES_KEY, pageKey, pageOfKey } from "./core/pages";
import { watchPointParts } from "./pointParts";
import { watchStart } from "./startPublisher";
import { AVAILABLE_ACTION } from "./core/widgetsAvailable";
import { widgetsForAgent } from "./widgetsForAgent";
import "./styles.css";

// The bridge listener must exist before `mini.ready()` sends `hello`, so it also sees `init` (the token).
const bridge = createBridge();
watchProjectHere(mini); // the project the person is in (ui/ProjectTiles.tsx)
const root = document.getElementById("app")!;

mini.ready().then(async () => {
  const host = createHost(bridge);
  const store = new Store({ host, kv: mini.kv, settings: mini.settings, workspace: () => mini.context.workspace, inOrg: () => isTeamWorkspace(mini.context), mayWrite: () => mayWriteHere(mini),
    contextKey: () => {
      const { account, org, workspace, project } = mini.context;
      return JSON.stringify([account, org, workspace, project]);
    },
  });
  // Dashboard that writes itself (labs.dashwrite): the shell's hints in, the person's presses out. It never changes the layout by itself.
  const writer = new DashWriter(store, mini.kv, { workspace: () => mini.context.workspace, clearShell: () => bridge.send("dashwrite.clear", {}) });
  store.writer = writer;
  bridge.onDashWrite((v) => writer.fromShell(v));
  // Before anything is drawn or read, so it is there when the first call arrives.
  mini.handle(AVAILABLE_ACTION, (input: unknown) => widgetsForAgent(input, { host, kv: mini.kv, store, context: () => mini.context }));
  render(<App store={store} writer={writer} />, root);
  // Change it by pointing: the Needs you widget is the part its one setting shapes (pointParts.ts). Only shows and opens.
  watchPointParts();
  wireAudience();
  // What it draws, first few widgets, kept as a note so the Browser's new tab page can show them (`dashboard.widgets.read.v1`).
  watchStart(store, mini.kv, { workspace: () => mini.context.workspace });
  wireSuggestions(bridge); // AK10: the Suggested shelf
  // Copy as call (labs.copycall): the shell says whether the lab is on and calls are shown; the tiles tell their line, never run it.
  watchCopyCall({ on: (ev, fn) => mini.on(ev, fn), actions: () => host.actions(), send: (show) => bridge.send("calls.show", { show }) });
  // ...and a pasted line's confirm step may name a pinned tile here: the shell asks which, and marks it; nothing here runs it.
  wirePastedTile({ handle: (name, fn) => mini.handle(name, fn), on: (ev, fn) => mini.on(ev, fn), send: (tile, rect) => bridge.send("calls.tile", { tile, rect }), store });
  // The catalog: Library widgets come from the shell; "Add to sidebar" and "Get app" go back to it (`widget.place`).
  bridge.onStarted((ids) => store.heardGoals(ids));
  bridge.onLibrary((w) => { store.library.value = parseWidgets({ widgets: Array.isArray(w) ? w : [] }).map((d) => ({ ...d, library: true })); });
  if (window.parent !== window) store.toShell = (m) => bridge.send("widget.place", m);

  const portalWatch = watchPortal((type, fn) => mini.on(type, fn), () => void store.portalChanged());
  let minuteTimer: ReturnType<typeof setInterval> | undefined;
  // Work an event asks for while hidden is owed, not done. Showing the Dashboard again reloads if the workspace changed,
  // and otherwise pulls the inbox and asks for widgets once (past the throttle when owed), so events here only mark that.
  const setHidden = (reason: string, hidden: boolean) => {
    store.setHidden(reason, hidden);
    if (!store.hidden) writer.visible();
    portalWatch(!store.hidden);
    if (store.hidden && minuteTimer !== undefined) { clearInterval(minuteTimer); minuteTimer = undefined; }
    else if (!store.hidden && minuteTimer === undefined) minuteTimer = setInterval(() => { store.minute.value = Date.now(); }, 30_000);
  };
  setHidden("document", document.visibilityState === "hidden");

  // Hidden Dashboards stay quiet: no timers, no requests (CONTRACT § 5, lifecycle).
  mini.on("visibility", (v) => { setHidden("visibility", !v); watchSuggestions(bridge, v); });
  watchSuggestions(bridge, !store.hidden);
  mini.on("lifecycle", ({ state }) => setHidden("lifecycle", state !== "active"));
  document.addEventListener("visibilitychange", () => setHidden("document", document.visibilityState === "hidden"));
  window.addEventListener("focus", () => store.focused());
  // Its widgets are not on screen any more: the host is told, or it would go on refreshing them. One the browser kept may come back.
  window.addEventListener("pagehide", () => { void store.flush(); setHidden("page", true); });
  window.addEventListener("pageshow", () => setHidden("page", false));
  mini.on("context", () => {
    store.expireBoardScope();
    if (store.hidden) store.oweDecls(); else void store.load();
  });
  mini.collab?.onScope(() => store.roleChanged());
  mini.on("settings", (s) => store.setMine(s as Record<string, unknown>));
  // What it can touch (core/accessTaken.ts): the person took one of the Dashboard's areas back on the map, or put it back.
  mini.on("access", (c) => store.access(c));
  followAppNames(mini, () => store.appsRenamed());
  mini.on("apps.changed", () => { if (store.hidden) store.oweDecls(); else void store.refreshDecls(); });
  // A dropped event or a reconnect may have hidden an apps change: look again.
  mini.onResync?.(() => { store.docOwed = true; if (store.hidden) store.oweDecls(); else void store.refreshDecls(); });
  // Mini read a widget again (its app changed something, here or at a teammate's): the tile takes what Mini has now.
  mini.on("widget.changed", (e) => { const { app, widget } = e as { app?: unknown; widget?: unknown }; if (typeof app === "string" && typeof widget === "string") store.widgetChanged(app, widget); });
  mini.on("activity.appended", (e) => { const a = (e as { activity?: { appId?: string } }).activity; if (a?.appId === "dev.mini.dashboard" && !store.hidden) void store.pullInbox(); });

  wirePins({ view: mini.view, initial: () => mini.intents?.initial() ?? null, onIntent: (fn) => { mini.on("intent", fn); }, onParams: (fn) => { mini.on("params", fn); }, store });

  let inboxTimer: ReturnType<typeof setTimeout> | undefined;
  // Another view of this Dashboard wrote it, or the list of them. The event names the key, never a value; a hidden one reads when it is shown.
  mini.on("storage.changed", (e) => {
    const { appId, key } = e as { appId?: string; key?: string };
    if (appId !== "dev.mini.dashboard" || !key) return;
    const page = pageOfKey(key);
    // An action left something to do here: with the Dashboard in sight it is done now. Several at once are one look.
    if (key.startsWith(INBOX_PREFIX)) { clearTimeout(inboxTimer); inboxTimer = setTimeout(() => { if (!store.hidden) void store.pullInbox(); }, 80); return; }
    if (key === PAGES_KEY) void store.pages.heard();
    else if (key === pageKey(store.page.peek())) { if (store.hidden) store.docOwed = true; else void store.adopt(); }
    else if (page) void store.pages.heardPage(page);
  });

  await store.load();
  if (store.hidden) store.scheduler.pause();
  (window as unknown as { __dash?: Store }).__dash = store;
}, (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); });
