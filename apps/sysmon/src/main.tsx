import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { Live, explainError } from "./live";
import { refreshMs } from "./core/format";
import { pondLab } from "./core/pond";
import { addOnFocusFrom } from "./core/addOns";
import { App, modeFor } from "./ui/App";
import type { Actions } from "./ui/Diagnostics";
import { watchPointParts } from "./pointParts";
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
    settings: () => ({ refreshMs: refreshMs(mini.settings.refresh) }),
  });
  const actions: Actions = {
    copy: copyText,
    openCacheFolder: async () => { await mini.call("sysmon.cache.open.v1", {}); },
    clearCaches: () => mini.call("sysmon.cache.clear.v1", {}),
  };
  const openDiagnostics = () => mini.ui.openView({ view: "diagnostics" });
  // Opened from the shell's Add-on performance warning: the add-ons to mark, at open and on each later hand-off.
  let addOns = addOnFocusFrom(mini.view.params);
  const renderView = () => {
    const mode = modeFor(mini.view.id, mini.view.slot);
    document.body.classList.toggle("compact-view", mode === "compact");
    render(<App mode={mode} live={live} actions={actions} appVersion={mini.app.version} openDiagnostics={openDiagnostics} pond={pondLab(mini.settings)} addOns={addOns} />, root);
    try { mini.ui?.setTitle?.(mode === "compact" ? "System status" : "Diagnostics", "System Monitor"); } catch { /* the title is a nicety */ }
  };
  renderView();
  watchPointParts();
  mini.on("slot", renderView);
  // System Monitor as a pond (Labs): System Monitor's own `labsPond` setting, followed live.
  mini.on("settings", renderView);
  mini.on("params", (p) => { const next = addOnFocusFrom(p); if (next) { addOns = next; renderView(); } });

  // Hidden views stay quiet: nothing is asked of the host while no one is looking (CONTRACT § 5, lifecycle).
  mini.on("visibility", (v) => live.setHidden(!v));
  mini.on("lifecycle", ({ state }) => live.setHidden(state !== "active"));
  document.addEventListener("visibilitychange", () => live.setHidden(document.visibilityState === "hidden"));
  void live.start();
  (window as unknown as { __sysmon?: Live }).__sysmon = live;
}, (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explainError(e); root.append(p); });
