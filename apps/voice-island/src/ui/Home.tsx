// The main view (pane / full page / sidebar): where Voice Island says whether it is ready and lets you start a session.
// The island itself lives in the `bar` view, which the shell keeps in the top band; this view only asks the shell to start it.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { inShell } from "@mini/kit";
import type { IslandController } from "../controller";
import { shortcutLabel } from "../core/keys";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Ask the shell (our own page's parent) to start a session in the island. The shell checks that the message comes from this app's frames. */
export function startFromHome() {
  try { window.parent.postMessage({ mini: 1, type: "island.start" }, "*"); } catch { /* not inside Mini */ }
}

export function Home({ ctl, host, settings }: { ctl: IslandController; host: Host; settings: { current: VoiceSettings } }) {
  const [cfg, setCfg] = useState(settings.current);
  const [agentOk, setAgentOk] = useState<boolean | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    void ctl.refreshChoice();
    void host.refreshAgent().then(() => setAgentOk(host.agentInstalled() !== false));
    const offSettings = mini.on("settings", (s: Record<string, unknown>) => { setCfg(settings.current); void ctl.refreshChoice(); void s; });
    const offCtl = ctl.subscribe(() => tick((n) => n + 1));
    const onFocus = () => { void ctl.refreshChoice(); void host.refreshAgent().then(() => setAgentOk(host.agentInstalled() !== false)); };
    window.addEventListener("focus", onFocus);
    try { mini.ui?.setTitle?.("Voice Island"); } catch { /* the title is a nicety */ }
    return () => { offSettings(); offCtl(); window.removeEventListener("focus", onFocus); };
  }, []);

  const choice = ctl.choice;
  const label = shortcutLabel(cfg.shortcut, isMac);
  const needsSetup = choice.engine === "none";

  return (
    <div class="vh mini-root">
      <div class="vh-card">
        <button type="button" class="vh-orb" aria-label="Start a voice session" onClick={startFromHome}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0" />
            <path d="M12 18v3" />
          </svg>
        </button>
        {!inShell() && <h1>Voice Island</h1>}
        <p>Talk to Mini from anywhere. While you talk, the top bar becomes the island: an orb that moves with your voice, your words across the bar, and Mute and Done. Say what you want and it goes to the Agent.</p>
        <div class="vh-row">
          <button type="button" class="btn primary" onClick={startFromHome}>Start talking</button>
          <span style={{ color: "var(--muted)" }}>or hold <kbd>{label}</kbd> anywhere in Mini</span>
        </div>
        {needsSetup && (
          <div class="vh-note warn" role="status">
            <strong>No speech model yet.</strong> Add an OpenAI provider, or a local Whisper server, in Settings › Models.{" "}
            <button type="button" class="btn" onClick={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } })}>Open Models</button>
          </div>
        )}
        {!needsSetup && <div class="vh-note">Listening with <strong>{choice.label}</strong>.</div>}
        {agentOk === false && <div class="vh-note warn" role="status"><strong>The Agent is not installed.</strong> Install it from the Library so what you say has somewhere to go.</div>}
      </div>
    </div>
  );
}
