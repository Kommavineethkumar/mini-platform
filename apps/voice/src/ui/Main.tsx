// Voice's own view: the same session the island shows, with more room (history, set-up, settings). It holds nothing itself: the session
// lives in the `session` view, reached through `voice.session`.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, BotAvatar, Button, Empty, Icon, IconButton, Kbd, LinkButton, Listbox, type ListboxOption, Pill, Select, SettingRow, Spinner, Toggle, inShell } from "@mini/kit";
import { detectPlatform, isDown, isUp, shortcutLabel } from "@mini/sdk/shortcut";
import type { VoiceSessionState } from "@mini/sdk/voice-session";
import { LANGUAGES, RATES, readSettings } from "../core/settings";
import { ON_DEVICE, chooseSpeaker, type Speaker, type SpeechProvider } from "../core/providers";
import { anyInstalling, packStatus, percent, type SpeechPack, type SpeechPacks } from "../core/installs";
import type { BotTarget } from "../core/handoff";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import { listInputs } from "../platform/mic";
import type { InputDevice } from "../platform/recorder";
import type { VoiceInfo } from "../platform/tts";
import { ShortcutRecorder } from "./Recorder";
import { useBots } from "./useBots";
import { useVoice, type VoiceView } from "./useVoice";
import { ClosingCountdown, HistoryList, StatusCard } from "./LiveBits";
import { keepView } from "../core/liveBits";

/** "Keep this": Notes' sheet with what was heard, as a transcript; nothing is saved until the person presses Save there. */
const keepInNotes = (heard: string) => {
  const view = keepView(heard);
  if (!view) return;
  try { mini.ui.openView(view); } catch { try { mini.ui.toastError("Notes could not be opened from here."); } catch { /* not hosted */ } }
};
const openModels = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });
const openAgent = async (latest = false) => {
  const conversationId = latest ? await mini.kv.get<string>("voice.lastConversation").catch(() => "") : "";
  mini.ui.openView({ app: "dev.mini.agent", view: "main", slot: "full-page", ...(conversationId ? { params: { conversationId } } : {}) });
};
/** The shell shows this view again (it was parked): a moment to read the bots again. */
const shellShown = (fn: () => void) => mini.on("visibility", (v) => { if (v !== false) fn(); });
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

type DebriefMod = {
  Debrief: typeof import("./Debrief").Debrief;
  createDebriefPlatform: typeof import("../platform/debrief-host").createDebriefPlatform;
};
let debriefModPromise: Promise<DebriefMod> | null = null;
const loadDebrief = () => debriefModPromise ??= Promise.all([
  import("./Debrief"),
  import("../platform/debrief-host"),
]).then(([d, h]) => ({ Debrief: d.Debrief, createDebriefPlatform: h.createDebriefPlatform }));

function LazyDebrief() {
  const [mod, setMod] = useState<DebriefMod | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void loadDebrief().then(
      (m) => { if (live) setMod(m); },
      (e: unknown) => { if (live) setErr(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, []);
  const platform = useMemo(() => (mod ? mod.createDebriefPlatform(mini) : null), [mod]);
  if (err) return <div class="vbody"><Banner tone="warn" role="alert">{err}</Banner></div>;
  if (!mod || !platform) return <div class="vbody"><div class="note" role="status"><Spinner size={14} /><span>Loading debrief…</span></div></div>;
  const DebriefView = mod.Debrief;
  return <DebriefView platform={platform} />;
}

export function Main({ host, settings }: { host: Host; settings: { current: VoiceSettings } }) {
  const v = useVoice();
  const [cfg, setCfg] = useState<VoiceSettings>(settings.current);
  const [section, setSection] = useState<"live" | "settings" | "debrief">("live");
  /** The setting the status card asked for, to bring into view when Settings opens. */
  const [focusRow, setFocusRow] = useState<"shortcut" | "provider" | null>(null);
  const { bots, target, setTarget, pictures } = useBots(host.platform, shellShown);
  const [agentOk, setAgentOk] = useState<boolean | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const saved = useRef(cfg);
  const pending = useRef<Partial<VoiceSettings>[]>([]);
  const saves = useRef<Promise<void>>(Promise.resolve());
  const showSettings = () => {
    const next = Object.assign({}, saved.current, ...pending.current);
    settings.current = next; setCfg(next);
  };
  const held = useRef(false);
  const platform = detectPlatform();
  const s = v.state;

  useEffect(() => {
    void host.refreshAgent().then(() => setAgentOk(host.agentInstalled() !== false));
    const offSettings = mini.on("settings", (raw) => { saved.current = readSettings(raw as Record<string, unknown>); showSettings(); });
    // The entry in the island asks to open Voice: this view is already open.
    const offOpen = mini.activities.onOpen(() => ({ ok: true }));
    return () => { offSettings(); offOpen(); };
  }, []);

  // The shortcut also works while this view has the keyboard (the shell cannot see keys inside a frame).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.repeat) return;
      if (e.key === "Escape" && s.phase !== "off") { e.preventDefault(); void v.call("end"); return; }
      if (typing(e.target) || !isDown(e, cfg.shortcut)) return;
      e.preventDefault(); held.current = true; void v.call("press", { source: "view" });
    };
    const up = (e: KeyboardEvent) => { if (held.current && isUp(e, cfg.shortcut)) { e.preventDefault(); held.current = false; void v.call("release"); } };
    const blur = () => { if (held.current) { held.current = false; void v.call("release"); } };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); };
  }, [cfg.shortcut, s.phase]);

  useEffect(() => { try { mini.ui?.setTitle?.(section === "settings" ? "Settings" : s.phase === "off" ? "Voice" : s.status || "Voice", "Voice"); } catch { /* the title is a nicety */ } }, [s.phase, s.status, section]);

  /** Saves one change; the promise says whether it was kept (the talk shortcut's Save waits for it, flow VOI-08). */
  const save = (patch: Partial<VoiceSettings>): Promise<boolean> => {
    pending.current.push(patch); showSettings(); setSaveErr(null);
    let kept = false;
    // Serialize local edits so each save completes before the next begins.
    saves.current = saves.current.then(async () => {
      try {
        const result = await mini.updateSettings(patch);
        saved.current = readSettings(result);
        kept = true;
      }
      catch (e) { setSaveErr((e as Error)?.message ?? "Could not save that."); }
      finally { pending.current = pending.current.filter((p) => p !== patch); showSettings(); }
    });
    return saves.current.then(() => kept);
  };

  return (
    <div class="voice mini-root" data-state={s.face} data-section={section}>
      {section !== "settings" && (
        <ModeNav section={section} onSection={setSection} />
      )}
      {section === "debrief" ? <LazyDebrief /> : section === "live"
        ? <Live v={v} cfg={cfg} platform={platform} agentOk={agentOk} bots={bots} pictures={pictures} target={target} onTarget={(id) => { setTarget(id); void mini.kv.set("voice.target", id).catch(() => mini.ui.toastError("Could not save the voice target.")); }} onSettings={(row) => { setFocusRow(row ?? null); setSection("settings"); }} />
        : <SettingsView v={v} host={host} cfg={cfg} save={save} err={saveErr} focus={focusRow} onDone={() => { setFocusRow(null); setSection("live"); }} />}
    </div>
  );
}

/** Talk to Mini / Team debrief: the chosen one is announced as pressed (Button's prop is `pressed`; an `aria-pressed` prop is dropped). */
export function ModeNav({ section, onSection }: { section: "live" | "settings" | "debrief"; onSection: (s: "live" | "debrief") => void }) {
  return (
    <nav class="seg" aria-label="Voice mode">
      <Button kind={section === "live" ? "primary" : "ghost"} pressed={section === "live"} onClick={() => onSection("live")}>Talk to Mini</Button>
      <Button kind={section === "debrief" ? "primary" : "ghost"} pressed={section === "debrief"} onClick={() => onSection("debrief")}>Team debrief</Button>
    </nav>
  );
}

// ------------------------------------------------------------------ live

const METER_BARS = 32;
const METER_SLOTS = Array.from({ length: METER_BARS }, (_, i) => i);

function Meter({ level, on }: { level: VoiceView["level"]; on: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const valuesRef = useRef<Float32Array>(new Float32Array(METER_BARS));
  const headRef = useRef(0);
  useEffect(() => {
    const host = hostRef.current;
    const vals = valuesRef.current;
    const paint = (latest: number) => {
      if (!host) return;
      host.setAttribute("aria-valuenow", String(Math.round(latest * 100)));
      const spans = host.children;
      const head = headRef.current;
      for (let i = 0; i < METER_BARS && i < spans.length; i++) {
        const v = vals[(head + i) % METER_BARS] ?? 0;
        (spans[i] as HTMLElement).style.height = `${Math.max(3, Math.round(v * 34))}px`;
      }
    };
    if (!on) {
      vals.fill(0);
      headRef.current = 0;
      paint(0);
      return;
    }
    let raf = 0, last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 50) return;
      last = t;
      const cur = level.current;
      vals[headRef.current] = cur;
      headRef.current = (headRef.current + 1) % METER_BARS;
      paint(cur);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on, level]);
  return (
    <div ref={hostRef} class="bars" role="meter" aria-label="Input level" data-mini-region="talk/level" data-mini-region-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
      {METER_SLOTS.map((i) => <span key={i} style={{ height: "3px", opacity: 0.35 + 0.65 * (i / METER_BARS) }} />)}
    </div>
  );
}

function Orb({ kind, onClick, label, pressed, children }: { kind: "idle" | "on" | "ink" | "busy"; onClick?: () => void; label: string; pressed?: boolean; children?: preact.ComponentChildren }) {
  return <button type="button" class={`orb ${kind}`} aria-label={label} aria-pressed={pressed} onClick={onClick}>{children}</button>;
}

function AgentPill({ status }: { status: string | null }) {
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

export function TargetSelector({ bots, target, onTarget, pictures }: { bots: BotTarget[]; target: string; onTarget: (id: string) => void; pictures?: Record<string, string> }) {
  // The default Agent is no bot, so its row has no face. A bot row has only its name: it has no tagline or state to show.
  const options: ListboxOption[] = [
    { value: "", label: "Default Agent" },
    ...bots.map((b) => ({ value: b.id, label: b.title, lead: <BotAvatar seed={b.look?.seed ?? b.id} hue={b.look?.hue} glyph={b.look?.glyph} src={pictures?.[b.id]} size="sm" /> })),
  ];
  return <Listbox label="Target" value={target} options={options} onChange={onTarget} />;
}

function Live({ v, cfg, platform, agentOk, bots, pictures, target, onTarget, onSettings }: { v: VoiceView; cfg: VoiceSettings; platform: ReturnType<typeof detectPlatform>; agentOk: boolean | null; bots: BotTarget[]; pictures: Record<string, string>; target: string; onTarget: (id: string) => void; onSettings: (row?: "shortcut" | "provider") => void }) {
  const s = v.state;
  const label = shortcutLabel(cfg.shortcut, platform);
  const down = v.status.state === "down";
  const idle = s.phase === "off";
  const setup = idle && s.engineLabel === "No voice model";

  if (down) {
    const why: Record<string, string> = { no_provider: "Voice is starting.", timeout: "Voice is not answering. Trying again.", crashed: "Voice stopped. Trying again.", stopped: "Voice stopped. Trying again.", disabled: "Voice is turned off.", incompatible: "This view needs a newer version of Voice.", refused: "Voice did not accept this view." };
    return <div class="vbody"><div class="caprow">{inShell() ? <span /> : <div class="cap">Voice</div>}<IconButton icon="gear" label="Voice settings" onClick={() => onSettings()} /></div><div class="note" role="status"><Spinner size={14} /><span>{why[v.status.reason ?? "no_provider"] ?? "Voice is not available."}</span></div></div>;
  }

  return (
    <div class="vbody">
      {idle && agentOk === false && (
        <Banner tone="warn" role="status" action={<Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "library" })}>Open Library</Button>}>The Agent app is not installed, so there is nobody to hand your words to.</Banner>
      )}
      {!s.shortcut.supported && (
        <Banner tone="warn" role="status">{s.shortcut.reason || "System-wide shortcuts do not work in this session."} The shortcut works while Mini is the active window.</Banner>
      )}

      <div class="caprow">
        <div class="cap">{idle ? (setup ? "Set up" : "Ready") : s.status}</div>
        <IconButton icon="gear" label="Voice settings" onClick={() => onSettings()} />
      </div>

      <TargetSelector bots={bots} pictures={pictures} target={target} onTarget={onTarget} />
      {setup ? <SetupCard /> : <StatusCard s={s} shortcut={label} onSettings={onSettings} />}
      {!idle && s.phase !== "error" && <ClosingCountdown closesAt={s.closesAt} call={v.call} />}

      {idle && !setup && (
        <section class="vcard" aria-live="polite" data-mini-region="talk" data-mini-region-label="Talk card">
          <div class="rowflex">
            <Orb kind="idle" label="Start talking" onClick={() => void v.call("start", { source: "home" })}><Icon name="mic" size={22} /></Orb>
            <div class="grow">
              <div class="title">Tap to talk</div>
              <div class="sub">or hold <Kbd>{label}</Kbd> and let go to send. {s.engineLabel ? `Using ${s.engineLabel}.` : ""}</div>
            </div>
          </div>
        </section>
      )}

      {!idle && s.phase !== "error" && (
        <section class={`vcard ${s.phase === "listening" ? "live" : ""}`} aria-live="polite" data-mini-region="talk" data-mini-region-label="Talk card">
          <div class="rowflex">
            <Orb kind={s.phase === "listening" ? "on" : s.speaking ? "ink" : "busy"} pressed={s.phase === "listening"} label={s.phase === "listening" ? "Stop listening and send" : "Talk"} onClick={() => void v.call("orb")}>
              {s.phase === "thinking" ? <Spinner size={20} /> : <Icon name={s.speaking ? "speaker" : "mic"} size={22} />}
            </Orb>
            <div class="grow">
              <div class="state-line">{s.status}</div>
              {s.phase === "listening" ? <Meter level={v.level} on /> : <div class="sub">{s.engineLabel}</div>}
            </div>
            <Button size="sm" onClick={() => void v.call("mute")}>{s.muteLabel}</Button>
            <Button size="sm" icon="stop" onClick={() => void v.call("done")}>{s.phase === "listening" ? "Send" : "End"}</Button>
          </div>
          <p class={s.soft ? "quote faint" : "quote"} aria-live="polite" data-mini-region="talk/words" data-mini-region-label="Words heard and spoken">{s.phase === "listening" && s.interim ? <>“{s.interim}”</> : s.text}</p>
          {s.phase === "thinking" && s.heard && <p class="said">“{s.heard}”</p>}
          {s.phase === "answering" && <Button size="sm" onClick={() => void openAgent(true)}>Open in Agent</Button>}
          <div class="hints"><span><Kbd>{label}</Kbd> hold to talk</span><span><Kbd>esc</Kbd> ends</span></div>
        </section>
      )}

      {s.phase === "error" && s.error && (
        s.error.kind === "setup" ? <SetupCard /> : (
          <section class="vcard err" role="alert">
            <div class="rowflex">
              <span class="orb bad" aria-hidden="true"><Icon name="warn" size={20} /></span>
              <div class="grow"><div class="title">{s.status}</div><div class="sub">{s.error.message}</div></div>
            </div>
            <ErrorSteps steps={s.error.steps} />
            <div class="btns">
              <Button size="sm" kind="primary" icon={s.error.kind === "mic_grant" ? "mic" : "refresh"} onClick={() => void v.call("retry")}>{s.error.kind === "mic_grant" ? "Allow Microphone" : "Try again"}</Button>
              {s.error.kind === "mic_missing" && <Button size="sm" icon="gear" onClick={() => { void v.call("end"); onSettings(); }}>Choose input device</Button>}
              {s.error.kind === "transcribe" && <Button size="sm" icon="gear" onClick={openModels}>Models</Button>}
              <Button size="sm" kind="ghost" onClick={() => void v.call("end")}>Dismiss</Button>
            </div>
          </section>
        )
      )}

      <HistoryList s={s} call={v.call} pill={(agent) => <AgentPill status={agent} />} onOpenAgent={() => void openAgent()} onKeep={keepInNotes} />
    </div>
  );
}

/** VOI-05: the exact steps to allow or find the microphone, in order (Mini has no way to open the system's settings for the person). */
export function ErrorSteps({ steps }: { steps?: readonly string[] }) {
  if (!steps?.length) return null;
  return <ol class="err-steps" aria-label="What to do">{steps.map((t) => <li key={t}>{t}</li>)}</ol>;
}

// ------------------------------------------------------------------ settings

function PackRow({ p, act }: { p: SpeechPack; act: (op: "install" | "cancel" | "remove", id: string) => void }) {
  const n = p.state === "installing" ? percent(p) : null;
  return (
    <li class="pack">
      <div class="pack-text">
        <strong>{p.role === "transcribe" ? "Speech to text" : "Voice"} · {p.name}</strong>
        <span class="muted">{p.detail}</span>
        <span class={p.state === "failed" ? "pack-status bad" : "pack-status"} role="status">{packStatus(p)}</span>
        {p.state === "installing" && <progress class="pack-bar" max={100} {...(n === null ? {} : { value: n })} aria-label={`Downloading ${p.name}`} />}
        {p.notice && p.state !== "unsupported" && <span class="muted pack-notice">{p.notice}</span>}
      </div>
      {p.state === "installing" ? <Button size="sm" kind="ghost" onClick={() => act("cancel", p.id)}>Cancel</Button>
        : p.state === "installed" ? <Button size="sm" kind="ghost" onClick={() => act("remove", p.id)}>Remove</Button>
        : p.state === "unsupported" ? null
        : <Button size="sm" onClick={() => act("install", p.id)}>{p.state === "failed" ? "Try again" : "Install"}</Button>}
    </li>
  );
}

function SettingsView({ v, host, cfg, save, err, focus, onDone }: { v: VoiceView; host: Host; cfg: VoiceSettings; save: (p: Partial<VoiceSettings>) => Promise<boolean>; err: string | null; focus?: "shortcut" | "provider" | null; onDone: () => void }) {
  // Opened from the status card's Change link: bring that setting into view and put the keyboard on its control.
  useEffect(() => {
    if (!focus) return;
    const row = document.querySelector<HTMLElement>(`[data-voice-row="${focus}"]`);
    row?.scrollIntoView?.({ block: "center" });
    row?.querySelector<HTMLElement>("button, select, input, [tabindex]")?.focus();
  }, [focus]);
  const [providers, setProviders] = useState<SpeechProvider[]>([]);
  const [inputs, setInputs] = useState<InputDevice[]>([]);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [speakerList, setSpeakerList] = useState<Speaker[]>([]);
  const tts = host.platform.tts;
  const speaker = chooseSpeaker(cfg, speakerList, host.browserVoice);
  const canSpeak = !!tts && speaker.engine !== "none";
  const ownVoice = speaker.engine === "server";
  const [packs, setPacks] = useState<SpeechPacks | null>(null);
  const [packErr, setPackErr] = useState<string | null>(null);
  const loadSpeech = () => host.speech().then((c) => { setProviders(c.listeners); setSpeakerList(c.speakers); }).catch(() => { setProviders([]); setSpeakerList([]); });
  const installing = !!packs && anyInstalling(packs);
  const installedCount = packs ? packs.items.filter((p) => p.state === "installed").length : 0;
  // While something downloads, ask again every second for its progress (paused while hidden).
  useEffect(() => {
    if (!installing) return;
    // Frame active = the shell shows it and the document is visible; becoming active again reads once at once.
    return mini.activeInterval(() => { void host.packs().then(setPacks).catch(() => {}); }, 1000, { resume: "always" });
  }, [installing]);
  // A model that arrived or went away changes what the two pickers below can offer.
  useEffect(() => { void loadSpeech(); }, [installedCount]);
  const packDo = (op: "install" | "cancel" | "remove", id: string) => {
    setPackErr(null);
    void host.pack(op, id).then(setPacks).catch((e: unknown) => setPackErr(e instanceof Error && e.message ? e.message : "That did not work. Try again."));
  };
  useEffect(() => {
    void listInputs().then(setInputs);
    void host.packs().then(setPacks).catch(() => setPacks(null));
    const off = tts?.onVoices(() => setVoices(tts.voices()));
    if (tts) setVoices(tts.voices());
    return () => off?.();
  }, []);
  const providerOptions = useMemo(() => {
    const o = [{ value: "", label: "Automatic" }, ...providers.map((x) => ({ value: x.id, label: `${x.kind === ON_DEVICE ? "On this device" : x.id} · ${x.model}` }))];
    if (host.platform.webSpeech) o.push({ value: "browser", label: "Browser speech recognition" });
    if (cfg.provider && !o.some((x) => x.value === cfg.provider)) o.push({ value: cfg.provider, label: `${cfg.provider} (not found)` });
    return o;
  }, [providers, cfg.provider]);
  const deviceOptions = useMemo(() => {
    const o = [{ value: "", label: "System default" }, ...inputs.map((d) => ({ value: d.id, label: d.label }))];
    if (cfg.inputDevice && !o.some((x) => x.value === cfg.inputDevice)) o.push({ value: cfg.inputDevice, label: "Unplugged device" });
    return o;
  }, [inputs, cfg.inputDevice]);
  const speakerOptions = useMemo(() => {
    const o = [{ value: "", label: host.browserVoice ? "Browser voice" : "Automatic" }, ...speakerList.map((x) => ({ value: x.id, label: `${x.kind === ON_DEVICE ? "On this device" : x.id} · ${x.model}` }))];
    if (cfg.speakProvider && !o.some((x) => x.value === cfg.speakProvider)) o.push({ value: cfg.speakProvider, label: `${cfg.speakProvider} (not found)` });
    return o;
  }, [speakerList, cfg.speakProvider]);
  const voiceOptions = useMemo(() => [{ value: "", label: "Default voice" }, ...voices.map((x) => ({ value: x.name, label: `${x.name} · ${x.lang}` })), ...(cfg.voice && !voices.some((x) => x.name === cfg.voice) ? [{ value: cfg.voice, label: `${cfg.voice} (not installed)` }] : [])], [voices, cfg.voice]);
  const sc = v.state.shortcut;

  return (
    <div class="vbody settings">
      <div class="caprow"><h2 class="h2">{inShell() ? "Settings" : "Voice"}</h2><Button size="sm" kind="ghost" icon="left" onClick={onDone}>Done</Button></div>
      <p class="muted lead">Talk to Mini and hear confirmations.</p>
      {err && <Banner tone="warn" role="alert">{err}</Banner>}
      <div>
        <div data-voice-row="shortcut">
          <SettingRow first title="Talk shortcut" sub="Hold to talk, let go to send. A quick press keeps listening. Works wherever Mini has the keyboard; on the desktop it works from other apps too."
            control={<ShortcutRecorder value={cfg.shortcut} onChange={(shortcut) => save({ shortcut })} />} />
        </div>
        {!sc.supported && <Banner tone="warn" role="status">{sc.reason || "System-wide shortcuts do not work in this session."} The shortcut works while Mini is the active window.</Banner>}
        <SettingRow title="When a session starts" sub="Listen at once, or wait until you tap the orb." control={<Select label="When a session starts" width={150} value={cfg.wake} options={[{ value: "listen", label: "Listen at once" }, { value: "tap", label: "Wait for a tap" }]} onChange={(x) => save({ wake: x as VoiceSettings["wake"] })} />} />
        <SettingRow title="After Mini answers" sub="Close, or keep listening for a follow-up." control={<Select label="After Mini answers" width={150} value={cfg.afterReply} options={[{ value: "close", label: "Close" }, { value: "listen", label: "Keep listening" }]} onChange={(x) => save({ afterReply: x as VoiceSettings["afterReply"] })} />} />
        <SettingRow title="Send after I stop talking" sub="Send what you said after two seconds of silence." control={<Toggle on={cfg.autoSend} label="Send after I stop talking" onChange={(x) => save({ autoSend: x })} />} />
        <SettingRow title="Input device" sub="Microphone to record from." control={<Select label="Input device" width={190} value={cfg.inputDevice} options={deviceOptions} onChange={(x) => save({ inputDevice: x })} />} />
        <div data-voice-row="provider">
          <SettingRow title="Speech recognition"
            sub={providers.length === 0 ? <>No voice model yet. <LinkButton size="inline" onClick={openModels}>Set one up in Settings › Models</LinkButton></> : <>Currently using {v.state.engineLabel || "automatic"}. Audio goes only to the provider you pick.</>}
            control={<Select label="Speech recognition" width={210} value={cfg.provider} options={providerOptions} onChange={(x) => save({ provider: x })} />} />
        </div>
        {packs && packs.items.length > 0 && (
          <section class="packs" aria-label="Speech on this device">
            <h3 class="packs-h">Speech on this device</h3>
            <p class="muted">Download a model and your voice never leaves this computer. Nothing else to set up.</p>
            {packErr && <Banner tone="warn" role="alert">{packErr}</Banner>}
            <ul class="packlist">{packs.items.map((p) => <PackRow key={p.id} p={p} act={packDo} />)}</ul>
          </section>
        )}
        <SettingRow title="Language" sub="Used for recognition and replies. Automatic lets the model detect it." control={<Select label="Language" width={210} value={cfg.language} options={LANGUAGES} onChange={(x) => save({ language: x })} />} />
        <SettingRow title="Ignore noise and echo" sub="Learn the room's noise and skip Mini's own voice, so a fan or the speakers do not count as you talking." control={<Toggle on={cfg.noiseGate} label="Ignore noise and echo" onChange={(x) => save({ noiseGate: x })} />} />
        <SettingRow title="Say what it is doing" sub="A short “On it.” while the agent works." control={<Toggle on={cfg.narrate} label="Say what it is doing" disabled={!canSpeak || !cfg.speakReplies} onChange={(x) => save({ narrate: x })} />} />
        {cfg.labsNarrateSteps && (
          <SettingRow title="How much to say" sub={ownVoice ? <>Labs. Each step's title is sent as text to {speaker.label} to be spoken.</> : "Labs. One line when your words go to the Agent, or a short line for each step it takes."}
            control={<Select label="How much to say" width={150} value={cfg.narration} disabled={!canSpeak || !cfg.speakReplies || !cfg.narrate} options={[{ value: "line", label: "One line" }, { value: "steps", label: "Each step" }]} onChange={(x) => save({ narration: x === "steps" ? "steps" : "line" })} />} />
        )}
        <SettingRow title="Speak replies" sub={canSpeak ? "Read confirmations aloud." : <>This browser has no voice of its own. <LinkButton size="inline" onClick={openModels}>Add a text-to-speech model in Settings › Models</LinkButton></>} control={<Toggle on={cfg.speakReplies} label="Speak replies" disabled={!canSpeak} onChange={(x) => save({ speakReplies: x })} />} />
        <SettingRow title="Speak with"
          sub={ownVoice ? <>Replies are sent as text to {speaker.label} and come back as audio.</> : "The browser's voice works offline. A provider with a text-to-speech model can speak instead."}
          control={<Select label="Speak with" width={210} value={cfg.speakProvider} options={speakerOptions} disabled={!tts} onChange={(x) => save({ speakProvider: x })} />} />
        <SettingRow title="Voice" sub={ownVoice ? "Set on the provider in Settings › Models." : "Used for spoken replies."} control={<Select label="Voice" width={190} value={cfg.voice} options={voiceOptions} disabled={!canSpeak || ownVoice} onChange={(x) => save({ voice: x })} />} />
        <SettingRow title="Speaking rate" sub="1× is normal speed." control={
          <div class="rate">
            <Select label="Speaking rate" width={110} value={String(RATES.includes(cfg.rate) ? cfg.rate : 1)} options={RATES.map((r) => ({ value: String(r), label: `${r}×` }))} disabled={!canSpeak} onChange={(x) => save({ rate: Number(x) })} />
            <Button size="sm" icon="play" disabled={!canSpeak} onClick={() => tts?.speak("This is how Mini will sound.", { voice: cfg.voice, rate: cfg.rate, lang: cfg.language || undefined, provider: speaker.provider }, () => {})}>Hear it</Button>
          </div>} />
      </div>
    </div>
  );
}
