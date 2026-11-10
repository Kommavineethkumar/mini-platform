import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { wireAudience } from "./ui/Redacted";
import { createBridge } from "./bridge";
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
  const store = new Store({ host, kv: mini.kv, settings: mini.settings, workspace: () => mini.context.workspace });
  render(<App store={store} />, root);
  wireAudience();
  wireSuggestions(bridge); // AK10: the Suggested shelf
  mini.ui.setTitle("Dashboard");

  // Hidden Dashboards stay quiet: no timers, no requests (CONTRACT § 5, lifecycle).
  mini.on("visibility", (v) => { store.setHidden("visibility", !v); watchSuggestions(bridge, v); });
  watchSuggestions(bridge, !store.hidden);
  mini.on("lifecycle", ({ state }) => store.setHidden("lifecycle", state !== "active"));
  document.addEventListener("visibilitychange", () => store.setHidden("document", document.visibilityState === "hidden"));
  window.addEventListener("focus", () => store.focused());
  window.addEventListener("pagehide", () => void store.flush());
  mini.on("context", () => void store.load());
  mini.on("settings", (s) => store.setMine(s as Record<string, unknown>));
  mini.on("apps.changed", () => void store.refreshDecls());
  mini.on("activity.appended", (e) => { const a = (e as { activity?: { appId?: string } }).activity; if (a?.appId === "dev.mini.dashboard") void store.pullInbox(); });
  setInterval(() => { if (!store.hidden) store.minute.value = Date.now(); }, 30_000);

  await store.load();
  if (store.hidden) store.scheduler.pause();
  (window as unknown as { __dash?: Store }).__dash = store;
}, (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); });
