// Voice's own view: the same session the island shows, with more room (history, set-up, settings). It holds nothing itself: the session
// lives in the `session` view, reached through `voice.session`.
import { type Dispatch, type StateUpdater, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, BotAvatar, Button, Dialog, Disclosure, Empty, formatShortcut, Icon, IconButton, Kbd, LinkButton, Listbox, type ListboxOption, Pill, SETTLE_SM, Segmented, Select, SettingRow, Spinner, Toggle, inShell, arrive, bump, personActed, settle, textPx, useMakesRoom } from "@mini/kit";
import { detectPlatform, isDown, isUp, shortcutLabel } from "@mini/sdk/shortcut";
import { DEFAULTS, LANGUAGES, RATES, readSettings } from "../core/settings";
import { chooseEngine, chooseSpeaker, nameOf, NO_ENGINE, type Speaker, type SpeechProvider } from "../core/providers";
import { anyInstalling, installable, packStatus, percent, type SpeechPack, type SpeechPacks } from "../core/installs";
import type { BotTarget } from "../core/handoff";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import { listInputs } from "../platform/mic";
import type { InputDevice } from "../platform/recorder";
import type { VoiceInfo } from "../platform/tts";
import { ShortcutRecorder } from "./Recorder";
import { useKeepFocus as useKeepPlace } from "@mini/kit/src/keepFocus";
import { useBots } from "./useBots";
import { MessageList, useMessages } from "./Messages";
import { useHandoffs, type HandoffsView } from "./useHandoffs";
import { useSaid, type SaidView } from "./useSaid";
import { hasUnfinished, useUnfinished } from "./useUnfinished";
import { isMessageKey } from "../core/teamSay";
import { useRecent } from "./useRecent";
import { useChats } from "./useChats";
import { useWordFixes } from "./useWordFixes";
import { WordsPage } from "../words/WordsPage";
import { SaidNow } from "../words/SaidNow";
import type { Place } from "@mini/sdk/dictation";
import { OftenAsks, useOften } from "./Often";
import { useVoice, type VoiceView } from "./useVoice";
import { CallClock, ClosingCountdown, HistoryList, ListenTimer } from "./LiveBits";
import { MAIN_AGENT, type CallWith } from "../core/call";
import { COPY_LABEL, COPIED, COPY_FAILED, copyWords, keepView, mayBeCut, wordsToSend } from "../core/liveBits";
import type { AskResult } from "../core/ownCalls";
import { isKeptRow, KEEP_COUNTS } from "../core/recent";
import { readDebrief, readTalk, type TalkWords } from "../core/unfinished";
import { appLabel, readArrival } from "../core/readAloud";
import { readAloudPressed } from "@mini/sdk/readAloud";
import { readListen, type Listen } from "../core/keepThis";
import { ReadAloud } from "./Reader";
import { useTurn } from "./motion";
import { sendTo } from "./sendTo";
import { useReader } from "./useReader";
import { KeepAs, WriteDown, type TypedDraft } from "./WriteDown";
import type { Speech } from "./useDictation";
import { isLong } from "@mini/sdk/write-down";
import { errorCard, isStillHeard, needsModel, path, said } from "../core/errors";
import { isReading } from "../core/reading";
import { readBackTo } from "../recordings/passage";
import { type OpenRecording, LazyRecordings, useRecordingNow } from "../recordings/Lazy";
import { readMade } from "../words/made";

/** "Keep in Notes": Notes' sheet with what was heard, as a transcript; nothing is saved until the person presses Save there. */
const keepInNotes = (heard: string) => {
  const view = keepView(heard);
  if (!view) return;
  try { mini.ui.openView(view); } catch { try { mini.ui.toastError("Notes could not be opened from here."); } catch { /* not hosted */ } }
};
/** "Send to…" for something said to Voice. Without a way back: what was asked is only here until Mini closes, and has no place of its own. */
const sendWords = (heard: string, reply: string) => { const w = wordsToSend(heard, reply); if (w) void sendTo(w.title, w.text); };
/** The session did it (`forget`, `putBack`). */
const did = (r: unknown): boolean => (r as { ok?: unknown } | undefined)?.ok === true;
const openModels = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });
/** The Agent has no model: the shell's own "Connect a model" sheet, as the Agent, the Dashboard and Builder open it. (It does not ask for speech.) */
const connectModel = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models", row: "add-provider", connect: "found" } });
const openAgent = async (latest = false, chat = "") => {
  const conversationId = latest ? await mini.kv.get<string>("voice.lastConversation").catch(() => "") : chat;
  mini.ui.openView({ app: "dev.mini.agent", view: "main", slot: "full-page", ...(conversationId ? { params: { conversationId } } : {}) });
};
/** The shell shows this view again (it was parked): a moment to read the bots again. */
const shellShown = (fn: () => void) => mini.on("visibility", (v) => { if (v !== false) fn(); });
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/**
 * A press that swaps the card or the screen takes the pressed button away with it, and the keyboard would start again from the top
 * of the page. When that happened, the keyboard goes to what stands in its place. `from` is what the old button was in.
 */
function useKeepFocus(from: string, to: string, when: unknown) {
  const was = useRef(false);
  useEffect(() => {
    const on = (e: FocusEvent) => { was.current = e.target instanceof Element && !!e.target.closest(from); };
    document.addEventListener("focusin", on);
    return () => document.removeEventListener("focusin", on);
  }, [from]);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (was.current && (!at || at === document.body)) document.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
  }, [when]);
}

/** A Voice setting that another part of the view can bring into view when it opens Settings. */
type SettingsRow = "shortcut" | "provider" | "device" | "packs" | "speaker";
/** The pages of the view. `settings` is over them and goes back to the one it was opened from. */
type Page = "live" | "recordings" | "read" | "debrief";

type DebriefMod = {
  Debrief: typeof import("./Debrief").Debrief;
  createDebriefPlatform: typeof import("../platform/debrief-host").createDebriefPlatform;
};
let debriefModPromise: Promise<DebriefMod> | null = null;
const loadDebrief = () => debriefModPromise ??= Promise.all([
  import("./Debrief"),
  import("../platform/debrief-host"),
]).then(([d, h]) => ({ Debrief: d.Debrief, createDebriefPlatform: h.createDebriefPlatform }));

function LazyDebrief({ handoffs, messages, asked, onAsked, shown, onHold, back }: { handoffs: HandoffsView; messages: SaidView; asked: string | null; onAsked: () => void; shown: boolean; onHold: (hold: boolean) => void; back: string }) {
  const [mod, setMod] = useState<DebriefMod | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void loadDebrief().then(
      (m) => { if (live) setMod(m); },
      () => { if (live) { debriefModPromise = null; setErr("Debrief did not open. Go back to Talk, then try it again."); } },
    );
    return () => { live = false; };
  }, []);
  const platform = useMemo(() => (mod ? mod.createDebriefPlatform(mini) : null), [mod]);
  if (err) return <div class="vbody"><Banner tone="warn" role="alert">{err}</Banner></div>;
  if (!mod || !platform) return <div class="vbody"><div class="note" role="status"><Spinner size={14} /><span>Loading debrief…</span></div></div>;
  const DebriefView = mod.Debrief;
  return <DebriefView platform={platform} handoffs={handoffs} messages={messages} asked={asked} onAsked={onAsked} shown={shown} onHold={onHold} sentDraft={back} />;
}

export function Main({ host, settings }: { host: Host; settings: { current: VoiceSettings } }) {
  const v = useVoice();
  const [cfg, setCfg] = useState<VoiceSettings>(settings.current);
  const [section, setSection] = useState<Page | "settings" | "words">("live");
  /** The setting a card asked for, to bring into view when Settings opens. */
  const [focusRow, setFocusRow] = useState<SettingsRow | null>(null);
  /** Where Settings' Done goes back to: the mode it was opened from. */
  const [back, setBack] = useState<Page>("live");
  /** The debrief page has work in it: it stays (out of sight) while the person is elsewhere here, or a text arriving would throw a draft away. */
  const [holdDebrief, setHoldDebrief] = useState(false);
  /** The draft that an app it was sent to asked to see again. */
  const [backTo, setBackTo] = useState("");
  const reader = useReader(v, host, cfg);
  /** What is typed on Talk, kept while the person looks elsewhere in Voice. */
  const [typed, setTyped] = useState<TypedDraft>({ text: "", last: "ask" });
  // And after Voice was closed. An unfinished debrief is offered on Talk; opening Debrief puts it back.
  useUnfinished<TalkWords>("talk", typed.gone || !typed.text.trim() ? null : { text: typed.text, last: typed.last, ...(typed.spoken ? { spoken: true } : {}) }, { read: readTalk, restore: setTyped, leave: () => setTyped({ text: "", last: "ask" }) });
  const [waiting, setWaiting] = useState(false);
  useEffect(() => { let live = true; void hasUnfinished("debrief", readDebrief).then((is) => { if (live) setWaiting(is); }); return () => { live = false; }; }, []);
  useEffect(() => { if (section === "debrief") setWaiting(false); }, [section]);
  /** The voice message somebody asked to see: the way back from an app one was sent to. */
  const [showMessage, setShowMessage] = useState<{ id: string } | null>(null);
  const theReader = useRef(reader);
  theReader.current = reader;
  /** The recording that is open under Recordings. */
  const [recording, setRecording] = useState<OpenRecording | null>(null), recordingNow = useRecordingNow(v);
  /** Something kept while listening led back to a text that is gone. */
  const [lost, setLost] = useState<Listen | null>(null);
  const handoffs = useHandoffs(), messages = useSaid(v, host, cfg, reader, handoffs);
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
  // Another section takes the place of the last one: what is under the head settles. It has no wrapper of its own.
  const root = useRef<HTMLDivElement>(null), shownSection = useRef(section);
  useLayoutEffect(() => {
    if (shownSection.current === section) return;
    shownSection.current = section;
    const body = [...(root.current?.querySelectorAll(".vbody") ?? [])].find((x) => !x.closest(".vkeep[hidden]"));
    if (body instanceof HTMLElement && personActed()) settle(body, SETTLE_SM);
  }, [section]);
  const openSettings = (row?: SettingsRow) => { if (section !== "settings" && section !== "words") setBack(section); setFocusRow(row ?? null); setSection("settings"); };
  /** Where Done on "Words and snippets" goes back to, and what was just said when "Fix a word" opened it. */
  const [wordsFrom, setWordsFrom] = useState<{ back: Page | "settings"; said: string }>({ back: "settings", said: "" });
  const openWords = (said = "") => { setWordsFrom({ back: section === "words" ? wordsFrom.back : section, said }); setSection("words"); };
  const toWords = useRef(openWords);
  toWords.current = openWords;
  useKeepFocus(".vhead, .settings .caprow", ".settings .caprow button, .vhead > button", section);
  // Mini opens a teammate's handoff or message here (a mention, one handed on). Words half written in this section would go with it, so then it asks. What is typed on Talk and to read aloud is kept, and does not.
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => mini.shared?.onOpen((key) => {
    setAsked(key);
    if (![...root.current?.querySelectorAll<HTMLInputElement>(".vbody:not(.read-start) textarea:not(.wd-in), .vbody input.inp") ?? []].some((el) => !el.closest(".vkeep[hidden]") && el.value.trim())) setSection("debrief");
  }), []);
  const held = useRef(false);
  const platform = detectPlatform();
  const s = v.state;

  useEffect(() => {
    void host.refreshAgent().then(() => setAgentOk(host.agentInstalled() !== false));
    const offSettings = mini.on("settings", (raw) => { saved.current = readSettings(raw as Record<string, unknown>); showSettings(); });
    // The entry in the island asks to open Voice: this view is already open.
    const offOpen = mini.activities.onOpen((e) => { if (e.id === "voice.reading") setSection("read"); if (e.id === "voice.recording") { setRecording(null); setSection("recordings"); } return { ok: true }; });
    return () => { offSettings(); offOpen(); };
  }, []);

  // What other apps hand over: a text or a page to read aloud (it opens; the person presses Play here, or pressed "Read … aloud" there), or
  // the way back to a voice message.
  const arrive = useRef<(i: unknown, restored: boolean) => void>(() => {});
  arrive.current = (raw, restored) => {
    const i = raw as { intent?: unknown; data?: unknown; from?: unknown };
    if (i.intent !== "share.text" && i.intent !== "share.url") return;
    const what = readArrival(i);
    if (what) { void reader.arrive(what, restored, readAloudPressed(i)).then((opened) => { if (opened) setSection("read"); }); return; }
    mini.ui.toastError(`${appLabel(typeof i.from === "string" ? i.from : "") || "That app"} sent only an address, so there is nothing to read aloud.`);
  };
  useEffect(() => {
    /** The way back from an app something was sent to: a voice message, or the debrief being written. */
    const toMessage = (p: unknown, first = false) => {
      const { debrief, page } = (p ?? {}) as { debrief?: unknown; page?: unknown };
      if (page === "words") { toWords.current(); return; }
      if (typeof debrief === "string" && debrief) {
        setSection("debrief");
        setBackTo(debrief);
        return;
      }
      const there = readBackTo(p);
      if (there) { setRecording(there); setSection("recordings"); return; }
      const listen = readListen(p);
      if (listen) { void theReader.current.openAt(listen.id, listen.at, first).then((was) => { if (was === "before") return; setLost(was === "lost" ? listen : null); setSection("read"); }); return; }
      const id = (p as { message?: unknown } | null | undefined)?.message;
      if (typeof id === "string" && id && id.length <= 80) { setSection("live"); setShowMessage({ id }); }
    };
    toMessage(mini.view?.params, true);
    // Only what this pane was opened with can be an old one; everything after it is a new press in another app.
    const opened = (mini.view?.params as { data?: unknown } | null | undefined)?.data;
    const offs = [mini.on("intent", (i) => arrive.current(i, i.data !== undefined && i.data === opened)), mini.on("params", (p) => toMessage(p))];
    return () => { for (const off of offs) off(); };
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

  useEffect(() => { try { mini.ui?.setTitle?.(section === "settings" ? "Settings" : section === "words" ? "Words and snippets" : section === "read" && reader.text ? reader.text.name : section === "recordings" ? "Recordings" : s.phase === "off" ? "Voice" : s.status || "Voice", "Voice"); } catch { /* the title is a nicety */ } }, [s.phase, s.status, section, reader.text?.name]);

  /** Saves one change; the promise says whether it was kept (the talk shortcut's Save waits for it, flow VOI-08). */
  const save = (patch: Partial<VoiceSettings>): Promise<boolean> => {
    pending.current.push(patch); showSettings(); setSaveErr(null);
    let kept = false;
    // Serialize local edits so each save completes before the next begins.
    saves.current = saves.current.then(async () => {
      try {
        const result = await mini.updateSettings(patch.keepCount ? { ...patch, keepCount: String(patch.keepCount) } : patch);
        saved.current = readSettings(result);
        kept = true;
        // "Keep my last 5 transcripts" turned off: what was kept goes at once (the session view does the same when it hears it).
        if (patch.keepRecent === false && !saved.current.keepRecent) void host.forgetRecent();
      }
      catch (e) { setSaveErr(said(e)); }
      finally { pending.current = pending.current.filter((p) => p !== patch); showSettings(); }
    });
    return saves.current.then(() => kept);
  };

  // What the keyboard was on goes when Settings opens or closes, when a session starts or ends, and when a deleted message is put back.
  // It goes to Done, to the Settings button, to the mic (or an error's first button), and to the message in its place.
  useKeepPlace(root, ({ gone, row, at }) => {
    const find = (sel: string) => root.current?.querySelector<HTMLElement>(sel);
    const messages = root.current?.querySelectorAll<HTMLElement>(".messages li") ?? [];
    return find(".settings .caprow button") ?? (gone.closest(".settings") ? find(".vhead > button") : undefined)
      ?? (row ?? messages[Math.min(at, messages.length - 1)])?.querySelector<HTMLElement>("button:not(:disabled)")
      ?? find("button.orb") ?? find(".vcard .btns button") ?? find(".vhead > button");
  }, { rows: ".messages li", only: ".vhead, .settings > .caprow, .vcard:not(.ho-card), .msg-gone, .ask-more, .often-ask" });
  return (
    <main ref={root} class="voice mini-root" data-state={s.face} data-section={section}>
      <h1 class="sr-only">Voice</h1>
      {section !== "settings" && section !== "words" && (
        <div class="vhead">
          <ModeNav section={section} reading={!!reader.state && isReading(reader.state)} recording={recordingNow} fresh={handoffs.fresh ? "handoff" : messages.fresh ? "message" : ""} onSection={setSection} />
          <IconButton icon="gear" label="Voice settings" onClick={() => openSettings()} />
        </div>
      )}
      {asked && section !== "debrief" && (
        <div class="vask"><Banner role="status" onDismiss={() => setAsked(null)} action={<Button size="sm" onClick={() => setSection("debrief")}>{isMessageKey(asked) ? "Open the message" : "Open the handoff"}</Button>}>{isMessageKey(asked) ? "A message" : "A handoff"} is waiting. Opening it clears what you are writing here.</Banner></div>
      )}
      {waiting && !asked && section === "live" && (
        <div class="vask"><Banner role="status" onDismiss={() => setWaiting(false)} action={<Button size="sm" onClick={() => setSection("debrief")}>Go on with it</Button>}>You have an unfinished debrief.</Banner></div>
      )}
      {(section === "debrief" || holdDebrief) && <div class="vkeep" hidden={section !== "debrief"}><LazyDebrief handoffs={handoffs} messages={messages} asked={asked} onAsked={() => setAsked(null)} shown={section === "debrief"} onHold={setHoldDebrief} back={backTo} /></div>}
      {section === "live" && <Live v={v} speech={messages.speech} typed={typed} setTyped={setTyped} host={host} cfg={cfg} platform={platform} agentOk={agentOk} bots={bots} pictures={pictures} target={target} showMessage={showMessage} onTarget={(id) => { setTarget(id); void mini.kv.set("voice.target", id).catch(() => mini.ui.toastError("Could not save the voice target.")); }} onSettings={openSettings} onWords={openWords} onPage={setSection} canRead={reader.hasVoice === true} />}
      {section === "recordings" && <LazyRecordings v={v} host={host} cfg={cfg} open={recording} onOpen={setRecording} />}
      {section === "read" && <ReadAloud reader={reader} host={host} lost={lost} onLost={() => setLost(null)} onVoice={() => openSettings("speaker")} onDownload={() => openSettings("packs")} />}
      {section === "settings" && <SettingsView v={v} host={host} cfg={cfg} save={save} err={saveErr} focus={focusRow} onWords={() => openWords()} onDone={() => { setFocusRow(null); setSection(back); }} />}
      {section === "words" && <VoiceWords v={v} host={host} cfg={cfg} speech={messages.speech} said={wordsFrom.said} onDone={() => setSection(wordsFrom.back)} />}
    </main>
  );
}

/** "Words and snippets", with what this view knows of the speech service: who gets the recordings, and whether anything can listen. */
function VoiceWords({ v, host, cfg, speech, said, onDone }: { v: VoiceView; host: Host; cfg: VoiceSettings; speech: Speech; said: string; onDone: () => void }) {
  const [service, setService] = useState("");
  useEffect(() => { let live = true; void Promise.all([speech.sentTo?.(), host.speech()]).then(([to, c]) => { if (live) setService(chooseEngine(cfg, c.listeners, !!host.platform.webSpeech).engine === "server" ? to ?? "" : ""); }, () => { /* then nothing is offered about it */ }); return () => { live = false; }; }, [cfg.provider]);
  return <WordsPage lang={cfg.language} speech={speech} deaf={v.state.engineLabel === NO_ENGINE || v.status.state === "down"} service={service} said={said} onDone={onDone} />;
}

/** Talk / Recordings / Read aloud / Debrief: a quiet kit segmented switch (tabs; the chosen one is `aria-selected`). A text being read, and a teammate's new handoff or message, say so from here too. */
export function ModeNav({ section, reading = false, recording = false, fresh, onSection }: { section: Page | "settings"; reading?: boolean; /** A recording for the library is going on. */ recording?: boolean; /** What a teammate shared since the last look. True is a handoff. */ fresh?: boolean | "handoff" | "message" | ""; onSection: (s: Page) => void }) {
  return (
    <Segmented<Page> label="Voice mode" value={section === "settings" ? "live" : section} onChange={onSection}
      items={[{ value: "live", label: "Talk" }, { value: "recordings", label: recording ? <><i class="rc-tab-dot" aria-hidden="true" />Recordings<span class="sr-only">, recording now</span></> : "Recordings" }, { value: "read", label: reading ? <><Icon name="speaker" size={14} /> Read aloud<span class="sr-only">, reading now</span></> : "Read aloud" }, { value: "debrief", label: fresh ? <span class="ho-tab">Debrief<span class="ho-new" aria-hidden="true" /><span class="sr-only">, new {fresh === "message" ? "message" : "handoff"}</span></span> : "Debrief" }]} />
  );
}

/** The two things here that need neither a microphone nor a speech model, for somebody who has not talked to Mini yet. */
function Starters({ onPage, setup, canRead }: { onPage: (p: Page) => void; setup: boolean; /** There is a voice to read with. */ canRead: boolean }) {
  return (
    <>
      <div class="hist-head"><h2 class="cap">{setup ? "Ready to use now" : "You can also"}</h2></div>
      <div class="starters">
        {canRead && <button type="button" class="starter" onClick={() => onPage("read")}><Icon name="speaker" size={16} /><span class="grow"><span class="starter-t">Read something aloud</span><span class="sub">Paste a text, or send one here from another app.</span></span><Icon name="right" size={14} /></button>}
        <button type="button" class="starter" onClick={() => onPage("debrief")}><Icon name="list" size={16} /><span class="grow"><span class="starter-t">Write a debrief</span><span class="sub">Say or type what happened and get a summary, open questions and tasks.</span></span><Icon name="right" size={14} /></button>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ live

const METER_BARS = 96;
/** A bar's height as a share of the meter: never quite nothing, and loud speech reaches the top instead of being cut off there. */
export const meterScale = (v: number) => Math.min(1, Math.max(0.1, v * 1.2)).toFixed(3);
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
        (spans[i] as HTMLElement).style.transform = `scaleY(${meterScale(v)})`;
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
      {METER_SLOTS.map((i) => <span key={i} style={{ transform: `scaleY(${meterScale(0)})` }} />)}
    </div>
  );
}

function Orb({ kind, onClick, label, pressed, children }: { kind: "idle" | "on" | "ink" | "busy" | "muted"; onClick?: () => void; label: string; pressed?: boolean; children?: preact.ComponentChildren }) {
  return <button type="button" class={`orb ${kind}`} aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>{children}</button>;
}

function AgentPill({ status }: { status: string | null }) {
  switch (status) {
    case "starting": return <Pill kind="progress" dot>Sending</Pill>;
    case "running": return <Pill kind="agent" dot>Agent working</Pill>;
    case "waiting": return <Pill kind="warn" dot>Needs approval</Pill>;
    // Settled outcomes stay quiet: a pill only while something needs watching.
    case "done": return <span class="hist-done" title="Agent finished"><Icon name="check" size={12} /><span class="sr-only">Agent finished</span></span>;
    case "error": return <Pill kind="danger" dot>Agent hit a problem</Pill>;
    case "stopped": return <span class="faint">Stopped</span>;
    case "unconfirmed": return <Pill kind="warn" dot>Agent hasn't started</Pill>;
    default: return null;
  }
}

/** What the talk card says aloud: its state once per change ("Listening"), with the line under it when that is Mini's
 *  own ("I didn't catch that") or its answer. Never the words the microphone is still hearing, which change several times a
 *  second and are the person's own. An error is its own alert, except a missing speech model, which shows the set-up card. */
export function talkSaid(s: Pick<VoiceView["state"], "phase" | "status" | "text" | "error">): string {
  if (s.phase === "error") return s.error?.kind === "setup" ? NEEDS_MODEL : "";
  const state = s.phase === "listening" || s.phase === "thinking" || s.phase === "starting";
  return !state && s.text ? `${s.status}: ${s.text}` : s.status;
}

const NEEDS_MODEL = "Voice needs a speech model";

/** No speech model yet. Where one can be downloaded to this computer that is the short way, so it comes first. */
function SetupCard({ host, onDownload }: { host: Pick<Host, "packs">; onDownload: () => void }) {
  const [canDownload, setCanDownload] = useState(false);
  useEffect(() => {
    let live = true;
    void host.packs().then((p) => { if (live) setCanDownload(installable(p)); }, () => { /* only Settings › Agent › Models is offered then */ });
    return () => { live = false; };
  }, []);
  return (
    <section class="vcard setup">
      <Empty icon="mic" title={<h2 style={{ font: "inherit", margin: 0 }}>{NEEDS_MODEL}</h2>}
        sub={canDownload ? "A speech model turns what you say into words for the Agent. Download one and your voice never leaves this computer, or use an AI service you already have." : "A speech model turns what you say into words for the Agent. Add one in Settings › Agent › Models, such as OpenAI or Whisper on this computer."}
        action={canDownload
          ? <div class="btns"><Button kind="primary" icon="download" onClick={onDownload}>Download a speech model</Button><Button icon="gear" onClick={openModels}>Open Models</Button></div>
          : <Button kind="primary" icon="gear" onClick={openModels}>Open Models</Button>} />
    </section>
  );
}

/**
 * Whether a speech model has turned up since the session last looked. It looks when Voice starts and when a talk starts, so after a
 * model is added in Settings the set-up card would stay, with no way past it. Asked while that card shows, and again when the
 * person comes back to this view.
 */
function useModelArrived(host: Pick<Host, "speech">, setup: boolean): boolean {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (!setup) { setArrived(false); return; }
    let live = true;
    const look = () => void host.speech().then((c) => { if (live) setArrived(c.listeners.length > 0); }, () => { /* keep the card */ });
    look();
    window.addEventListener("focus", look);
    const off = shellShown(look);
    return () => { live = false; window.removeEventListener("focus", look); off(); };
  }, [setup]);
  return arrived;
}

/** A session that is only starting is back within this. After it the page offers what works without one. */
const DOWN_LONG_MS = 3000;
function useStays(on: boolean, ms: number): boolean {
  const [stays, setStays] = useState(false);
  useEffect(() => {
    setStays(false);
    if (!on) return;
    const t = setTimeout(() => setStays(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && stays;
}

export function TargetSelector({ bots, target, onTarget, pictures }: { bots: BotTarget[]; target: string; onTarget: (id: string) => void; pictures?: Record<string, string> }) {
  // The default Agent is no bot, so its row has no face. A bot row has only its name: it has no tagline or state to show.
  const options: ListboxOption[] = [
    { value: "", label: "Your main agent" },
    ...bots.map((b) => ({ value: b.id, label: b.title, lead: <BotAvatar seed={b.look?.seed ?? b.id} hue={b.look?.hue} glyph={b.look?.glyph} icon={b.look?.icon} drawn={b.look?.drawn} src={pictures?.[b.id]} size="sm" /> })),
  ];
  return <Listbox label="Talk to" value={target} options={options} onChange={onTarget} />;
}

function Live({ v, speech, host, cfg, platform, agentOk, bots, pictures, target, showMessage, onTarget, onSettings, onWords, onPage, canRead, typed, setTyped }: { v: VoiceView; /** Opens "Words and snippets"; `said`: with these words to pick the wrong one from. */ onWords: (said?: string) => void; /** For speaking into the box under the card. */ speech: Speech; host: Host; typed: TypedDraft; setTyped: Dispatch<StateUpdater<TypedDraft>>; canRead: boolean; showMessage: { id: string } | null; onPage: (p: Page) => void; cfg: VoiceSettings; platform: ReturnType<typeof detectPlatform>; agentOk: boolean | null; bots: BotTarget[]; pictures: Record<string, string>; target: string; onTarget: (id: string) => void; onSettings: (row?: SettingsRow) => void }) {
  const s = v.state;
  const label = shortcutLabel(cfg.shortcut, platform);
  const down = v.status.state === "down";
  const idle = s.phase === "off";
  const noModel = idle && s.engineLabel === NO_ENGINE;
  const arrived = useModelArrived(host, noModel);
  const setup = noModel && !arrived;
  // Who Call rings: whoever Talk to names.
  const bot = bots.find((b) => b.id === target);
  const who: CallWith = bot ? { id: bot.id, title: bot.title, kind: "bot" } : MAIN_AGENT;
  const call = s.phase === "error" ? null : s.call;
  const messages = useMessages();
  const recent = useRecent(s.history, cfg.keepRecent, v.call);
  const chats = useChats(s, v.call);
  const fixes = useWordFixes();
  const often = useOften();
  // Nothing said, left or kept yet: the page says what it is for, and what else there is to do here. Somebody with requests of their own knows.
  const fresh = idle && recent.length === 0 && messages.length === 0 && (!often || (often.read && often.list.length === 0));
  const ask = (text: string) => v.call("ask", { text }) as Promise<AskResult | undefined>;
  useKeepFocus(".talk-card", ".talk-card button", idle ? "idle" : s.phase === "error" ? "error" : "on");
  // What the talk card's sub line no longer prints: the engine, and why the shortcut is limited to this window.
  const talkTip = [s.engineLabel && `Speech recognition: ${s.engineLabel}`, !s.shortcut.supported && (s.shortcut.reason || "System-wide shortcuts do not work in this session.")].filter(Boolean).join(" · ");

  const oops = s.error && errorCard(s.error);
  const slip = !!oops?.slip;
  /** Words that were heard and did not go out: they can go again as they are. */
  const unsent = s.error?.kind === "send" && s.heard !== "";
  /** Everything that was said, from the session: what is published holds only the first part. */
  const wordsOf = async (id?: string, place?: Place) => {
    // For a note or a task: in that app's writing style, where the session still knows what was said.
    if (place && id) { const made = readMade(await v.call("made", { id })); if (made) return made.as[place].text; }
    return ((await v.call("words", id === undefined ? {} : { id })) as { text?: string } | undefined)?.text ?? "";
  };
  /** A row shows the start of what was said and answered: all of it goes on, where the session still has it. */
  const sendRow = async (row: { id: string; text: string; reply: string }) => {
    const all = (await v.call("words", { id: row.id })) as { text?: string; reply?: string } | undefined;
    if (all?.text) sendWords(all.text, all.reply ?? row.reply); else sendWords(isKeptRow(row.id) && mayBeCut(row.text) ? `${row.text}…` : row.text, row.reply);
  };
  const [unsentWords, setUnsentWords] = useState("");
  useEffect(() => {
    if (!unsent) { setUnsentWords(""); return; }
    let live = true;
    void wordsOf().then((text) => { if (live) setUnsentWords(text); });
    return () => { live = false; };
  }, [unsent, s.heard]);

  /** What is said goes into the box and nowhere else (WriteDown.tsx), so nothing on the card says "send". */
  const [intoBox, setIntoBox] = useState(false);
  const downLong = useStays(down, DOWN_LONG_MS);
  // Each turn of a talk (at rest, listening, thinking, answering) comes up where the last one stood. A press that starts or ends one
  // changes how tall the card is, and what is under it follows; a turn that comes by itself moves nothing.
  const page = useRef<HTMLDivElement>(null);
  const kind = idle ? "rest" : s.phase === "error" ? "error" : "talk";
  useTurn(page, down ? "" : `${kind} ${s.phase} ${s.speaking ? "aloud" : ""} ${s.muted ? "muted" : ""}`);
  useMakesRoom(page, down ? "" : `${kind} ${s.phase === "listening" && !intoBox ? "" : "box"}`, ":scope > .wd");
  if (down) {
    const why: Record<string, string> = { no_provider: "Voice is starting.", timeout: "Voice is not answering. Trying again.", crashed: "Voice stopped. Trying again.", stopped: "Voice stopped. Trying again.", disabled: "Voice is turned off.", incompatible: "This view needs a newer version of Voice.", refused: "Voice did not accept this view." };
    return <div class="vbody"><div class="note" role="status"><Spinner size={14} /><span>{why[v.status.reason ?? "no_provider"] ?? "Voice is not available."}</span></div>
      {downLong && <>
        <p class="lead">Talking has to wait. Typing still works.</p>
        <WriteDown draft={typed} setDraft={setTyped} agent={false} who="the Agent" first ask={ask} />
        <Starters setup onPage={onPage} canRead={canRead} />
      </>}
    </div>;
  }

  return (
    <div ref={page} class="vbody">
      <div class="sr-only" role="status">{idle ? "" : talkSaid(s)}</div>
      {/* Without a speech model that comes first: one thing to do at a time. */}
      {idle && !setup && agentOk === false && (
        <Banner tone="warn" role="status" action={<Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "library" })}>Open Library</Button>}>The Agent app is not installed, so there is nobody to hand your words to.</Banner>
      )}

      {fresh && !setup && agentOk !== false && <p class="lead">Say or type what you need. It goes to the Agent, or you keep it as a note, a task or an event.</p>}
      {!setup && (bots.length > 0 || target !== "") && <TargetSelector bots={bots} pictures={pictures} target={target} onTarget={onTarget} />}
      {setup && <SetupCard host={host} onDownload={() => onSettings("packs")} />}
      {idle && !setup && (
        <section class="vcard talk-card" data-mini-region="talk" data-mini-region-label="Talk card">
          <div class="rowflex talk-head">
            <Orb kind="idle" label="Start talking" onClick={() => void v.call("start", { source: "home" })}><Icon name="mic" size={22} /></Orb>
            <div class="grow wide">
              <div class="title">Tap to talk</div>
              <div class="sub" title={talkTip || undefined}>or hold <Kbd>{label}</Kbd> and let go to send.{s.shortcut.supported ? "" : " Works while Mini is the active window."}</div>
              <div class="sub">To open apps and run things by voice, press <Kbd>{formatShortcut("Mod+Alt+Y")}</Kbd> or the microphone in the command bar.</div>
            </div>
            <div class="acts"><Button size="sm" icon="phone" label={`Call ${who.title}`} title="Talk back and forth, hands-free, until you hang up" onClick={() => void v.call("start", { source: "home", call: who })}>Call</Button>
            <Button size="sm" kind="ghost" icon="voicemail" label={`Leave a message for ${who.title}`} title={`Leave a message for ${who.title}. It answers when it can.`} onClick={() => void v.call("start", { source: "home", message: who })}>Message</Button></div>
          </div>
        </section>
      )}

      {!idle && s.phase !== "error" && (
        <section class={`vcard talk-card ${s.phase === "listening" ? "live" : ""}`} data-mini-region="talk" data-mini-region-label="Talk card">
          <div class={`rowflex talk-head${call && call.since > 0 ? " on-call" : ""}`}>
            <Orb kind={s.phase === "listening" ? "on" : s.phase === "thinking" ? "busy" : s.speaking ? "ink" : s.muted ? "muted" : "idle"} pressed={s.phase === "listening"} label={s.phase !== "listening" ? "Talk" : intoBox ? "Stop and write it down" : "Stop listening and send"} onClick={() => void v.call("orb")}>
              {s.phase === "thinking" ? <Spinner size={22} /> : <Icon name={s.speaking && s.phase === "answering" ? "speaker" : "mic"} size={22} />}
            </Orb>
            <div class={call || s.status.length > 16 ? "grow wide" : "grow"}>
              {call && call.since > 0 && <div class="sub call-with"><span class="ell" title={call.title}>On a call with {call.title}</span> <CallClock since={call.since} /></div>}
              <div class="state-row"><div class="state-line" title={s.engineLabel || undefined}><span class="ell">{s.phase === "answering" && (call || s.replyKind !== "confirm") ? (s.speaking ? "Speaking" : "Answered") : s.status}</span></div>{s.phase === "listening" && !call && <ListenTimer key={s.n} />}</div>
              {s.phase === "listening" && <Meter level={v.level} on />}
            </div>
            <div class="acts"><Button size="sm" onClick={() => void v.call("mute")}>{s.muteLabel}</Button>
            {call
              ? <Button size="sm" kind="danger" icon="hangup" onClick={() => void v.call("end")}>Hang up</Button>
              : s.phase === "listening" && !s.muted
                ? <Button size="sm" kind={s.closesAt ? "" : "primary"} icon={intoBox ? "stop" : "send"} onClick={() => void v.call("done")}>{intoBox ? "Stop and write it down" : "Send"}</Button>
                : <Button size="sm" icon="stop" onClick={() => void v.call("done")}>End</Button>}</div>
          </div>
          <p class={s.soft ? "quote faint" : "quote"} data-mini-region="talk/words" data-mini-region-label="Words heard and spoken">{s.phase === "listening" && s.interim ? <>“{s.interim}”</> : s.phase === "thinking" && s.heard ? <>“{s.heard}”</> : s.text}</p>
          {s.phase === "answering" && s.heard && s.text !== s.heard && <p class="said">You said “{s.heard}”</p>}
          {s.phase === "answering" && s.heard && s.history[0] && <SaidNow key={s.history[0].id} id={s.history[0].id} call={v.call} busy={!!call} ask={ask} onTeach={onWords} />}
          {s.phase === "answering" && s.heard && <div class="btns"><Button size="sm" onClick={() => void openAgent(true)}>Open in Agent</Button></div>}
          {s.phase === "answering" && !call && s.heard && !isLong(s.heard) && <KeepAs text={s.heard} words={(to) => wordsOf(s.history[0]?.id, to)} />}
          <div class="hints"><span><Kbd>{label}</Kbd> {s.speaking ? "hold to interrupt" : "hold to talk"}</span><span><Kbd>esc</Kbd> {call ? "hangs up" : "ends"}</span></div>
        </section>
      )}

      {/* Under the talk card, so the round button does not move away from the pointer when the countdown starts. */}
      {!idle && s.phase !== "error" && <ClosingCountdown closesAt={s.closesAt} call={v.call} />}

      {s.phase === "error" && s.error && (
        s.error.kind === "setup" ? <SetupCard host={host} onDownload={() => { void v.call("end"); onSettings("packs"); }} /> : (
          <section class={slip ? "vcard talk-card" : "vcard talk-card err"} role="alert">
            <div class="rowflex">
              <span class={slip ? "orb slip" : "orb bad"} aria-hidden="true"><Icon name={slip ? "mic" : "warn"} size={20} /></span>
              <div class="grow"><div class="title">{oops?.title}</div><div class="sub">{oops?.text}</div></div>
            </div>
            <ErrorSteps steps={s.error.steps} />
            {unsent && <p class="said">You said “{s.heard}”</p>}
            <div class="btns">
              {needsModel(s.error) && <Button size="sm" kind="primary" icon="gear" onClick={connectModel}>Add a model</Button>}
              <Button size="sm" kind={needsModel(s.error) ? "" : "primary"} icon={s.error.kind === "mic_grant" ? "mic" : unsent ? "send" : "refresh"} onClick={() => void v.call("retry")}>{s.error.kind === "mic_grant" ? "Allow microphone" : unsent ? "Send again" : "Try again"}</Button>
              {((unsent && !needsModel(s.error)) || isStillHeard(s.error)) && <Button size="sm" icon="mic" onClick={() => void v.call("orb")}>Say it again</Button>}
              {unsent && <Button size="sm" icon="copy" onClick={() => void copyWords(unsentWords || s.heard).then((ok) => mini.ui.toast(ok ? COPIED : COPY_FAILED))}>{COPY_LABEL}</Button>}
              {unsent && <Button size="sm" icon="send" onClick={() => sendWords(unsentWords || s.heard, "")}>Send to…</Button>}
              {(s.error.kind === "mic_missing" || s.error.kind === "no_speech") && <Button size="sm" icon="gear" onClick={() => { void v.call("end"); onSettings("device"); }}>Choose input device</Button>}
              {s.error.kind === "transcribe" && <Button size="sm" icon="gear" onClick={openModels}>Models</Button>}
              <Button size="sm" kind="ghost" onClick={() => void v.call("end")}>Dismiss</Button>
            </div>
            {unsent && <KeepAs text={unsentWords || s.heard} />}
          </section>
        )
      )}

      {!call && (s.phase !== "listening" || intoBox) && <WriteDown speech={speech} canSpeak={idle && !setup} onSpeaking={setIntoBox} draft={typed} setDraft={setTyped} agent={agentOk !== false} who={bot ? who.title : "the Agent"} first={setup || s.error?.kind === "setup"} ask={ask} />}
      {idle && often && agentOk !== false && <OftenAsks often={often} ask={ask} />}

      <MessageList show={showMessage} list={messages} call={v.call} busy={!idle && s.phase !== "answering"} saying={s.phase === "answering" && s.speaking ? s.text : ""} />
      <HistoryList s={{ ...s, history: recent }} call={v.call} pill={(agent) => <AgentPill status={agent} />} onOpenAgent={() => void openAgent()} onKeep={keepInNotes} onCopy={copyWords} onSend={(row) => void sendRow(row)} keep={(row) => <KeepAs text={row.text} words={(to) => wordsOf(row.id, to)} />} wordsOf={wordsOf} fix={agentOk === false ? undefined : { who: who.title, send: ask }} often={agentOk === false ? undefined : often}
        onKeepFix={fixes?.add} chats={chats} onOpenChat={(chat) => void openAgent(false, chat)} onMore={(id) => v.call("more", { id }) as Promise<AskResult | undefined>}
        onRemove={async ({ id, at }) => did(await v.call("forget", { id, at }))} onPutBack={async () => did(await v.call("putBack"))} />
      {fresh && <Starters setup={setup} onPage={onPage} canRead={canRead} />}
    </div>
  );
}

/** VOI-05: the exact steps to allow or find the microphone, in order (Mini has no way to open the system's settings for the person). */
export function ErrorSteps({ steps }: { steps?: readonly string[] }) {
  if (!steps?.length) return null;
  return <ol class="err-steps" aria-label="What to do">{steps.map((t) => <li key={t}>{path(t)}</li>)}</ol>;
}

// ------------------------------------------------------------------ settings

function PackRow({ p, act }: { p: SpeechPack; act: (op: "install" | "cancel" | "remove", id: string) => void }) {
  const n = p.state === "installing" ? percent(p) : null;
  // Said once for each change of state: the megabytes count up every second, and were read out every time.
  const [said, setSaid] = useState(""), was = useRef(p.state);
  // Install makes room for the progress under it. That it is done comes by itself, minutes later: what is new fades in, and the tick pops once.
  const words = useRef<HTMLDivElement>(null), row = useRef<HTMLLIElement>(null);
  useMakesRoom(words, p.state === "installing" ? "bar" : "", ":scope > .pack-bar");
  useLayoutEffect(() => {
    if (was.current === p.state) return;
    for (const el of row.current?.querySelectorAll<HTMLElement>(":scope > button, .pack-status > span") ?? []) arrive(el);
    const tick = p.state === "installed" ? row.current?.querySelector<HTMLElement>(".pack-status > svg") : null;
    if (tick) bump(tick);
  }, [p.state]);
  useEffect(() => {
    if (was.current === p.state) return;
    was.current = p.state;
    setSaid(p.state === "installing" ? `Downloading ${p.name}.` : `${p.name}: ${packStatus(p)}`);
  }, [p.state]);
  return (
    <li ref={row} class="pack">
      <div ref={words} class="pack-text">
        <strong>{p.role === "transcribe" ? "Speech to text" : "Voice"} · {p.name}</strong>
        <span class="muted">{p.detail}</span>
        <span class="pack-status num" data-state={p.state}>{p.state === "installed" ? <Icon name="check" size={14} /> : p.state === "failed" ? <Icon name="warn" size={14} /> : null}<span>{packStatus(p)}</span></span>
        {p.state === "installing" && <div class="pack-bar" role="progressbar" aria-label={`Downloading ${p.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={n ?? undefined}><i style={{ transform: `scaleX(${(n ?? 0) / 100})` }} /></div>}
        <span class="sr-only" role="status">{said}</span>
        {p.notice && p.state !== "unsupported" && <span class="muted pack-notice">{p.notice}</span>}
      </div>
      {p.state === "installing" ? <Button size="sm" kind="ghost" onClick={() => act("cancel", p.id)}>Cancel</Button>
        : p.state === "installed" ? <Button size="sm" kind="ghost" onClick={() => act("remove", p.id)}>Remove</Button>
        : p.state === "unsupported" ? null
        : <Button size="sm" onClick={() => act("install", p.id)}>{p.state === "failed" ? "Try again" : "Install"}</Button>}
    </li>
  );
}

/** The settings "More voice options" holds: when one of them is not at its default, the fold opens by itself. */
const FOLDED: readonly (keyof VoiceSettings)[] = ["keepCount", "wake", "afterReply", "autoSend", "noiseGate", "inputDevice", "speakProvider", "voice", "rate", "narrate", "narration"];

function SettingsView({ v, host, cfg, save, err, focus, onDone, onWords }: { onWords: () => void; v: VoiceView; host: Host; cfg: VoiceSettings; save: (p: Partial<VoiceSettings>) => Promise<boolean>; err: string | null; focus?: SettingsRow | null; onDone: () => void }) {
  const [providers, setProviders] = useState<SpeechProvider[]>([]);
  const [inputs, setInputs] = useState<InputDevice[]>([]);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [speakerList, setSpeakerList] = useState<Speaker[]>([]);
  /** The speech models were read: until then nothing says there is none, and nothing opens because of it. */
  const [looked, setLooked] = useState(false);
  const tts = host.platform.tts;
  const speaker = chooseSpeaker(cfg, speakerList, host.browserVoice);
  const canSpeak = !!tts && speaker.engine !== "none";
  const ownVoice = speaker.engine === "server";
  const [packs, setPacks] = useState<SpeechPacks | null>(null);
  const [packErr, setPackErr] = useState<string | null>(null);
  /** "Hear it" is playing its sample, so the button stops it. Leaving Settings stops it too. */
  const [trying, setTrying] = useState(false);
  const tryVoice = () => {
    if (!tts) return;
    if (trying) { tts.cancel(); setTrying(false); return; }
    setTrying(true);
    tts.speak("This is how Mini will sound.", { voice: cfg.voice, rate: cfg.rate, lang: cfg.language || undefined, provider: speaker.provider }, () => setTrying(false));
  };
  const tryingNow = useRef(false);
  tryingNow.current = trying;
  useEffect(() => () => { if (tryingNow.current) tts?.cancel(); }, []);
  const loadSpeech = () => host.speech().then((c) => { setProviders(c.listeners); setSpeakerList(c.speakers); }).catch(() => { setProviders([]); setSpeakerList([]); }).then(() => setLooked(true));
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
  /** The model that is about to be removed: the question comes first, since getting it back is a long download. */
  const [removing, setRemoving] = useState<SpeechPack | null>(null);
  const packDo = (op: "install" | "cancel" | "remove", id: string) => {
    setPackErr(null);
    void host.pack(op, id).then(setPacks).catch((e: unknown) => setPackErr(said(e)));
  };
  useEffect(() => {
    void listInputs().then(setInputs);
    void host.packs().then(setPacks).catch(() => setPacks(null));
    const off = tts?.onVoices(() => setVoices(tts.voices()));
    if (tts) setVoices(tts.voices());
    return () => off?.();
  }, []);
  const providerOptions = useMemo(() => {
    const o = [{ value: "", label: "Automatic" }, ...providers.map((x) => ({ value: x.id, label: `${nameOf(x)} · ${x.model}` }))];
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
    const o = [{ value: "", label: host.browserVoice ? "Built-in voice" : "Automatic" }, ...speakerList.map((x) => ({ value: x.id, label: `${nameOf(x)} · ${x.model}` }))];
    if (cfg.speakProvider && !o.some((x) => x.value === cfg.speakProvider)) o.push({ value: cfg.speakProvider, label: `${cfg.speakProvider} (not found)` });
    return o;
  }, [speakerList, cfg.speakProvider]);
  const voiceOptions = useMemo(() => [{ value: "", label: "Default voice" }, ...voices.map((x) => ({ value: x.name, label: `${x.name} · ${x.lang}` })), ...(cfg.voice && !voices.some((x) => x.name === cfg.voice) ? [{ value: cfg.voice, label: `${cfg.voice} (not installed)` }] : [])], [voices, cfg.voice]);
  const sc = v.state.shortcut;
  // A choice of one is not a choice; the row still shows when a card asked for it ("Choose input device").
  const showDevice = inputs.length > 1 || cfg.inputDevice !== "" || focus === "device";
  // With nothing on this device that can speak, every row there would be a control that does nothing: Speak replies says what to add.
  const speaking = !!tts && (cfg.speakReplies || cfg.speakProvider !== "" || focus === "speaker") && (canSpeak || !looked || cfg.speakProvider !== "" || focus === "speaker");
  const autoOpen = focus === "device" || focus === "speaker"
    || focus === "packs" || (looked && providers.length === 0 && !!packs && installable(packs))
    || installing || !!packs?.items.some((p) => p.state === "failed") || !!packErr
    || FOLDED.some((k) => cfg[k] !== DEFAULTS[k]);
  const [moreOpen, setMoreOpen] = useState(autoOpen);
  useEffect(() => { if (autoOpen) setMoreOpen(true); }, [autoOpen]);
  // Opened for one setting (a card's button): bring it into view and put the keyboard on its control, once, as soon as it is shown
  // (a row inside "More voice options" waits for the fold to open).
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || focused.current === focus) return;
    const row = document.querySelector<HTMLElement>(`[data-voice-row="${focus}"]`);
    if (!row || row.closest(".vkeep[hidden]")) return;
    focused.current = focus;
    row.scrollIntoView?.({ block: "center" });
    row.querySelector<HTMLElement>("button, select, input, [tabindex]")?.focus();
  }, [focus, moreOpen, showDevice, !!packs]);

  return (
    <div class="vbody settings">
      <div class="caprow"><h2 class="h2">{inShell() ? "Settings" : "Voice"}</h2><Button size="sm" kind="ghost" icon="left" onClick={onDone}>Done</Button></div>
      <div>
        <div data-voice-row="shortcut">
          <SettingRow first title="Talk shortcut" sub="Hold to talk, let go to send. A quick press keeps listening. Works wherever Mini has the keyboard; on the desktop it works from other apps too."
            control={<ShortcutRecorder value={cfg.shortcut} onChange={(shortcut) => save({ shortcut })} />} />
          {!sc.supported && <p class="muted vnote">{sc.reason || "System-wide shortcuts do not work in this session."} The shortcut works while Mini is the active window.</p>}
        </div>
        <div class="vwide" data-voice-row="provider">
          <SettingRow title="Speech recognition"
            sub={!looked ? "Audio goes only to the service you pick." : providers.length === 0 ? <>No voice model yet. <LinkButton size="inline" onClick={openModels}>Set one up in Settings › Agent › Models</LinkButton>{packs && installable(packs) ? " or download one under More voice options." : ""}</> : <>Currently using {chooseEngine(cfg, providers, !!host.platform.webSpeech).label}. Audio goes only to the service you pick.</>}
            control={<Select label="Speech recognition" width={textPx(210)} value={cfg.provider} options={providerOptions} onChange={(x) => save({ provider: x })} />} />
        </div>
        <div class="vwide"><SettingRow title="Language" sub="Used for recognition and replies. Automatic lets the model detect it." control={<Select label="Language" width={textPx(210)} value={cfg.language} options={LANGUAGES} onChange={(x) => save({ language: x })} />} /></div>
        <div data-voice-row="words"><SettingRow title="Words and snippets" sub="Names spelled right, phrases that write a saved text, and a writing style for each app." control={<Button size="sm" icon="right" label="Open Words and snippets" onClick={onWords}>Open</Button>} /></div>
        <SettingRow title="Speak replies" sub={canSpeak || !looked ? "Read Mini's answers and confirmations aloud." : <>This device has no voice of its own. <LinkButton size="inline" onClick={openModels}>Add one in Settings › Agent › Models</LinkButton></>} control={<Toggle on={canSpeak && cfg.speakReplies} label="Speak replies" disabled={!canSpeak} onChange={(x) => save({ speakReplies: x })} />} />
        <SettingRow title={`Keep my last ${cfg.keepCount} transcripts`} sub={`The words of your last ${cfg.keepCount} requests, when you said them and which bot they went to, for Recent and the Voice widget. They stay in Mini and no recording is kept. Turning this off deletes them.`} control={<Toggle on={cfg.keepRecent} label={`Keep my last ${cfg.keepCount} transcripts`} onChange={(x) => save({ keepRecent: x })} />} />
        <Disclosure class="vmore" title="More voice options" sub="Listening, speaking and speech on this device" open={moreOpen} onToggle={setMoreOpen}>
          <h3 class="packs-h vgroup-h">Listening</h3>
          <div class="vwide"><SettingRow first title="When a session starts" sub="Listen at once, or wait until you tap the microphone." control={<Select label="When a session starts" width={textPx(150)} value={cfg.wake} options={[{ value: "listen", label: "Listen at once" }, { value: "tap", label: "Wait for a tap" }]} onChange={(x) => save({ wake: x as VoiceSettings["wake"] })} />} /></div>
          <div class="vwide"><SettingRow title="After Mini answers" sub="Close, or keep listening for more." control={<Select label="After Mini answers" width={textPx(150)} value={cfg.afterReply} options={[{ value: "close", label: "Close" }, { value: "listen", label: "Keep listening" }]} onChange={(x) => save({ afterReply: x as VoiceSettings["afterReply"] })} />} /></div>
          <SettingRow title="Send after I stop talking" sub="Send what you said after two seconds of silence." control={<Toggle on={cfg.autoSend} label="Send after I stop talking" onChange={(x) => save({ autoSend: x })} />} />
          <SettingRow title="Ignore noise and echo" sub="Learn the room's noise and skip Mini's own voice, so a fan or the speakers do not count as you talking." control={<Toggle on={cfg.noiseGate} label="Ignore noise and echo" onChange={(x) => save({ noiseGate: x })} />} />
          {cfg.keepRecent && <SettingRow title="How many transcripts to keep" sub="More lets you find something you said days ago. Fewer deletes the older ones." control={<Select label="How many transcripts to keep" width={textPx(150)} value={String(cfg.keepCount)} options={KEEP_COUNTS.map((n) => ({ value: String(n), label: `The last ${n}` }))} onChange={(x) => save({ keepCount: Number(x) as VoiceSettings["keepCount"] })} />} />}
          {showDevice && (
            <div class="vwide" data-voice-row="device">
              <SettingRow title="Input device" sub="Microphone to record from." control={<Select label="Input device" width={textPx(190)} value={cfg.inputDevice} options={deviceOptions} onChange={(x) => save({ inputDevice: x })} />} />
            </div>
          )}
          {speaking && (
            <>
              <h3 class="packs-h vgroup-h">Speaking</h3>
              <div class="vwide" data-voice-row="speaker"><SettingRow first title="Speak with"
                sub={ownVoice ? <>Replies are sent as text to {speaker.label} and come back as audio.</> : host.browserVoice ? "The voice built into this device works offline. An AI service with a voice can speak instead." : "The AI service that reads replies aloud."}
                control={<Select label="Speak with" width={textPx(210)} value={cfg.speakProvider} options={speakerOptions} disabled={!tts} onChange={(x) => save({ speakProvider: x })} />} /></div>
              {!ownVoice && <div class="vwide"><SettingRow title="Voice" sub="Used for spoken replies." control={<Select label="Voice" width={textPx(190)} value={cfg.voice} options={voiceOptions} disabled={!canSpeak} onChange={(x) => save({ voice: x })} />} /></div>}
              <SettingRow title="Speaking rate" sub="1× is normal speed." control={
                <div class="rate">
                  <Select label="Speaking rate" width={textPx(110)} value={String(RATES.includes(cfg.rate) ? cfg.rate : 1)} options={RATES.map((r) => ({ value: String(r), label: `${r}×` }))} disabled={!canSpeak} onChange={(x) => save({ rate: Number(x) })} />
                  <Button size="sm" icon={trying ? "stop" : "play"} disabled={!canSpeak} onClick={tryVoice}>{trying ? "Stop" : "Hear it"}</Button>
                </div>} />
              <SettingRow title="Say what it is doing" sub="A short “On it.” while the agent works." control={<Toggle on={canSpeak && cfg.speakReplies && cfg.narrate} label="Say what it is doing" disabled={!canSpeak || !cfg.speakReplies} onChange={(x) => save({ narrate: x })} />} />
              {cfg.labsNarrateSteps && (
                <div class="vwide"><SettingRow title="How much to say" sub={ownVoice ? <>Each step's title is sent as text to {speaker.label} to be spoken.</> : "One line when your words go to the Agent, or a short line for each step it takes."}
                  control={<Select label="How much to say" width={textPx(150)} value={cfg.narration} disabled={!canSpeak || !cfg.speakReplies || !cfg.narrate} options={[{ value: "line", label: "One line" }, { value: "steps", label: "Each step" }]} onChange={(x) => save({ narration: x === "steps" ? "steps" : "line" })} />} /></div>
              )}
            </>
          )}
          {packs && packs.items.length > 0 && (
            <section class="packs" aria-label="Speech on this device" data-voice-row="packs">
              <h3 class="packs-h">Speech on this device</h3>
              {packs.items.every((p) => p.state === "unsupported")
                ? <p class="sub packs-sub">Speech models cannot be downloaded to this kind of computer yet. An AI service or a local server in Settings › Agent › Models works.</p>
                : <>
                  <p class="sub packs-sub">Download a model and your voice never leaves this computer. Nothing else to set up.</p>
                  {packErr && <Banner tone="warn" role="alert">{packErr}</Banner>}
                  <ul class="packlist">{packs.items.map((p) => <PackRow key={p.id} p={p} act={(op, id) => { if (op === "remove") setRemoving(p); else packDo(op, id); }} />)}</ul>
                </>}
            </section>
          )}
        </Disclosure>
      </div>
      {removing && (
        <Dialog alert width={400} title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}
          sub={`It is deleted from this computer. ${removing.role === "transcribe" ? "To talk to Voice with it again" : "To hear this voice again"}, you would have to download it again.`}
          footer={<><Button onClick={() => setRemoving(null)}>Cancel</Button><Button kind="danger" onClick={() => { packDo("remove", removing.id); setRemoving(null); }}>Remove</Button></>} />
      )}
      {err && <div class="save-err"><Banner tone="warn" role="alert" title="That change was not saved">{err}</Banner></div>}
    </div>
  );
}
