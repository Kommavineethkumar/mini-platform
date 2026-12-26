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
import { copyText } from "@mini/kit/src/copyText";
import { libraryTarget } from "./accessTaken";
import { watchRequest } from "./core/watch";
import { startAlerts } from "./alerts/feed";
import { momentAskFrom } from "./core/momentAsk";
import { partAskFrom } from "./part/model";
import { startTimeline } from "./timeline/feed";
import type { Cap } from "./timeline/store";
import "./styles.css";

const root = document.getElementById("app")!;

mini.ready().then(() => {
  const live = new Live({
    cap: (op, args) => mini.cap("host.metrics", op, args),
    settings: () => ({ refreshMs: refreshMs(mini.settings.refresh) }),
  });
  // What Mini used over hours and days (timeline/): kept on this computer, also while this page is closed.
  const cap: Cap = (capability, op, args) => mini.cap(capability, op, args);
  const feed = startTimeline(live, { cap });
  // The person's limits (alerts/): shown and changed here; the look in the background goes by them and tells.
  startAlerts(feed, cap);
  const actions: Actions = {
    copy: copyText,
    openCacheFolder: async () => { await mini.call("sysmon.cache.open.v1", {}); },
    clearCaches: (kinds) => mini.call("sysmon.cache.clear.v1", kinds ? { kinds } : {}),
    measureDisk: () => mini.cap("host.metrics", "disk", { refresh: true, wait: true }),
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
  let momentAsk = momentAskFrom(mini.view.params); // and from a notice about a limit
  if (momentAsk) feed.open(momentAsk);
  let partAsk = partAskFrom(mini.view.params); // and from a link to one part of Mini (part/)
  const renderView = () => {
    const mode = modeFor(mini.view.id, mini.view.slot);
    document.body.classList.toggle("compact-view", mode === "compact");
    render(<App mode={mode} live={live} actions={actions} appVersion={mini.app.version} openDiagnostics={openDiagnostics} pond={pondLab(mini.settings)} addOns={addOns} cachesAsk={cachesAsk} momentAsk={momentAsk} partAsk={partAsk} openLibrary={openLibrary} />, root);
    try { mini.ui?.setTitle?.(mode === "compact" ? "System status" : "Diagnostics", "System Monitor"); } catch { /* the title is a nicety */ }
  };
  renderView();
  watchPointParts();
  mini.on("slot", renderView);
  // System Monitor as a pond (Labs): System Monitor's own `labsPond` setting, followed live.
  mini.on("settings", renderView);
  mini.on("params", (p) => {
    const next = addOnFocusFrom(p), ask = cachesAskFrom(p), moment = momentAskFrom(p), part = partAskFrom(p);
    if (next) addOns = next;
    if (ask) cachesAsk = ask;
    if (moment) { momentAsk = moment; feed.open(moment); }
    if (part) partAsk = part;
    if (next || ask || moment || part) renderView();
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
