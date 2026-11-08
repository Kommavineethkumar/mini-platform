import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { Live, explainError } from "./live";
import { refreshMs } from "./core/format";
import { App, modeFor } from "./ui/App";
import type { Actions } from "./ui/Diagnostics";
import "./styles.css";

const root = document.getElementById("app")!;

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the sandbox may not allow it: try the old way */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.append(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

mini.ready().then(() => {
  const live = new Live({
    cap: (op, args) => mini.cap("host.metrics", op, args),
    sidebar: mini.sidebar,
    // The Settings page (a surface) may use only what that surface lists, which does not include the sidebar rows.
    settings: () => ({ sidebarStatus: mini.view.slot !== "settings-page" && mini.settings.sidebarStatus !== false, refreshMs: refreshMs(mini.settings.refresh) }),
  });
  const mode = modeFor(mini.view.id, mini.view.slot);
  const actions: Actions = {
    copy: copyText,
    openCacheFolder: async () => { await mini.call("sysmon.cache.open.v1", {}); },
    clearCaches: () => mini.call("sysmon.cache.clear.v1", {}),
  };
  const openDiagnostics = () => mini.ui.openView({ view: "diagnostics" });
  render(<App mode={mode} live={live} actions={actions} appVersion={mini.app.version} openDiagnostics={openDiagnostics} />, root);
  mini.ui.setTitle(mode === "compact" ? "System status" : "Diagnostics");

  // Hidden views stay quiet: nothing is asked of the host while no one is looking (CONTRACT § 5, lifecycle).
  mini.on("visibility", (v) => live.setHidden(!v));
  mini.on("lifecycle", ({ state }) => live.setHidden(state !== "active"));
  document.addEventListener("visibilitychange", () => live.setHidden(document.visibilityState === "hidden"));
  mini.on("settings", () => void live.publish(true));
  window.addEventListener("pagehide", () => void live.unpublish());
  // A click on one of the sidebar rows opens the full page (the shell opens this app's main view first when none is open).
  mini.sidebar.on("activate", () => { if (mode === "compact") openDiagnostics(); return true; });
  void live.start();
  (window as unknown as { __sysmon?: Live }).__sysmon = live;
}, (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explainError(e); root.append(p); });
