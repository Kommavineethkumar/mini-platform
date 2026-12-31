// A main or runtime window: the frame, what sits over it, and the wiring only such a window needs. The entry (main.tsx,
// App.tsx) loads this module on demand (windowModule.ts), so the palette, menu bar popover and notch island windows, which
// draw none of it, do not download or evaluate the frame.
import * as MINI from "@mini/types/appIds";
import { useEffect } from "preact/hooks";
import { Frame, Gate, hasOnboardingPage } from "./Frame";
import { lazyComponent } from "./lazy";
import { installUiInvoke } from "./uiInvoke";
import { IntentChooser, installIntents } from "./IntentChooser";
import { TakeDialog } from "./TakeDialog";
import { installAddOns } from "./addOnsBridge";
import { Lasso } from "./Lasso";
import { LassoCapture } from "./LassoCapture";
import { TalkPointOverlay } from "./TalkPointOverlay";
import { FirstLook, wireFirstLook } from "./FirstLook";
import { Rehearse } from "./Rehearse";
import { wireLassoPrefs } from "../state/lasso";
import "../state/developerMode"; // answers the bridge message `developerMode.ask`
import { pushAllSettings, pushSettingsNow } from "./settingsPush";
import { shownAs } from "../state/viewRows";
import { firstRun, hooks, isRuntimeWindow, isStandaloneWindow, popMode, toast } from "../state/store";
import { wireRemoteSync } from "../state/remoteSync";
import { watchAccess } from "../state/accessChanged";
import { wireAudience } from "../state/audience";
import { wireSuggestions } from "../state/suggestions"; // widget suggestions (AK10)
import { wireGlance } from "../state/glanceBoot";
import { wireMenubarKey } from "../state/menubarKey";
import { shortcutOs } from "../state/shortcuts";
import { isDesktop, postDesktop } from "../state/popWindows";
import { whenIdle } from "../state/idle";
import { PIECES_VIEW } from "../state/pieces";

const RuntimeWindow = lazyComponent(() => import("./PopWindow").then((m) => m.RuntimeWindow));
// Fledge (Labs): a satellite's one app, alone in its window with Back to Mini (frame/Standalone.tsx).
const StandaloneWindow = lazyComponent(() => import("./Standalone").then((m) => m.StandaloneWindow));

// Live pieces (Labs): one part of a web page in a window of its own.
const PieceWindow = lazyComponent(() => import("./PieceWindow").then((m) => m.PieceWindow));

let installed = false;
/** The store's hooks into the frame layer. Once per window, as soon as this module has loaded (windowModule.ts). */
export function installWindow() {
  if (installed) return;
  installed = true;
  installUiInvoke();
  installIntents();
  installAddOns();
  hooks.afterApps = (ids) => { void pushAllSettings(ids); };
  hooks.pushSettings = pushSettingsNow;
  hooks.shownAs = shownAs;
}

/** Rendered once the host has answered (App.tsx shows the boot states). */
export function WindowApp() {
  useEffect(() => {
    wireAudience(); // who is looking at widgets: locked, presenting, org ceilings (AK9)
    wireLassoPrefs(); // the Lasso shortcuts (core setting `lasso`)
    if (!isRuntimeWindow) wireRemoteSync();
    if (!isRuntimeWindow) watchAccess(); // somebody let this person change things here, or only look
    if (!isRuntimeWindow && isDesktop()) wireGlance(); // the menu bar popover and the notch island draw what this window publishes
    if (!isRuntimeWindow && isDesktop()) wireMenubarKey(postDesktop, (text) => toast(text, { icon: "warn" }), shortcutOs); // its key, from any app
    if (!isRuntimeWindow) wireFirstLook(); // Labs: First look, Builder's switch
    // Suggestions only ever add a quiet offer to the widget gallery: they wait until the first app view has had the
    // processor and the connections to itself.
    return whenIdle(wireSuggestions);
  }, []);
  if (isStandaloneWindow) return <><StandaloneWindow /><IntentChooser /><TakeDialog /></>;
  if (popMode?.appId === MINI.browser && popMode.viewId === PIECES_VIEW) return <PieceWindow />;
  if (isRuntimeWindow) return <><RuntimeWindow /><IntentChooser /><TakeDialog /><Lasso /><LassoCapture /></>;
  if (firstRun.value && hasOnboardingPage()) return <Gate />;
  return <><Frame /><IntentChooser /><TakeDialog /><Lasso /><LassoCapture /><TalkPointOverlay /><FirstLook /><Rehearse /></>;
}
