import { useEffect } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { Frame, Gate, hasOnboardingPage } from "./frame/Frame";
import { installUiInvoke } from "./frame/uiInvoke";
import { IntentChooser, installIntents } from "./frame/IntentChooser";
import "./state/developerMode"; // answers the bridge message `developerMode.ask`
import { pushAllSettings, pushSettingsNow } from "./frame/settingsPush";
import { boot, firstRun, hooks, init, isRuntimeWindow } from "./state/store";
import { RuntimeWindow } from "./frame/PopWindow";
import { useLockScreen } from "./frame/LockScreen";
import { wireRemoteSync } from "./state/remoteSync";
import { wireAudience } from "./state/audience";
import { wireSuggestions } from "./state/suggestions"; // widget suggestions (AK10)

export function App() {
  useEffect(() => {
    installUiInvoke();
    installIntents();
    hooks.afterApps = () => { void pushAllSettings(); };
    hooks.pushSettings = pushSettingsNow;
    void init();
  }, []);
  const b = boot.value;
  useEffect(() => { if (b.state === "ready") { wireAudience(); wireSuggestions(); if (!isRuntimeWindow) wireRemoteSync(); } }, [b.state]); // who is looking at widgets: locked, presenting, org ceilings (AK9)
  useLockScreen(b.state === "ready" && !firstRun.value, !isRuntimeWindow); // the lock screen and auto-lock (data-protection.md DP9)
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
  if (isRuntimeWindow) return <><RuntimeWindow /><IntentChooser /></>;
  if (firstRun.value && hasOnboardingPage()) return <Gate />;
  return <><Frame /><IntentChooser /></>;
}
