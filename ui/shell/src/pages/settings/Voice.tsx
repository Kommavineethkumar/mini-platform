// Voice: talk to Mini. These are the Voice app's own settings (apps/voice), shown here so every setting lives in one place; the app
// hears a change at once (the host pushes saved settings to it), and Voice's own view shows the same values.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Kbd, ProgressLine, Select, Toggle } from "@mini/kit";
import { DEFAULT_SHORTCUT, detectPlatform, isDown, judge, platformLabels, recordKey, savedShortcutLine, serialize, shortcutLabel } from "@mini/sdk/shortcut";
import { api } from "../../api/client";
import { labHyper } from "../../state/labs";
import { recordingChord, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { checkChord, chordFromEvent, formatChord } from "../../state/shortcutsModel";
import { useKeyNames } from "../commands/KeyPick";
import { launchable } from "../../state/store";
import { listInputs, openLevelMeter } from "../../frame/micCapture";
import { useAction, useLoad } from "../common/hooks";
import { Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { AppMissing } from "./AppMissing";
import { MoreOptions, Room, Setting, SettingGroup, SectionHead } from "./SettingsUi";
import { engineOptions, mergeVoiceSettings, readVoicePrefs, VOICE_APP_ID, VOICE_RATES, type VoicePrefs } from "./voiceModel";
import { HEARD_NEEDS_LOCAL, MIC_TEST_KEPT, MIC_TEST_MS, MIC_TEST_TICK_MS, levelPercent, localRecognizer, micError, micTestLanguage, smoothLevel, type LocalRecognizer } from "./micTestModel";

/** What else has the pressed keys, in a sentence: the talk shortcut is heard first, so that one would stop working. */
export function takenBy(e: KeyboardEvent, nameOf: (cmd: string) => string): string | undefined {
  const chord = chordFromEvent(e, shortcutOs, false);
  if (!chord) return undefined;
  const c = checkChord(chord, "", "key", shortcutPrefs.peek().overrides, { os: shortcutOs, hyper: labHyper.peek() });
  if (c.kind === "reserved") return `${formatChord(c.chord, shortcutOs)} belongs to ${c.owner}. ${c.note} Press another.`;
  return c.kind === "taken" ? `${formatChord(c.chord, shortcutOs)} is the key for ${nameOf(c.by.cmd)}. Press another.` : undefined;
}

const SAMPLE = "This is how Mini will sound.";

/** One cap per key, as every other shortcut in Settings is drawn; a Mac writes its keys as one run of signs. */
const keyCaps = (label: string, platform: string) => (platform === "mac" ? [label] : label.split("+")).map((k) => <Kbd key={k}>{k}</Kbd>);

/**
 * Records a shortcut: press the keys you want, then the key itself (the physical key, so it does not move with the layout). Flow
 * VOI-08 (settings.html#flow=VOI-08): the new chord is not kept on the key press; it shows how macOS, Windows and Linux say it, and
 * Save keeps it (`onSave` resolves true once it is saved, and the page says how to try it). Cancel or Esc keeps the old one.
 */
export function ShortcutField({ value, onSave, onReset }: { value: string; onSave: (v: string) => Promise<boolean>; onReset: () => void }) {
  const platform = detectPlatform();
  const names = useKeyNames(), nameOf = useRef(names);
  nameOf.current = names;
  const [rec, setRec] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const box = useRef<HTMLDivElement>(null);
  // No key runs anything while one is recorded: the shortcut in use now would start Voice under it.
  useEffect(() => { recordingChord.value = rec; }, [rec]);
  useEffect(() => () => { recordingChord.value = false; }, []);
  useEffect(() => {
    if (!rec) return;
    const stop = () => { setRec(false); setNote(""); };
    // Leaving the row ends it, by Tab or by a press somewhere else, so what is typed there is typed.
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node | null)) stop(); };
    const down = (e: KeyboardEvent) => {
      if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) { stop(); return; }
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) { stop(); return; }
      const p = recordKey(e);
      if (!p) return;
      const v = judge(p, platform);
      if (!v.ok) { setNote(v.reason); return; }
      const taken = isDown(e, value) || isDown(e, DEFAULT_SHORTCUT) ? undefined : takenBy(e, nameOf.current);
      if (taken) { setNote(taken); return; }
      setNote(v.warn ?? "");
      setRec(false);
      setDraft(serialize(p));
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("pointerdown", away, true);
    return () => { window.removeEventListener("keydown", down, true); window.removeEventListener("pointerdown", away, true); };
  }, [rec, value]);
  const cancel = () => { setDraft(null); setNote(""); };
  // Esc while a new chord waits for Save keeps the old one, as Cancel does.
  useEffect(() => {
    if (!draft) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); setDraft(null); setNote(""); } };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [draft]);
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try { if (await onSave(draft)) { setDraft(null); setNote(""); } } finally { setBusy(false); }
  };
  const reads = draft ? platformLabels(draft) : null;
  return (
    <div ref={box} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" }}>
      {rec ? <span class="muted" role="status" aria-live="polite">Press the keys… Esc cancels</span> : <span style={{ display: "inline-flex", gap: "var(--sp-05)" }}>{keyCaps(shortcutLabel(draft ?? value, platform), platform)}</span>}
      {draft ? (
        <>
          <Button size="sm" kind="primary" disabled={busy} onClick={() => void save()}>Save</Button>
          <Button size="sm" kind="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
        </>
      ) : (
        <>
          <Button size="sm" onClick={() => { setNote(""); setRec((r) => !r); }}>{rec ? "Cancel" : "Change"}</Button>
          {value !== DEFAULT_SHORTCUT && !rec && <Button size="sm" kind="ghost" onClick={() => { setNote(""); onReset(); }}>Reset</Button>}
        </>
      )}
      <Room shows={reads ? "reads" : ""}>{reads && (
        <fieldset aria-label="How each platform says it" style={{ flexBasis: "100%", border: 0, margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--sp-1)" }}>
          <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>How each platform says it. Save keeps these keys; your old shortcut stays until then.</span>
          {reads.map((r) => <span key={r.platform} style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)" }}><span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{r.name}</span><Kbd>{r.label}</Kbd></span>)}
        </fieldset>
      )}</Room>
      {note && <span class="muted" role="status" style={{ flexBasis: "100%", textAlign: "right", fontSize: "var(--fs-sm)" }}>{note}</span>}
    </div>
  );
}

export interface MicTestDeps {
  /** Opens a level meter on the device ("" is the system default); `level()` is the RMS, 0..1. Records nothing. */
  openLevel: (deviceId: string) => Promise<{ level(): number; stop(): void }>;
  /** A recognizer that runs on this device, or null (then no heard text is shown). */
  recognizer: (lang: string) => Promise<LocalRecognizer | null>;
}
export const realMicTestDeps: MicTestDeps = {
  openLevel: openLevelMeter,
  recognizer: (lang) => localRecognizer(typeof window === "undefined" ? undefined : window, lang),
};

/**
 * SET-19: Test the microphone. A level meter from the local mic stream and, only where the window can recognise speech on this
 * device, what Mini heard. Stops by itself after MIC_TEST_MS; leaving the page stops it too. Nothing is recorded or sent.
 */
export function MicTest({ deviceId, lang, deps = realMicTestDeps }: { deviceId: string; lang: string; deps?: MicTestDeps }) {
  const [on, setOn] = useState(false);
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState("");
  const [local, setLocal] = useState<boolean | undefined>();
  const [error, setError] = useState("");
  const stopRef = useRef<() => void>(() => {});
  useEffect(() => () => stopRef.current(), []);
  const stop = () => { stopRef.current(); stopRef.current = () => {}; setOn(false); setLevel(0); };
  const start = async () => {
    setError(""); setHeard(""); setLevel(0);
    let meter: { level(): number; stop(): void };
    try { meter = await deps.openLevel(deviceId); } catch (e) { setError(micError(e)); return; }
    let rec: LocalRecognizer | null = null;
    try { rec = await deps.recognizer(lang); } catch { rec = null; }
    setLocal(!!rec);
    let shown = 0;
    const tick = setInterval(() => { shown = smoothLevel(shown, levelPercent(meter.level())); setLevel(shown); }, MIC_TEST_TICK_MS);
    const done = setTimeout(() => stop(), MIC_TEST_MS);
    stopRef.current = () => { clearInterval(tick); clearTimeout(done); meter.stop(); rec?.stop(); };
    rec?.start(setHeard);
    setOn(true);
  };
  return (
    <>
      <Setting id="voice-test" title="Test the microphone" sub={on ? "Say something. The bar moves with your voice." : "Check the input device before you talk to Mini."}
        help={MIC_TEST_KEPT}
        control={<Button icon={on ? "stop" : "mic"} onClick={() => (on ? stop() : void start())}>{on ? "Stop test" : "Test"}</Button>} />
      <Room shows={on || error || heard ? "test" : ""}>{(on || error || heard) && (
        <div data-mic-test="" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", padding: "0 0 var(--sp-3)" }}>
          {on && <ProgressLine value={level / 100} label="Microphone level" />}
          {local && (on || heard) ? (
            <div role="status" aria-live="polite" style={{ fontSize: "var(--fs-body)" }}>
              <span class="muted">Heard: </span>{heard ? <b data-heard="">“{heard}”</b> : <span class="muted">nothing yet</span>}
            </div>
          ) : on && local === false ? <div class="muted" role="note" style={{ fontSize: "var(--fs-sm)" }}>{HEARD_NEEDS_LOCAL}</div> : null}
          {error && <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{error}</div>}
        </div>
      )}</Room>
    </>
  );
}

export function VoiceSettings(props: PageProps) {
  const installed = launchable.value.some((a) => a.id === VOICE_APP_ID);
  const load = useLoad(() => (installed ? api.settings(VOICE_APP_ID) : Promise.resolve({} as Record<string, unknown>)), [installed]);
  const providers = useLoad(() => api.providers().catch(() => null), []);
  const act = useAction();
  const [inputs, setInputs] = useState<{ id: string; label: string }[]>([]);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  useEffect(() => {
    void listInputs().then((l) => setInputs(l.map((d, i) => ({ id: d.id, label: d.label || `Microphone ${i + 1}` })))).catch(() => {});
    if (!synth) return;
    const read = () => setVoices(synth.getVoices());
    read();
    synth.addEventListener?.("voiceschanged", read);
    return () => synth.removeEventListener?.("voiceschanged", read);
  }, []);
  const prefs = readVoicePrefs(load.data);
  const write = (patch: Partial<VoicePrefs>) => act.run(async () => {
    // Read the app's latest settings first, so a change made in Voice's own view meanwhile is not lost.
    const cur = await api.settings(VOICE_APP_ID).catch(() => load.data ?? {});
    const next = mergeVoiceSettings(cur, patch);
    await api.saveSettings(VOICE_APP_ID, next);
    load.set(next);
    return true as const;
  });
  const save = (patch: Partial<VoicePrefs>) => void write(patch);
  /** Flow VOI-08: Save on a new talk shortcut, then the line that says how to try it. A failed save says why below and keeps it offered. */
  const saveShortcut = async (shortcut: string) => {
    if (shortcut !== prefs.shortcut && (await write({ shortcut })) !== true) return false;
    props.toast(savedShortcutLine(shortcut));
    return true;
  };
  const preview = () => {
    if (!synth) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(SAMPLE);
    const v = voices.find((x) => x.name === prefs.voice);
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = prefs.rate;
    synth.speak(u);
  };
  const canSpeak = !!synth;
  const inputOptions = [{ value: "", label: "System default" }, ...inputs.map((d) => ({ value: d.id, label: d.label })), ...(prefs.inputDevice && !inputs.some((d) => d.id === prefs.inputDevice) ? [{ value: prefs.inputDevice, label: "Unplugged device" }] : [])];
  const voiceOptions = [{ value: "", label: "Default voice" }, ...voices.map((v) => ({ value: v.name, label: `${v.name} · ${v.lang}` })), ...(prefs.voice && !voices.some((v) => v.name === prefs.voice) ? [{ value: prefs.voice, label: `${prefs.voice} (not installed)` }] : [])];
  // "More options" opens by itself once a row inside it differs from its default (voiceModel.ts readVoicePrefs).
  const moreSet = !prefs.noiseGate || prefs.wake !== "listen" || prefs.afterReply !== "close";

  if (!installed) {
    return (
      <>
        <SectionHead title="Voice" sub="Talk to Mini and hear it answer." />
        <SettingGroup>
          <AppMissing id="voice-install" appId={VOICE_APP_ID} name="Voice" to="talk to Mini" primary navigate={props.navigate} />
        </SettingGroup>
      </>
    );
  }
  if (load.loading && !load.data) return <><SectionHead title="Voice" sub="Talk to Mini and hear it answer." /><Loading rows={3} /></>;
  return (
    <>
      <SectionHead title="Voice" sub="Talk to Mini and hear it answer." />
      <SettingGroup title="Listening">
        <Setting id="voice-shortcut" title="Talk shortcut" sub="Hold to talk, let go to send." help="A quick press keeps listening. It works wherever Mini has the keyboard; on the desktop it works from other apps too."
          control={<ShortcutField value={prefs.shortcut} onSave={saveShortcut} onReset={() => save({ shortcut: DEFAULT_SHORTCUT })} />} />
        <Setting id="voice-input" title="Input device" sub="The microphone to record from."
          control={<Select ariaLabel="Input device" width={220} value={prefs.inputDevice} options={inputOptions} onChange={(inputDevice) => save({ inputDevice })} />} />
        <MicTest deviceId={prefs.inputDevice} lang={micTestLanguage(load.data, typeof navigator === "undefined" ? undefined : navigator.language)} />
        <Setting id="voice-engine" title="Speech recognition" sub="Who turns your voice into words." help="Automatic picks a speech model from Settings › Agent › Models, else the browser's own recognition. Audio goes only to the provider you pick."
          control={<Select ariaLabel="Speech recognition" width={220} value={prefs.provider} options={engineOptions(providers.data, prefs.provider)} onChange={(provider) => save({ provider })} />} />
        <Setting id="voice-autosend" title="Send after I stop talking" sub="Sends after two seconds of silence."
          control={<Toggle label="Send after I stop talking" on={prefs.autoSend} onChange={(autoSend) => save({ autoSend })} />} />
      </SettingGroup>
      <SettingGroup title="Speaking">
        <Setting id="voice-speak" title="Speak replies" sub={canSpeak ? "Read confirmations and answers aloud." : "This computer has no voice that Mini can use, so it can't read aloud."}
          control={<Toggle label="Speak replies" on={prefs.speakReplies} disabled={!canSpeak} onChange={(speakReplies) => save({ speakReplies })} />} />
        <Setting id="voice-voice" title="Voice" sub="The voice Mini speaks with."
          control={<Select ariaLabel="Voice" width={220} value={prefs.voice} options={voiceOptions} disabled={!canSpeak} onChange={(voice) => save({ voice })} />} />
        <Setting id="voice-rate" title="Speaking rate" sub="1× is normal speed."
          control={<div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
            <Select ariaLabel="Speaking rate" width={100} value={String(VOICE_RATES.includes(prefs.rate) ? prefs.rate : 1)} options={VOICE_RATES.map((r) => ({ value: String(r), label: `${r}×` }))} disabled={!canSpeak} onChange={(r) => save({ rate: Number(r) })} />
            <Button size="sm" icon="play" disabled={!canSpeak} onClick={preview}>Preview</Button>
          </div>} />
        <Setting id="voice-narrate" title="Say what it is doing" sub="A short “On it.” while the agent works."
          control={<Toggle label="Say what it is doing" on={prefs.narrate} disabled={!canSpeak || !prefs.speakReplies} onChange={(narrate) => save({ narrate })} />} />
        {prefs.labsNarrateSteps && (
          <Setting id="voice-narration" title="How much to say" sub="Labs. One line, or a short line for each step the Agent takes."
            control={<Select ariaLabel="How much to say" width={220} value={prefs.narration} options={[{ value: "line", label: "One line" }, { value: "steps", label: "Each step" }]} disabled={!canSpeak || !prefs.speakReplies || !prefs.narrate} onChange={(n) => save({ narration: n === "steps" ? "steps" : "line" })} />} />
        )}
      </SettingGroup>
      {/* Simple first (docs/dev/SIMPLE_FIRST.md): rows most people never change wait here, open by themselves once one of
          them differs from its default; search opens the fold around the row it finds. Speech recognition stays in view:
          it says where your audio goes. */}
      <MoreOptions groups name="voice-more" summary="More options · noise and echo, when a session starts, after Mini answers" open={moreSet}>
        <SettingGroup title="More">
            <Setting id="voice-noise" title="Ignore noise and echo" sub="A fan or Mini's own voice does not count as you." help="Voice learns the room's noise and raises its threshold while Mini speaks, so only you can start or interrupt a turn."
              control={<Toggle label="Ignore noise and echo" on={prefs.noiseGate} onChange={(noiseGate) => save({ noiseGate })} />} />
            <Setting id="voice-wake" title="When a session starts" sub="Listen at once, or wait for a tap."
              control={<Select ariaLabel="When a session starts" width={220} value={prefs.wake} options={[{ value: "listen", label: "Listen at once" }, { value: "tap", label: "Wait for a tap" }]} onChange={(wake) => save({ wake: wake as VoicePrefs["wake"] })} />} />
            <Setting id="voice-after" title="After Mini answers" sub="Close, or keep listening."
              control={<Select ariaLabel="After Mini answers" width={220} value={prefs.afterReply} options={[{ value: "close", label: "Close" }, { value: "listen", label: "Keep listening" }]} onChange={(afterReply) => save({ afterReply: afterReply as VoicePrefs["afterReply"] })} />} />
        </SettingGroup>
      </MoreOptions>
      <ErrorNote error={act.error ?? load.error} />
    </>
  );
}
