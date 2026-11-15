// The main view: what the Island is, whether Voice is connected, and the two settings. The island itself is the `bar` view, which
// the shell keeps in the top band.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, Select, SettingRow, Toggle, inShell } from "@mini/kit";
import type { LinkConsumer, LinkStatus } from "@mini/sdk/link";
import { VOICE_SESSION_LINK } from "@mini/sdk/voice-session";
import { clampVisible, MAX_VISIBLE_LIMIT } from "../model/present";

const WHY: Record<string, string> = {
  no_provider: "Voice is not installed, so the island shows activities only.", disabled: "Voice is turned off, so the island shows activities only.",
  incompatible: "The installed Voice is too old for this Island. Update Voice.", timeout: "Voice is not answering.", crashed: "Voice stopped. Trying again.", stopped: "Voice stopped. Trying again.",
  refused: "Voice did not accept the Island.", missing_features: "Voice lacks something the Island needs. Update Voice.", no_handler: "Voice is still starting.",
};

export function Home({ settings }: { settings: { current: Record<string, unknown> } }) {
  const [status, setStatus] = useState<LinkStatus>({ link: VOICE_SESSION_LINK, state: "down", reason: "no_provider" });
  const [max, setMax] = useState(clampVisible(settings.current.maxVisible));
  const [vb, setVb] = useState(settings.current.voiceButton !== false);
  const voice = useRef<LinkConsumer | null>(null);
  useEffect(() => {
    const c = mini.link.consume(VOICE_SESSION_LINK, { range: "^1.0.0" });
    voice.current = c;
    setStatus(c.status);
    try { mini.ui?.setTitle?.("Island"); } catch { /* the title is a nicety */ }
    const off = c.on("status", setStatus);
    const offS = mini.on("settings", (s: Record<string, unknown>) => { settings.current = s; setMax(clampVisible(s.maxVisible)); setVb(s.voiceButton !== false); });
    return () => { off(); offS(); c.close(); voice.current = null; };
  }, []);
  return (
    <div class="ih mini-root">
      {!inShell() && <h1>Island</h1>}
      <p class="lead">The island in the middle of the top bar shows what is happening: runs, timers, downloads, a voice session. Click it to see everything, press an entry's buttons, or dismiss it.</p>
      <div class={`note ${status.state === "up" ? "" : "warn"}`} role="status">
        <Icon name={status.state === "up" ? "check" : "warn"} size={14} />
        <span>{status.state === "up" ? "Voice is connected. A voice session takes over the bar." : WHY[status.reason ?? "no_provider"] ?? "Voice is not available."}</span>
        {status.state === "up" && <Button size="sm" icon="mic" onClick={() => void voice.current?.call("start", { source: "home" }).catch(() => {})}>Start voice</Button>}
      </div>
      <div>
        <SettingRow first title="Entries shown" sub="How many activities the island shows at once. The rest sit behind +n." control={
          <Select width={90} value={String(max)} options={Array.from({ length: MAX_VISIBLE_LIMIT }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} onChange={(v) => { setMax(Number(v)); void mini.updateSettings({ maxVisible: Number(v) }); }} />} />
        <SettingRow title="Voice button" sub="Show a Voice button next to the island when Voice is installed." control={<Toggle on={vb} label="Voice button" onChange={(v) => { setVb(v); void mini.updateSettings({ voiceButton: v }); }} />} />
      </div>
    </div>
  );
}
