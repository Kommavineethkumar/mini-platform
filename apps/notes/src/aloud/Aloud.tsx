// Read aloud, fetched the first time it starts: the bar at the foot of the note, the marks on the words being spoken, and the note
// keeping up with them. The bar owns the voice (speaker.ts): it starts as the bar appears and goes silent as it leaves. What is
// spoken is not told to a screen reader, which would talk over the voice; that it paused, stopped or cannot go on is.
import { Button, Icon, IconButton, platformKind, useExit } from "@mini/kit";
import { mini } from "@mini/sdk";
import { readAloudView } from "@mini/sdk/readAloud";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { BoxMarks } from "../find/marks";
import { noteBack } from "../sendTo";
import type { Mode, Ref } from "../ui/types";
import { ALOUD_KEY } from "./key";
import { SpeedMenu, VoiceMenu, type At } from "./Menus";
import { Follow } from "./follow";
import { leftWords, secondsLeft, sentencesOf } from "./model";
import { PageMarks, chosenOnPage, findOnPage } from "./page";
import { type Prefs, keepPrefs, prefsOf, readPrefs } from "./prefs";
import { Speaker, VOICES_MS, engineOf } from "./speaker";
import type { From } from "./useAloud";
import { howToAdd, isLocal, languageName, primary, voiceName, type VoiceLike } from "./voices";
import "./aloud.css";

const BOX_INK = { all: "note-aloud", here: "note-aloud-word", layer: "aloud-layer" };
const LONG = 40_000;
const person = (): string => (typeof navigator === "undefined" ? "en" : navigator.language || "en");

export interface AloudKeys { toggle: () => void }
export interface AloudProps {
  text: string; drawn: string; title: string; noteId: string | null; from: From; mode: Mode;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
  /** The key works from anywhere in the note while the bar is up. */
  keys: { current: AloudKeys | null };
  onClose: () => void;
}

/** A sentence back or on, as players draw it: a triangle at a line. */
const Skip = ({ on }: { on?: boolean }) => (
  <svg class="aloud-skip" data-on={on ? "" : undefined} viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M18 6.2v11.6L9 12z" /><path d="M6 6v12" fill="none" />
  </svg>
);

export function Aloud({ text, drawn, title, noteId, from, mode, taRef, previewRef, keys, onClose }: AloudProps) {
  const root = useRef<HTMLElement>(null), speaker = useRef<Speaker | null>(null), prefs = useRef<Prefs>(prefsOf(null)), follow = useRef<Follow | null>(null);
  const [, paint] = useState(0);
  const again = () => paint((n) => n + 1);
  const [menu, setMenu] = useState<{ which: "speed" | "voice"; at: At } | null>(null);
  const [said, say] = useState("");
  const latest = useRef(text); latest.current = text;
  useExit(root);

  useEffect(() => {
    let over = false, sp: Speaker | null = null;
    const silence = () => { over = true; sp?.leave(); };
    void readPrefs().then((kept) => {
      if (over) return;
      prefs.current = kept;
      const page = previewRef.current, picked = from.picked && page ? chosenOnPage(page, sentencesOf(latest.current), from.picked) : null;
      // The browser draws what is selected over everything else; the chosen words are lit as they are read instead.
      if (picked) document.getSelection()?.removeAllRanges();
      sp = speaker.current = new Speaker({ engine: engineOf(window), text: latest.current, from: picked?.from ?? from.pos, ...(picked ? { to: picked.to } : from.to === undefined ? {} : { to: from.to }), person: person(), rate: kept.rate, kept: kept.voices });
      sp.listen(again);
      sp.start();
      again();
    });
    // A page that goes keeps nothing talking behind it.
    window.addEventListener("pagehide", silence);
    let off: unknown;
    try { off = mini.on("lifecycle", ({ state }) => { if (state === "discarding") { silence(); onClose(); } }); } catch { /* an older shell */ }
    return () => { silence(); speaker.current = null; window.removeEventListener("pagehide", silence); if (typeof off === "function") off(); };
  }, []);
  // The next press is most often Pause, and with the keyboard on it that is Space.
  useEffect(() => { root.current?.querySelector<HTMLElement>("[data-play]")?.focus({ preventScroll: true }); }, []);
  // The bar became the message, or the other way round, under the keyboard: it stays here.
  const noVoice = speaker.current?.state.phase === "none";
  useEffect(() => { if (!document.activeElement || document.activeElement === document.body) root.current?.querySelector<HTMLElement>("[data-play], .aloud-acts button")?.focus({ preventScroll: true }); }, [noVoice]);
  useEffect(() => { keys.current = { toggle: () => speaker.current?.toggle() }; return () => { keys.current = null; }; }, []);
  // A long note takes a moment to read again, so that waits for a pause in typing. The marks move with their words meanwhile.
  useEffect(() => {
    if (text.length < LONG) { speaker.current?.change(text); return; }
    const t = window.setTimeout(() => speaker.current?.change(text), 400);
    return () => window.clearTimeout(t);
  }, [text]);

  const sp = speaker.current, state = sp?.state, phase = state?.phase ?? "looking", spot = sp?.spot() ?? null;
  const reading = phase === "reading" || phase === "looking";
  const none = phase === "none";

  // ---- the marks, and keeping up
  const box = useRef<BoxMarks | null>(null), page = useRef<PageMarks | null>(null), at = useRef<{ top: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const ta = mode === "preview" ? null : taRef.current, preview = mode === "write" ? null : previewRef.current, scrolls = ta ?? preview;
    if (ta) box.current = new BoxMarks(ta, BOX_INK);
    if (preview) page.current = new PageMarks(preview);
    if (scrolls) follow.current = new Follow(scrolls, () => at.current, () => {
      const bar = root.current?.getBoundingClientRect(), b = scrolls.getBoundingClientRect();
      return bar && bar.height > 0 ? Math.max(0, Math.min(b.height / 2, b.bottom - bar.top + 8)) : 0;
    }, again);
    return () => { follow.current?.leave(); follow.current = null; box.current?.leave(); box.current = null; page.current?.leave(); page.current = null; };
  }, [mode]);
  const s = spot?.sentence, w = spot?.word, saidAt = spot?.said;
  useLayoutEffect(() => {
    const b = box.current, p = page.current, preview = previewRef.current;
    if (sp && sp.text !== text) { b?.set(taRef.current?.value ?? ""); return; }
    at.current = null;
    const found = p && preview && s && sp && state ? findOnPage(preview, sp.list, state.index, saidAt ?? null) : null;
    p?.draw(found?.sentence ?? null, found?.word ?? null);
    if (b) {
      b.set(taRef.current?.value ?? "");
      b.draw(s ? [{ from: s.from, to: s.to }, ...(w ? [w] : [])] : [], w ? 1 : -1);
      if (s) at.current = b.place(w ?? { from: s.from, to: Math.min(s.to, s.from + 1) });
    } else if (preview && found) {
      const r = (found.word ?? found.sentence ?? found.block).getClientRects?.()[0], top = preview.getBoundingClientRect().top + preview.clientTop - preview.scrollTop;
      if (r) at.current = { top: r.top - top, bottom: r.bottom - top };
    }
    if (s) follow.current?.next();
  }, [s, w?.from, w?.to, drawn, text, mode, phase]);

  // ---- what a screen reader hears
  const was = useRef(phase);
  useEffect(() => {
    const before = was.current; was.current = phase;
    if (before === phase) return;
    if (phase === "paused" && !state?.trying) say("Paused");
    else if (phase === "reading" && before === "paused") say("Reading");
    else if (phase === "ended") say(sp?.range ? "That was the end of the selected words." : "That was the end of the note.");
    else say("");
  }, [phase]);

  const closeMenu = (which: "speed" | "voice") => { sp?.stopSample(); setMenu(null); root.current?.querySelector<HTMLElement>(`[data-menu="${which}"]`)?.focus({ preventScroll: true }); };
  const openMenu = (which: "speed" | "voice") => (e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu?.which === which ? null : { which, at: { right: b.right, left: b.left, top: (root.current?.getBoundingClientRect().top ?? b.top) - 8 } }); };
  const save = (next: Partial<Prefs>) => { prefs.current = { ...prefs.current, ...next }; keepPrefs(prefs.current); };
  const chooseVoice = (v: VoiceLike) => { if (!sp) return; sp.setVoice(v); save({ voices: { ...prefs.current.voices, [primary(sp.lang)]: v.voiceURI } }); say(isLocal(v) ? `${voiceName(v)} reads now.` : `${voiceName(v)} reads now. It is an online voice.`); };
  const chooseRate = (rate: number) => { sp?.setRate(rate); save({ rate }); };

  const voice = state?.voice ?? null, away = follow.current?.away && s ? follow.current.away : "", rate = state?.rate ?? prefs.current.rate;
  const count = sp?.list.length ?? 0, place = sp?.place;
  const left = sp && state && place && count ? secondsLeft(sp.list, state.index, place.at, rate, place.pace) : 0;
  const whole = useMemo(() => (sp ? secondsLeft(sp.list, 0, 0, 1) : 0), [sp?.list]);
  const share = phase === "ended" ? 1 : whole ? Math.min(1, Math.max(0, 1 - (left * rate) / (whole * (14.5 / (place?.pace ?? 14.5))))) : 0;
  // Looking for voices takes a moment at most, and is said only when it does.
  const [slow, setSlow] = useState(false);
  useEffect(() => { if (phase !== "looking") { setSlow(false); return; } const t = window.setTimeout(() => setSlow(true), Math.min(500, VOICES_MS)); return () => window.clearTimeout(t); }, [phase]);
  const line = state?.problem ? "" : phase === "ended" ? (sp?.range ? "End of the selected words" : "End of the note") : phase === "looking" ? (slow ? "Looking for a voice…" : "Getting ready…") : leftWords(left);
  const toVoice = async () => {
    const view = readAloudView("dev.mini.notes", { text: (sp?.list ?? []).map((x) => x.say).join("\n"), title: title || "Note", ...(noteId ? { back: noteBack(noteId) } : {}) });
    try { if (view) await mini.ui.openView(view); onClose(); } catch { void mini.ui.toastError("Voice could not be opened. Is it installed?"); }
  };
  const lang = sp ? languageName(sp.lang, person()) : "";

  return (
    <>
      {away && <Button size="sm" class="aloud-back" icon={away === "up" ? "up" : "down"} onClick={() => { follow.current?.back(); root.current?.querySelector<HTMLElement>("[data-play]")?.focus({ preventScroll: true }); }}>Back to where it reads</Button>}
      <section ref={root} class={`aloud-bar${none ? " none" : ""}`} aria-label="Read aloud" data-phase={phase} data-not-note="" data-mini-region="editor/read-aloud" data-mini-region-label="Read aloud"
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || none) return;
          const on = getComputedStyle(e.currentTarget).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); sp?.move(e.key === on ? 1 : -1); }
        }}>
        {!none && <span class="aloud-share" role="progressbar" aria-label="Read so far" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-valuetext={line || undefined}><i style={{ transform: `scaleX(${share})` }} /></span>}
        {none ? (
          <div class="aloud-none" role="status">
            <span class="aloud-tile" aria-hidden="true"><Icon name="mute" size={18} /></span>
            <div class="aloud-why">
              <strong>{state?.none === "online" ? "Only online voices here" : state?.none === "language" ? `No voice for ${lang}` : "No voice to read with"}</strong>
              <p>{state?.none === "online" ? "An online voice sends the words it reads to its maker, so none starts by itself. Choose one if that is fine for this note." : state?.none === "language" ? `No voice on this computer reads ${lang}. ${howToAdd(platformKind())}` : `${platformKind() === "linux" ? "Linux often comes without a voice." : "This computer has no voice yet."} ${howToAdd(platformKind())} Mini’s Voice app may have one to download.`}</p>
              <div class="aloud-acts">
                {state?.none === "online" ? <Button size="sm" kind="primary" haspopup="dialog" expanded={!!menu} onClick={openMenu("voice")}>Choose a voice</Button> : <Button size="sm" kind="primary" icon="refresh" onClick={() => sp?.play()}>Look again</Button>}
                {state?.none === "language" && <Button size="sm" haspopup="dialog" expanded={!!menu} onClick={openMenu("voice")}>Choose another voice</Button>}
                <Button size="sm" icon="speaker" title="Mini’s Voice app can download a voice of its own" onClick={() => void toVoice()}>Open in Voice</Button>
              </div>
            </div>
            <IconButton icon="x" label="Close read aloud" shortcut="Escape" onClick={onClose} />
          </div>
        ) : (
          <>
            {state?.problem && <p class="aloud-problem" role="alert"><Icon name="warn" size={13} />{state.problem}</p>}
            <div class="aloud-keys">
              <span class="aloud-player">
                <button type="button" class="aloud-key" aria-label="Back one sentence" title="Back one sentence" disabled={!count} onClick={() => sp?.move(-1)}><Skip /></button>
                <button type="button" class="aloud-key aloud-play" data-play="" aria-label={reading ? "Pause" : phase === "ended" ? "Read again" : "Play"} aria-keyshortcuts={ALOUD_KEY.replace("Mod", platformKind() === "mac" ? "Meta" : "Control")} title={reading ? "Pause (Space)" : phase === "ended" ? "Read again" : "Play (Space)"} disabled={!count && !!sp} onClick={() => sp?.toggle()}><Icon name={reading ? "pause" : "play"} size={16} /></button>
                <button type="button" class="aloud-key" aria-label="On one sentence" title="On one sentence" disabled={!count} onClick={() => sp?.move(1)}><Skip on /></button>
              </span>
              <span class="aloud-left"><span class="aloud-wave" data-on={phase === "reading" ? "" : undefined} aria-hidden="true"><i /><i /><i /></span><span>{line}</span></span>
              <span class="aloud-choices">
                <button type="button" class="aloud-pick aloud-rate" data-menu="speed" aria-label={`Speed, ${rate} times`} title="Speed" aria-haspopup="dialog" aria-expanded={menu?.which === "speed"} onClick={openMenu("speed")}><bdi dir="ltr">{rate}×</bdi></button>
                <button type="button" class="aloud-pick aloud-voice" data-menu="voice" aria-label={voice ? `Voice, ${voiceName(voice)}${isLocal(voice) ? "" : ", online"}` : "Voice"} title={voice ? `Voice: ${voiceName(voice)}` : "Voice"} aria-haspopup="dialog" aria-expanded={menu?.which === "voice"} onClick={openMenu("voice")}>
                  <Icon name={voice && !isLocal(voice) ? "cloud" : "speaker"} size={14} /><span>{voice ? voiceName(voice) : "Voice"}</span><Icon name="down" size={11} />
                </button>
                <IconButton icon="x" label="Close read aloud" shortcut="Escape" onClick={onClose} />
              </span>
            </div>
            {voice && !isLocal(voice) && <p class="aloud-online"><Icon name="cloud" size={12} />{voiceName(voice)} is an online voice: the words it reads are sent to its maker.</p>}
          </>
        )}
        <span class="sr-only" role="status">{said}</span>
      </section>
      {menu?.which === "speed" && <SpeedMenu at={menu.at} rate={rate} onRate={chooseRate} onClose={() => closeMenu("speed")} />}
      {menu?.which === "voice" && sp && <VoiceMenu at={menu.at} voices={sp.voices()} lang={sp.lang} person={person()} chosen={voice} trying={state?.trying ?? ""} onTry={(v) => sp.sample(v)} onVoice={chooseVoice} onClose={() => closeMenu("voice")} />}
    </>
  );
}
