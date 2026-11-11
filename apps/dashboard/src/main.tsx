import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { wireAudience } from "./ui/Redacted";
import { createBridge, watchPortal } from "./bridge";
import { explain } from "./client";
import { createHost } from "./host";
import { Store } from "./store";
import { App } from "./ui/App";
import { watchSuggestions, wireSuggestions } from "./ui/Suggested";
import "./styles.css";

// The bridge listener must exist before `mini.ready()` sends `hello`, so it also sees `init` (the token).
const bridge = createBridge();
const root = document.getElementById("app")!;

mini.ready().then(async () => {
  const host = createHost(bridge);
  const store = new Store({ host, kv: mini.kv, settings: mini.settings, workspace: () => mini.context.workspace, inOrg: () => !!(mini.context.account || mini.context.org) });
  render(<App store={store} />, root);
  wireAudience();
  wireSuggestions(bridge); // AK10: the Suggested shelf
  mini.ui.setTitle("Dashboard");

  const portalWatch = watchPortal((type, fn) => mini.on(type, fn), () => void store.portalChanged());
  let minuteTimer: ReturnType<typeof setInterval> | undefined;
  const setHidden = (reason: string, hidden: boolean) => {
    store.setHidden(reason, hidden);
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
  window.addEventListener("pagehide", () => void store.flush());
  mini.on("context", () => void store.load());
  mini.on("settings", (s) => store.setMine(s as Record<string, unknown>));
  mini.on("apps.changed", () => void store.refreshDecls());
  mini.on("activity.appended", (e) => { const a = (e as { activity?: { appId?: string } }).activity; if (a?.appId === "dev.mini.dashboard") void store.pullInbox(); });

  await store.load();
  if (store.hidden) store.scheduler.pause();
  (window as unknown as { __dash?: Store }).__dash = store;
}, (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); });
