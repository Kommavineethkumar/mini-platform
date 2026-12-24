// The main view: what the Island is, whether Voice is connected, and the two settings. The island itself is the `bar` view, which
// the shell keeps in the top band.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, Select, SettingRow, Toggle, inShell } from "@mini/kit";
import type { LinkConsumer } from "@mini/sdk/link";
import { VOICE_SESSION_LINK } from "@mini/sdk/voice-session";
import { DEFAULT_VISIBLE } from "@mini/sdk/activities";
import { clampVisible, MAX_VISIBLE_LIMIT } from "../model/present";
import { dropQuiet, readQuiet } from "../model/quiet";
import { noteFor, type VoiceReadiness } from "../model/voiceNote";

const INITIAL_STATUS_WAIT_MS = 2500;

export function Home({ settings }: { settings: { current: Record<string, unknown> } }) {
  const [status, setStatus] = useState<VoiceReadiness>("checking");
  const [max, setMax] = useState(clampVisible(settings.current.maxVisible));
  const [vb, setVb] = useState(settings.current.voiceButton !== false);
  const [quiet, setQuiet] = useState(() => readQuiet(settings.current.quietApps));
  const voice = useRef<LinkConsumer | null>(null);
  useEffect(() => {
    const c = mini.link.consume(VOICE_SESSION_LINK, { range: "^1.0.0" });
    voice.current = c;
    try { mini.ui?.setTitle?.("Island"); } catch { /* the title is a nicety */ }
    // The consumer’s initial no_provider value is provisional until the broker replies.
    const timer = setTimeout(() => setStatus((value) => value === "checking" ? "unconfirmed" : value), INITIAL_STATUS_WAIT_MS);
    const off = c.on("status", (value) => { clearTimeout(timer); setStatus(value); });
    const offS = mini.on("settings", (s: Record<string, unknown>) => { settings.current = s; setMax(clampVisible(s.maxVisible)); setVb(s.voiceButton !== false); setQuiet(readQuiet(s.quietApps)); });
    return () => { clearTimeout(timer); off(); offS(); c.close(); voice.current = null; };
  }, []);
  const note = noteFor(status);
  const showAgain = (id: string) => { const next = dropQuiet(quiet, id); setQuiet(next); void mini.updateSettings({ quietApps: next }); };
  // Someone without Voice is not told about it: a line and a switch only once it is there (or when something is wrong with it).
  const speaks = note.tone !== "quiet";
  const atDefaults = max === clampVisible(DEFAULT_VISIBLE) && vb && !quiet.length;
  return (
    <div class="ih mini-root">
      {!inShell() && <h1>Island</h1>}
      <p class="lead">The island is the pill in the middle of the top bar. It shows what your apps are doing; press it to see all of it. When nothing is running, press it to start a timer.</p>
      <div class={speaks ? `note ${note.tone === "warn" ? "warn" : ""}` : "none"} role="status">{speaks && <>
        <Icon name={note.icon} size={14} />
        <span>{note.text}</span>
        {typeof status !== "string" && status.state === "up" && <Button size="sm" icon="mic" onClick={() => void voice.current?.call("start", { source: "home" }).catch(() => {})}>Start voice</Button>}
      </>}</div>
      <div>
        <SettingRow first title="Entries shown" sub="How many things show at once. A press shows the rest." control={
          <Select ariaLabel="Entries shown" width={90} value={String(max)} options={Array.from({ length: MAX_VISIBLE_LIMIT }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} onChange={(v) => { setMax(Number(v)); void mini.updateSettings({ maxVisible: Number(v) }); }} />} />
        {(speaks || !vb) && <SettingRow title="Voice button" sub="Show a Voice button next to the island when Voice is connected." control={<Toggle on={vb} label="Voice button" onChange={(v) => { setVb(v); void mini.updateSettings({ voiceButton: v }); }} />} />}
        <SettingRow title="Apps kept off the island" sub={quiet.length ? "Only urgent entries from these apps show." : "None. To add one, open the island and press the crossed-out eye on an entry."} control={
          quiet.length > 0 && <div class="off">{quiet.map((q) => <Button key={q.id} size="sm" icon="eye" label={`Show ${q.name} on the island again`} title="Show on the island again" onClick={() => showAgain(q.id)}>{q.name}</Button>)}</div>} />
        {!atDefaults && <SettingRow title="Defaults" sub="Put everything here back the way it started." control={
          <Button size="sm" icon="refresh" onClick={() => { setMax(clampVisible(DEFAULT_VISIBLE)); setVb(true); setQuiet([]); void mini.updateSettings({ maxVisible: clampVisible(DEFAULT_VISIBLE), voiceButton: true, quietApps: [] }); }}>Reset</Button>} />}
      </div>
      <p class="keys"><kbd>Esc</kbd> or a click outside closes the open card.{speaks && <> During a Voice session, <kbd>Esc</kbd> folds the full view to the bar, and pressed again it ends the session.</>}</p>
    </div>
  );
}
