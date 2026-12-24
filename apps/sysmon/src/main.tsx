import "@mini/kit";
import { render } from "preact";
import { mini, lifecycleState } from "@mini/sdk";
import { Live, explainError } from "./live";
import { refreshMs } from "./core/format";
import { pondLab } from "./core/pond";
import { addOnFocusFrom } from "./core/addOns";
import { cachesAskFrom } from "./core/showCaches";
import { App, modeFor } from "./ui/App";
import type { Actions } from "./ui/Diagnostics";
import { watchPointParts } from "./pointParts";
import { libraryTarget } from "./accessTaken";
import { watchRequest } from "./core/watch";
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
    // The person sees Recipes with it filled in; without Recipes, Mini itself says that no app takes it.
    watch: (snap) => { void mini.intents.send(watchRequest(snap)).catch(() => mini.ui.toastError("Recipes could not be opened. Try again.")); },
    openPage: (p) => { mini.ui.openView({ app: "core", view: p.view, params: p.params }); },
  };
  const openDiagnostics = () => mini.ui.openView({ view: "diagnostics" });
  // What it can touch (accessTaken.ts): only opens System Monitor's own page in the Library, where the person decides.
  const openLibrary = () => { mini.ui.openView(libraryTarget()); };
  // Opened from the shell's Add-on performance warning: the add-ons to mark, at open and on each later hand-off.
  let addOns = addOnFocusFrom(mini.view.params);
  let cachesAsk = cachesAskFrom(mini.view.params); // and from the System use widget's "Free up"
  const renderView = () => {
    const mode = modeFor(mini.view.id, mini.view.slot);
    document.body.classList.toggle("compact-view", mode === "compact");
    render(<App mode={mode} live={live} actions={actions} appVersion={mini.app.version} openDiagnostics={openDiagnostics} pond={pondLab(mini.settings)} addOns={addOns} cachesAsk={cachesAsk} openLibrary={openLibrary} />, root);
    try { mini.ui?.setTitle?.(mode === "compact" ? "System status" : "Diagnostics", "System Monitor"); } catch { /* the title is a nicety */ }
  };
  renderView();
  watchPointParts();
  mini.on("slot", renderView);
  // System Monitor as a pond (Labs): System Monitor's own `labsPond` setting, followed live.
  mini.on("settings", renderView);
  mini.on("params", (p) => {
    const next = addOnFocusFrom(p), ask = cachesAskFrom(p);
    if (next) addOns = next;
    if (ask) cachesAsk = ask;
    if (next || ask) renderView();
  });

  // Hidden views stay quiet: nothing is asked of the host while no one is looking (CONTRACT § 5, lifecycle).
  // One derived value, not three writers: a parked pane's document still reads "visible" after the window is minimised
  // and restored, so the document signal alone must never wake it.
  const sync = () => live.setHidden(!mini.visible || lifecycleState() !== "active");
  mini.on("visibility", sync);
  mini.on("lifecycle", sync);
  document.addEventListener("visibilitychange", sync);
  sync();
  // What it can touch: the shell's word that the person took Mini's resource use back on the map, or put it back.
  mini.on("access", (change) => live.access(change));
  void live.start();
  (window as unknown as { __sysmon?: Live }).__sysmon = live;
}, (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explainError(e); root.append(p); });
