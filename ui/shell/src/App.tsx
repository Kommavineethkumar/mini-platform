import { useEffect } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { Frame, Gate, hasOnboardingPage } from "./frame/Frame";
import { installUiInvoke } from "./frame/uiInvoke";
import { IntentChooser, installIntents } from "./frame/IntentChooser";
import "./state/developerMode"; // answers the bridge message `developerMode.ask`
import { pushAllSettings, pushSettingsNow } from "./frame/settingsPush";
import {
  boot, firstRun, hooks, init, isAuxiliaryWindow, isIslandWindow, isMenubarWindow, isPaletteWindow, isRuntimeWindow, resolvedTheme,
} from "./state/store";
import { RuntimeWindow } from "./frame/PopWindow";
import { useLockScreen } from "./frame/LockScreen";
import { wireRemoteSync } from "./state/remoteSync";
import { wireAudience } from "./state/audience";
import { wireSuggestions } from "./state/suggestions"; // widget suggestions (AK10)
import { Palette } from "./frame/Palette";
import { MenuBarPopover } from "./pages/menubar/MenuBarPopover";
import { NotchIsland } from "./pages/island/NotchIsland";
import { postDesktop } from "./state/popWindows";
import { wireGlance } from "./state/glanceBoot";

export function App() {
  useEffect(() => {
    if (!isAuxiliaryWindow) {
      installUiInvoke();
      installIntents();
      hooks.afterApps = (ids) => { void pushAllSettings(ids); };
      hooks.pushSettings = pushSettingsNow;
    }
    void init();
  }, []);
  const b = boot.value;
  useEffect(() => {
    if (b.state === "ready" && !isAuxiliaryWindow) {
      wireAudience();
      wireSuggestions();
      if (!isRuntimeWindow) wireRemoteSync();
      if (!isRuntimeWindow) wireGlance(); // the menu bar popover and the notch island draw what this window publishes
    }
  }, [b.state]); // who is looking at widgets: locked, presenting, org ceilings (AK9)
  useEffect(() => {
    if (isAuxiliaryWindow) postDesktop({ type: "window", op: "appearance", value: resolvedTheme.value });
  }, [resolvedTheme.value]);
  useLockScreen(b.state === "ready" && !firstRun.value, !isRuntimeWindow && !isAuxiliaryWindow); // the lock screen and auto-lock (data-protection.md DP9)
  if (isMenubarWindow) return <MenuBarPopover />;
  if (isIslandWindow) return <NotchIsland />;
  if (b.state === "loading") return <div class="boot" role="status"><Icon name="agent" size={22} />Connecting to Mini…</div>;
  if (b.state === "error") {
    return (
      <div class="boot" role="alert">
        <Icon name="warn" size={22} />
        <div style={{ fontSize: "var(--fs-lead)", fontWeight: 600, color: "var(--ink)" }}>Mini cannot reach its host</div>
        <div style={{ maxWidth: 420 }}>{b.error}</div>
        <Button onClick={() => location.reload()}>Try again</Button>
      </div>
    );
  }
  if (isPaletteWindow) return <Palette standalone />;
  if (isRuntimeWindow) return <><RuntimeWindow /><IntentChooser /></>;
  if (firstRun.value && hasOnboardingPage()) return <Gate />;
  return <><Frame /><IntentChooser /></>;
}
