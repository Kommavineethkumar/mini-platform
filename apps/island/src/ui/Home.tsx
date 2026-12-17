// The main view: what the Island is, whether Voice is connected, and the two settings. The island itself is the `bar` view, which
// the shell keeps in the top band.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, Select, SettingRow, Toggle, inShell } from "@mini/kit";
import type { LinkConsumer, LinkStatus } from "@mini/sdk/link";
import { VOICE_SESSION_LINK } from "@mini/sdk/voice-session";
import { DEFAULT_VISIBLE } from "@mini/sdk/activities";
import { clampVisible, MAX_VISIBLE_LIMIT } from "../model/present";
import { noteFor } from "../model/voiceNote";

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
  const note = noteFor(status);
  const atDefaults = max === clampVisible(DEFAULT_VISIBLE) && vb;
  return (
    <div class="ih mini-root">
      {!inShell() && <h1>Island</h1>}
      <p class="lead">The island in the middle of the top bar shows what is happening. Click it to see every entry.</p>
      <div class={`note ${note.tone === "warn" ? "warn" : ""}`} role="status">
        <Icon name={note.icon} size={14} />
        <span>{note.text}</span>
        {status.state === "up" && <Button size="sm" icon="mic" onClick={() => void voice.current?.call("start", { source: "home" }).catch(() => {})}>Start voice</Button>}
      </div>
      <div>
        <SettingRow first title="Entries shown" sub="How many activities the island shows at once. Click the pill to see the rest." control={
          <Select ariaLabel="Entries shown" width={90} value={String(max)} options={Array.from({ length: MAX_VISIBLE_LIMIT }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} onChange={(v) => { setMax(Number(v)); void mini.updateSettings({ maxVisible: Number(v) }); }} />} />
        <SettingRow title="Voice button" sub={status.state === "down" && (status.reason ?? "no_provider") === "no_provider" ? "Voice is not installed yet, so this takes effect once it is." : "Show a Voice button next to the island when Voice is installed."} control={<Toggle on={vb} label="Voice button" onChange={(v) => { setVb(v); void mini.updateSettings({ voiceButton: v }); }} />} />
        <SettingRow title="Defaults" sub={atDefaults ? "Both settings are at their defaults." : "Put the entries shown and the Voice button back the way they started."} control={
          <Button size="sm" icon="refresh" disabled={atDefaults} onClick={() => { setMax(clampVisible(DEFAULT_VISIBLE)); setVb(true); void mini.updateSettings({ maxVisible: clampVisible(DEFAULT_VISIBLE), voiceButton: true }); }}>Reset</Button>} />
      </div>
      <p class="keys"><kbd>Esc</kbd> or a click outside closes the open card. During a Voice session, <kbd>Esc</kbd> folds the full view to the bar, and pressed again it ends the session.</p>
    </div>
  );
}
