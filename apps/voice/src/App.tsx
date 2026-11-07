import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty, Icon, IconButton, Kbd, Pill, Select, SettingRow, Spinner, Toggle, ago } from "@mini/kit";
import type { VoiceController } from "./controller";
import { isPttDown, isPttUp, isTyping, pttLabel } from "./core/keys";
import { LANGUAGES, RATES, readSettings } from "./core/settings";
import { speechProviders, type ModelEntry, type SpeechProvider } from "./core/providers";
import { PTT_KEYS, type AgentStatus, type PttKey, type Snapshot, type VoiceSettings } from "./core/types";
import type { Host } from "./platform/host";
import { listInputs } from "./platform/mic";
import type { InputDevice } from "./platform/recorder";
import type { VoiceInfo } from "./platform/tts";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function useController(ctl: VoiceController): Snapshot {
  const [, tick] = useState(0);
  useEffect(() => ctl.subscribe(() => tick((n) => n + 1)), [ctl]);
  return ctl.snap;
}

const openModels = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });
const openAgent = () => mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" });

const ISLAND: Record<string, [string, string]> = {
  idle: ["rest", ""],
  listening: ["listening", "Listening…"],
  transcribing: ["working", "Transcribing…"],
  sending: ["working", "Sending to the Agent"],
  speaking: ["working", "Speaking…"],
  error: ["needs", "Voice needs attention"],
};

export function App({ ctl, host, settings }: { ctl: VoiceController; host: Host; settings: { current: VoiceSettings } }) {
  const snap = useController(ctl);
  const [cfg, setCfg] = useState<VoiceSettings>(settings.current);
  const [section, setSection] = useState<"live" | "settings">("live");
  const [providers, setProviders] = useState<SpeechProvider[]>([]);
  const [inputs, setInputs] = useState<InputDevice[]>([]);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [agentOk, setAgentOk] = useState<boolean | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const keyHeld = useRef(false);
  const tts = host.platform.tts;

  const apply = (next: VoiceSettings) => { settings.current = next; setCfg(next); void ctl.refreshChoice(); };

  // ---- boot: choice of engine, Agent present?, voices, UI actions, settings changes
  useEffect(() => {
    void ctl.refreshChoice();
    void host.refreshAgent().then(() => setAgentOk(host.agentInstalled() !== false));
    const offVoices = tts?.onVoices(() => setVoices(tts.voices()));
    if (tts) setVoices(tts.voices());
    const offSettings = mini.on("settings", (s) => apply(readSettings(s as Record<string, unknown>)));
    const offSpeak = mini.handle("voice.speak.v1", (input: { text?: string }) => {
      const r = ctl.say(String(input?.text ?? ""), "reply");
      return { spoken: r.spoken, ...(r.reason ? { reason: r.reason } : {}) };
    });
    const offStop = mini.handle("voice.stop.v1", () => ({ stopped: ctl.cancel() }));
    const onFocus = () => { void ctl.refreshChoice(); void host.refreshAgent().then(() => setAgentOk(host.agentInstalled() !== false)); };
    window.addEventListener("focus", onFocus);
    return () => { offVoices?.(); offSettings(); offSpeak(); offStop(); window.removeEventListener("focus", onFocus); ctl.dispose(); };
  }, []);

  // ---- push to talk: the shortcut works while this view has focus
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") { if (ctl.state !== "idle") { e.preventDefault(); ctl.cancel(); } return; }
      if (isTyping(e.target) || !isPttDown(e, settings.current.pttKey)) return;
      e.preventDefault();
      if (e.repeat) return;
      keyHeld.current = true;
      ctl.press();
    };
    const up = (e: KeyboardEvent) => {
      if (!keyHeld.current || !isPttUp(e, settings.current.pttKey)) return;
      e.preventDefault();
      keyHeld.current = false;
      ctl.release();
    };
    const blur = () => { if (keyHeld.current) { keyHeld.current = false; ctl.release(); } };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); };
  }, [ctl]);

  // ---- shell chrome: island and title follow the state
  useEffect(() => {
    const [state, text] = ISLAND[snap.state] ?? ISLAND.idle!;
    mini.ui.island(state, text);
  }, [snap.state]);
  useEffect(() => { mini.ui.setTitle("Voice", section === "settings" ? "Settings" : snap.state === "idle" ? undefined : STATE_WORD[snap.state]); }, [snap.state, section]);

  // ---- settings view data
  useEffect(() => {
    if (section !== "settings") return;
    void listInputs().then(setInputs);
    void mini.model.models().then((m) => setProviders(speechProviders(m as ModelEntry[]))).catch(() => setProviders([]));
  }, [section]);

  const save = async (patch: Partial<VoiceSettings>) => {
    const next = { ...cfg, ...patch };
    apply(next); // optimistic: the host validates and echoes
    try { setSaveErr(null); await mini.updateSettings(patch); } catch (e) { setSaveErr((e as Error)?.message ?? "Could not save that."); }
  };

  const label = pttLabel(cfg.pttKey, isMac);

  return (
    <div class="voice mini-root" data-state={snap.state} data-section={section}>
      {section === "live"
        ? <Live ctl={ctl} snap={snap} cfg={cfg} label={label} agentOk={agentOk} hasTts={!!tts} onSettings={() => setSection("settings")} />
        : <SettingsView cfg={cfg} save={save} err={saveErr} providers={providers} inputs={inputs} voices={voices} canSpeak={!!tts} hasWebSpeech={!!host.platform.webSpeech} label={label} onTest={() => ctl.test("This is how Mini will sound.")} onDone={() => setSection("live")} choice={ctl.choice.label} />}
    </div>
  );
}

const STATE_WORD: Record<string, string> = { listening: "Listening", transcribing: "Transcribing", sending: "Sending", speaking: "Speaking", error: "Needs attention" };

// ------------------------------------------------------------------ live states

function Meter({ levels }: { levels: number[] }) {
  const last = levels[levels.length - 1] ?? 0;
  return (
    <div class="bars" role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(last * 100)}>
      {levels.map((v, i) => <span key={i} style={{ height: `${Math.max(3, Math.round(v * 34))}px`, opacity: 0.35 + 0.65 * (i / levels.length) }} />)}
    </div>
  );
}

function Orb({ kind, level = 0, onPointerDown, onPointerUp, onClick, label, pressed, children }: { kind: "idle" | "on" | "ink" | "busy"; level?: number; onPointerDown?: (e: PointerEvent) => void; onPointerUp?: (e: PointerEvent) => void; onClick?: (e: MouseEvent) => void; label: string; pressed?: boolean; children?: preact.ComponentChildren }) {
  return (
    <button type="button" class={`orb ${kind}`} style={{ "--lvl": level } as never} aria-label={label} aria-pressed={pressed} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onClick={onClick}>
      {children}
    </button>
  );
}

function Hints({ label, listening }: { label: string[]; listening?: boolean }) {
  return (
    <div class="hints">
      <span><Kbd>{label.join(" ")}</Kbd> hold to talk</span>
      <span><Kbd>esc</Kbd> {listening ? "cancel" : "cancels"}</span>
    </div>
  );
}

function Live({ ctl, snap, cfg, label, agentOk, hasTts, onSettings }: { ctl: VoiceController; snap: Snapshot; cfg: VoiceSettings; label: string[]; agentOk: boolean | null; hasTts: boolean; onSettings: () => void }) {
  const choice = ctl.choice;
  const lvl = snap.levels[snap.levels.length - 1] ?? 0;
  const lang = cfg.language ? (LANGUAGES.find((l) => l.value === cfg.language)?.label ?? cfg.language) : "";
  // Pointer press and release give hold-to-talk; a click with no pointer (Enter on the focused button) is a plain toggle.
  const orbEvents = {
    onPointerDown: (e: PointerEvent) => { if (e.button === 0) ctl.press(); },
    onPointerUp: () => ctl.release(),
    onClick: (e: MouseEvent) => { if (e.detail === 0) ctl.toggleClick(); },
  };
  const s = snap.state;
  const setup = s === "idle" && choice.engine === "none";

  return (
    <div class="vbody">
      {s === "idle" && agentOk === false && (
        <div class="note warn" role="status"><Icon name="warn" size={14} /><span>The Agent app is not installed, so there is nobody to hand your words to.</span><Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "library" })}>Open Library</Button></div>
      )}

      <div class="caprow">
        <div class="cap">{s === "idle" ? (setup ? "Set up" : "Ready") : s === "listening" ? "Listening" : s === "transcribing" ? "Transcribing" : s === "sending" ? "Sending" : s === "speaking" ? "Answering" : "Problem"}</div>
        <IconButton icon="gear" label="Voice settings" onClick={onSettings} />
      </div>

      {setup && <SetupCard />}

      {s === "idle" && !setup && (
        <section class="vcard" aria-live="polite">
          <div class="rowflex">
            <Orb kind="idle" label="Start talking" {...orbEvents}><Icon name="mic" size={22} /></Orb>
            <div class="grow">
              <div class="title">Tap to talk</div>
              <div class="sub">or hold <Kbd>{label.join(" ")}</Kbd> and let go to send. {choice.engine === "browser" ? "Using the browser's speech recognition." : `Using ${choice.label}.`}</div>
            </div>
          </div>
          <Hints label={label} />
        </section>
      )}

      {s === "listening" && (
        <section class="vcard live" aria-live="polite">
          <div class="rowflex">
            <Orb kind="on" level={lvl} pressed label={snap.mode === "toggle" ? "Stop listening" : "Release to send"} {...orbEvents}><Icon name="mic" size={22} /></Orb>
            <div class="grow">
              <div class="state-line">Listening{lang ? ` · ${lang}` : ""}</div>
              <Meter levels={snap.levels} />
            </div>
            <Button size="sm" icon="stop" onClick={() => void ctl.stop()}>Stop</Button>
          </div>
          <p class="quote" aria-live="polite">{snap.interim ? <>“{snap.interim}”</> : <span class="faint">{snap.mode === "toggle" ? "Speak, then tap Stop." : "Speak, then let go."}</span>}</p>
          <div class="hints">
            <span>{snap.mode === "toggle" ? <>tap again to send</> : <><Kbd>{label.join(" ")}</Kbd> hold to talk</>}</span>
            <span><Kbd>esc</Kbd> cancel</span>
          </div>
        </section>
      )}

      {snap.interrupted && s === "listening" && (
        <div class="note" role="status"><Icon name="mic" size={14} /><span><strong>Barge-in:</strong> you spoke, so Mini stopped and is listening again.</span></div>
      )}

      {s === "transcribing" && (
        <section class="vcard" aria-live="polite">
          <div class="rowflex">
            <Orb kind="busy" label="Transcribing"><Spinner size={20} /></Orb>
            <div class="grow"><div class="title">Transcribing…</div><div class="sub">{choice.engine === "browser" ? "Finishing with the browser's speech recognition." : `Sending the audio to ${choice.label}.`}</div></div>
            <Button size="sm" onClick={() => ctl.cancel()}>Cancel</Button>
          </div>
        </section>
      )}

      {s === "sending" && (
        <section class="vcard" aria-live="polite">
          <div class="rowflex">
            <Orb kind="busy" label="Sending"><Icon name="send" size={20} /></Orb>
            <div class="grow"><div class="title">Sending to the Agent…</div><div class="sub">Opening the Agent panel with your message.</div></div>
          </div>
          <p class="quote">“{snap.transcript}”</p>
        </section>
      )}

      {s === "speaking" && snap.speaking && (
        <section class="vcard" aria-live="polite">
          <div class="rowflex">
            <Orb kind="ink" label="Interrupt and talk" {...orbEvents}><Icon name="speaker" size={20} /></Orb>
            <div class="grow"><div class="title">Speaking</div><div class="sub">{`Speak to interrupt`}</div></div>
          </div>
          <p class="said">{snap.speaking.text}</p>
          <div class="btns">
            <Button size="sm" icon="stop" onClick={() => ctl.stopSpeaking()}>Stop speaking</Button>
            <Button size="sm" icon="mic" onClick={() => ctl.press()}>Talk</Button>
          </div>
        </section>
      )}

      {s === "error" && snap.error && <ErrorCard ctl={ctl} snap={snap} onSettings={onSettings} />}

      {snap.history.length > 0 && (
        <>
          <div class="cap">Recent</div>
          <ul class="history" aria-label="Recent requests">
            {snap.history.map((h) => (
              <li key={h.id}>
                <div class="q">{h.text}</div>
                <div class="meta"><AgentPill status={h.agent} /><span class="faint num">{ago(h.at)}</span>
                  <span style={{ flex: 1 }} /><button type="button" class="lnk" onClick={openAgent}>Open Agent</button></div>
              </li>
            ))}
          </ul>
        </>
      )}
      {!hasTts && <p class="foot faint">Spoken confirmations are not available in this browser.</p>}
    </div>
  );
}

function AgentPill({ status }: { status: AgentStatus }) {
  switch (status) {
    case "starting": return <Pill kind="progress" dot>Sending</Pill>;
    case "running": return <Pill kind="agent" dot>Agent working</Pill>;
    case "waiting": return <Pill kind="warn" dot>Needs approval</Pill>;
    case "done": return <Pill kind="ok" icon="check">Agent finished</Pill>;
    case "error": return <Pill kind="danger" dot>Agent hit a problem</Pill>;
    case "stopped": return <Pill>Stopped</Pill>;
    case "unconfirmed": return <Pill kind="warn" dot>Agent hasn't started</Pill>;
    default: return <Pill kind="progress" icon="send">Sent to the Agent</Pill>;
  }
}

function SetupCard() {
  return (
    <section class="vcard setup" role="status">
      <Empty icon="mic" title="Set up a voice model in Settings › Models"
        sub="Voice needs a speech-to-text model. Add an OpenAI provider, or a local Whisper server that speaks the OpenAI API."
        action={<Button kind="primary" icon="gear" onClick={openModels}>Open Settings › Models</Button>} />
    </section>
  );
}

function ErrorCard({ ctl, snap, onSettings }: { ctl: VoiceController; snap: Snapshot; onSettings: () => void }) {
  const e = snap.error!;
  if (e.kind === "setup") return <SetupCard />;
  return (
    <section class="vcard err" role="alert">
      <div class="rowflex">
        <span class="orb bad" aria-hidden="true"><Icon name="warn" size={20} /></span>
        <div class="grow"><div class="title">{e.kind === "mic_denied" ? "No microphone access" : e.kind === "mic_missing" ? "No microphone" : e.kind === "no_speech" ? "Nothing heard" : e.kind === "too_short" ? "Too short" : e.kind === "send" ? "Not sent" : "That didn't work"}</div>
          <div class="sub">{e.message}</div></div>
      </div>
      <div class="btns">
        <Button size="sm" kind="primary" icon="refresh" onClick={() => ctl.retry()}>Try again</Button>
        {e.kind === "mic_missing" && <Button size="sm" icon="gear" onClick={() => { ctl.dismissError(); onSettings(); }}>Choose input device</Button>}
        {e.kind === "transcribe" && <Button size="sm" icon="gear" onClick={openModels}>Models</Button>}
        <Button size="sm" kind="ghost" onClick={() => ctl.dismissError()}>Dismiss</Button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ settings

const KEY_LABEL: Record<PttKey, string> = { "Alt+Space": isMac ? "⌥ Space" : "Alt + Space", "Ctrl+Space": isMac ? "⌃ Space" : "Ctrl + Space", Space: "Space", F9: "F9" };

function SettingsView(p: { cfg: VoiceSettings; save: (patch: Partial<VoiceSettings>) => void; err: string | null; providers: SpeechProvider[]; inputs: InputDevice[]; voices: VoiceInfo[]; canSpeak: boolean; hasWebSpeech: boolean; label: string[]; onTest: () => void; onDone: () => void; choice: string }) {
  const { cfg, save } = p;
  const providerOptions = useMemo(() => {
    const o = [{ value: "", label: "Automatic" }, ...p.providers.map((x) => ({ value: x.id, label: `${x.id} · ${x.model}` }))];
    if (p.hasWebSpeech) o.push({ value: "browser", label: "Browser speech recognition" });
    if (cfg.provider && !o.some((x) => x.value === cfg.provider)) o.push({ value: cfg.provider, label: `${cfg.provider} (not found)` });
    return o;
  }, [p.providers, p.hasWebSpeech, cfg.provider]);
  const deviceOptions = useMemo(() => {
    const o = [{ value: "", label: "System default" }, ...p.inputs.map((d) => ({ value: d.id, label: d.label }))];
    if (cfg.inputDevice && !o.some((x) => x.value === cfg.inputDevice)) o.push({ value: cfg.inputDevice, label: "Unplugged device" });
    return o;
  }, [p.inputs, cfg.inputDevice]);
  const voiceOptions = useMemo(() => [{ value: "", label: "Default voice" }, ...p.voices.map((v) => ({ value: v.name, label: `${v.name} · ${v.lang}` })), ...(cfg.voice && !p.voices.some((v) => v.name === cfg.voice) ? [{ value: cfg.voice, label: `${cfg.voice} (not installed)` }] : [])], [p.voices, cfg.voice]);
  const noModel = p.providers.length === 0;

  return (
    <div class="vbody settings">
      <div class="caprow"><h2 class="h2">Voice</h2><Button size="sm" kind="ghost" icon="left" onClick={p.onDone}>Done</Button></div>
      <p class="muted lead">Talk to Mini and hear confirmations.</p>
      {p.err && <div class="note warn" role="alert"><Icon name="warn" size={14} /><span>{p.err}</span></div>}
      <div>
        <SettingRow first title="Talk shortcut" sub="Hold to talk, release to send. Tap to toggle. Works while Voice has focus."
          control={<Select width={150} value={cfg.pttKey} options={PTT_KEYS.map((k) => ({ value: k, label: KEY_LABEL[k] }))} onChange={(v) => save({ pttKey: v })} />} />
        <SettingRow title="Input device" sub="Microphone to record from." control={<Select width={190} value={cfg.inputDevice} options={deviceOptions} onChange={(v) => save({ inputDevice: v })} />} />
        <SettingRow title="Recognition"
          sub={noModel ? <>No voice model yet. <button type="button" class="lnk" onClick={openModels}>Set one up in Settings › Models</button></> : <>Currently using {p.choice}. Audio goes only to the provider you pick.</>}
          control={<Select width={210} value={cfg.provider} options={providerOptions} onChange={(v) => save({ provider: v })} />} />
        <SettingRow title="Language" sub="Used for recognition and replies. Automatic lets the model detect it." control={<Select width={210} value={cfg.language} options={LANGUAGES} onChange={(v) => save({ language: v })} />} />
        <SettingRow title="Spoken replies" sub={p.canSpeak ? "Read confirmations aloud." : "This browser has no speech synthesis."} control={<Toggle on={cfg.speakReplies} label="Spoken replies" disabled={!p.canSpeak} onChange={(v) => save({ speakReplies: v })} />} />
        <SettingRow title="Voice" sub="Used for spoken replies." control={<Select width={190} value={cfg.voice} options={voiceOptions} disabled={!p.canSpeak} onChange={(v) => save({ voice: v })} />} />
        <SettingRow title="Speaking rate" sub="1× is normal speed." control={
          <div class="rate">
            <Select width={110} value={String(RATES.includes(cfg.rate) ? cfg.rate : 1)} options={RATES.map((r) => ({ value: String(r), label: `${r}×` }))} disabled={!p.canSpeak} onChange={(v) => save({ rate: Number(v) })} />
            <Button size="sm" icon="play" disabled={!p.canSpeak} onClick={p.onTest}>Hear it</Button>
          </div>} />
      </div>
    </div>
  );
}
