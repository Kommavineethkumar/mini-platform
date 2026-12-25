// The voice surface: the bar (orb, the words, Mute / Done) and the stage (the same orb large, the words large), one picture that the
// shell's clip-path reveals. What is drawn is `Scene`'s job; this file is the markup, the buttons and the keys. It draws what Voice
// publishes (`voice.session`) and sends the person's presses back as calls; it holds no session of its own.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { IslandModeEvent } from "@mini/sdk";
import { reducedMotion } from "@mini/kit";
import { isDown, isUp, shortcutLabel, detectPlatform } from "@mini/sdk/shortcut";
import { closingSeconds, type VoiceCall, type VoiceFace } from "@mini/sdk/voice-session";
import { isEndKey, isMuteKey, keyLabels } from "../core/keys";
import type { ModeClient } from "../core/modes";
import { tailStart } from "../core/words";
import type { VoiceFeed } from "../model/voiceFeed";
import { voiceSlot } from "../model/voiceSlot";
import { Scene } from "./scene";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const keys = keyLabels(isMac);

export interface VoiceProps {
  feed: VoiceFeed;
  modes: ModeClient;
  call(name: VoiceCall, args?: unknown): void;
  openSettings(): void;
}

const Mic = ({ off }: { off?: boolean }) => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="5.8" y="1.8" width="4.4" height="7.6" rx="2.2" /><path d="M3.4 7.6a4.6 4.6 0 0 0 9.2 0M8 12.2v2" />{off && <path d="M2.4 2.4l11.2 11.2" />}
  </svg>
);
const Expand = ({ stage }: { stage: boolean }) => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {stage ? <path d="M9.5 2.5v4h4M6.5 13.5v-4h-4M9.5 6.5l4-4M6.5 9.5l-4 4" /> : <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5l-4 4M2.5 13.5l4-4" />}
  </svg>
);

/** The words, one span each; a word keeps its key (its index in the whole text), so only new words slide in. */
function Words({ words, from = 0 }: { words: string[]; from?: number }) {
  return <>{words.map((w, i) => <span key={from + i} class="w" style={{ "--i": Math.min(i, 8) } as never}>{w}{" "}</span>)}</>;
}

/** Seconds left before Voice closes the session for silence (VOI-02), ticking while it counts down; null when it is not closing. */
function useClosingIn(closesAt: number | null): number | null {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (closesAt === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [closesAt]);
  return closingSeconds(closesAt, now);
}

/** The person's text size (`--text-scale`): bigger words are wider, so fewer of them fit the bar. */
const textScale = () => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")) || 1;

/** How long the words must stand still before they are told to a screen reader. */
export const SAY_AFTER_MS = 1000;

/**
 * What the status line tells a screen reader. The words on screen grow with every word heard or answered, so they are held
 * back until they stand still: while the person talks only "Listening" is said (it must not talk over them, or into the
 * microphone), and an answer is told once, whole.
 */
function useSaid(status: string, text: string, listening: boolean): string {
  const now = !status ? "" : listening ? `${status}.` : `${status}. ${text}`;
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!now) { setSaid(""); return; }
    const id = setTimeout(() => setSaid(now), listening ? 0 : SAY_AFTER_MS);
    return () => clearTimeout(id);
  }, [now, listening]);
  return said;
}

const orbLabel = (f: VoiceFace) => f === "listening" ? "Send what I said" : f === "thinking" ? "Working" : f === "muted" ? "Muted" : f === "starting" ? "Starting" : "Start listening";

export function VoiceSurface({ feed, modes, call, openSettings }: VoiceProps) {
  const [, setN] = useState(0);
  const tick = () => setN((n) => n + 1);
  const root = useRef<HTMLDivElement>(null);
  const night = useRef<HTMLCanvasElement>(null);
  const aurora = useRef<HTMLCanvasElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const caption = useRef<HTMLSpanElement>(null);
  const orbBox = useRef<HTMLButtonElement>(null);
  const barUi = useRef<HTMLDivElement>(null);
  const stageUi = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);

  useEffect(() => {
    const els = { root: root.current!, night: night.current!, aurora: aurora.current!, wave: wave.current!, words: caption.current!, orbBox: orbBox.current!, barUi: barUi.current!, stageUi: stageUi.current! };
    const sc = new Scene(els);
    scene.current = sc;
    sc.inputs = () => feed.inputs();
    sc.setDark(document.documentElement.classList.contains("dark"));
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    // Mini's own Reduce motion setting reaches this frame as html[data-motion], and may change while the orb is up.
    const onMq = () => sc.setStill(reducedMotion());
    onMq();
    mq?.addEventListener?.("change", onMq);
    const motion = new MutationObserver(onMq);
    motion.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });

    const follow = (e: IslandModeEvent) => {
      sc.setSafeLeft(e.safeLeft);
      els.root.style.setProperty("--safe-r", `${e.safeRight ?? 0}px`);
      sc.setChip(e.chip.right + e.chip.width);
      els.root.style.setProperty("--chip-r", `${e.chip.right + e.chip.width}px`);
      if (e.phase === "start") {
        if (e.mode === "stage") sc.startFold(0, e.durationMs, e.reduceMotion);
        else if (e.from === "stage") sc.startFold(1, e.durationMs, e.reduceMotion);
      } else if (e.phase === "end") sc.settleFold(e.mode === "stage" ? 0 : 1);
    };
    const info = modes.state.info;
    if (info) follow(modes.state.moving ? info : { ...info, phase: "end", mode: modes.state.mode });
    const offEv = modes.events(follow);
    const offMode = modes.subscribe(() => tick());
    const offFeed = feed.subscribe(() => { tick(); sc.wake(); });
    const ro = new ResizeObserver(() => sc.resize());
    ro.observe(els.root);
    const captionSize = new ResizeObserver(() => sc.layWave());
    captionSize.observe(status.current!);
    captionSize.observe(els.words);
    const offTheme = mini.on("theme", (t: string) => sc.setDark(t === "dark"));
    const offVis = mini.on("visibility", (v: boolean) => sc.setVisible(!!v));
    const onDoc = () => sc.wake();
    document.addEventListener("visibilitychange", onDoc);

    // ---- keys, for when the iframe has the keyboard (the shell handles them when it has it)
    let held = false;
    const down = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const key = feed.state.shortcut.accelerator;
      if (key && isDown(e, key)) {
        e.preventDefault();
        if (!e.repeat && !held) { held = true; call("press", { source: "island" }); }
        return;
      }
      if (!feed.open) return;
      if (e.key === "Escape") { e.preventDefault(); if (modes.state.target === "stage") void modes.request("bar").catch(() => {}); else call("end"); }
      else if (isMuteKey(e)) { e.preventDefault(); call("mute"); }
      else if (isEndKey(e)) { e.preventDefault(); call("end"); }
    };
    const up = (e: KeyboardEvent) => { const k = feed.state.shortcut.accelerator; if (held && k && isUp(e, k)) { held = false; e.preventDefault(); call("release"); } };
    const blur = () => { if (held) { held = false; call("release"); } };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    sc.wake();
    return () => {
      offEv(); offMode(); offFeed(); ro.disconnect(); captionSize.disconnect(); offTheme(); offVis();
      mq?.removeEventListener?.("change", onMq);
      motion.disconnect();
      document.removeEventListener("visibilitychange", onDoc);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      sc.dispose();
      scene.current = null;
    };
  }, []);

  const s = feed.state;
  const f = s.face;
  const closingIn = useClosingIn(f === "off" ? null : s.closesAt);
  const statusText = closingIn === null ? s.status : `Closing in ${closingIn} s`;
  const said = useSaid(s.status, s.text, f === "listening");
  const stage = modes.state.target === "stage";
  const label = shortcutLabel(s.shortcut.accelerator || "Mod+Shift+Space", detectPlatform());
  const words = s.text.split(/\s+/).filter(Boolean);
  const barMax = Math.max(14, Math.floor((window.innerWidth - 296 - 12 - 76) / (7.6 * textScale())));
  // What is being said slides along with its newest words in sight. What went wrong is read from its first word.
  const start = f === "error" ? 0 : tailStart(words, barMax);
  const act = s.action;
  const runAction = () => (act?.id === "settings" ? openSettings() : call("retry"));
  // The one button beside Done, the same in the bar and on the stage.
  const slot = voiceSlot({ action: !!act, closing: closingIn !== null, face: f });
  const slotButton = (cls: string) =>
    slot === "action" ? <button type="button" class={cls} onClick={runAction}>{act?.label}</button>
      : slot === "keep" ? <button type="button" class={cls} onClick={() => call("keep")}><Mic />Keep listening</button>
      : slot === "mute" ? <button type="button" class={cls} aria-pressed={s.muted} title={`${s.muteLabel} (${keys.mute})`} aria-keyshortcuts={keys.muteAria} onClick={() => call("mute")}><Mic off={s.muted} />{s.muteLabel}</button>
      : null;
  const listening = f === "listening";
  // On a call nobody presses Send (a pause does): the one button that matters is the one that ends it.
  const onCall = !!s.call && f !== "error";
  const doneLabel = onCall ? "Hang up" : listening ? "Send" : "Done";
  const done = () => call(onCall ? "end" : "done");
  const toggleStage = () => void modes.request(stage ? "bar" : "stage").catch(() => {});

  return (
    <div ref={root} class="vi" data-face={f} data-soft={s.soft ? "1" : undefined} data-stage={stage ? "1" : undefined}>
      <div class="vi-base" aria-hidden="true" />
      <div class="vi-light" aria-hidden="true">
        <canvas ref={night} class="vi-night" />
        <canvas ref={aurora} class="vi-aurora" />
        <canvas ref={wave} class="vi-wave" />
      </div>
      <button ref={orbBox} type="button" class="vi-orb" aria-label={orbLabel(f)} onClick={() => call("orb")} />

      <div ref={barUi} class="vi-bar">
        <div class="vi-cap">
          <span ref={status} class="vi-status">{statusText}</span>
          <span ref={caption} class="vi-text"><Words words={words.slice(start)} from={start} /></span>
        </div>
        <div class="vi-bar-btns">
          {slotButton("vi-btn")}
          <button type="button" class="vi-btn vi-primary" onClick={done}>{doneLabel}</button>
        </div>
      </div>

      <div ref={stageUi} class="vi-stage">
        <div class="vi-st-text">
          <div class="vi-st-status">{statusText}</div>
          <p class="vi-st-words"><Words words={words} /></p>
        </div>
        <div class="vi-st-btns">
          {slotButton("vi-btn vi-big")}
          <button type="button" class="vi-btn vi-big vi-primary" onClick={done}>{doneLabel}</button>
        </div>
        <div class="vi-st-hint"><kbd>{label}</kbd> hold to talk <span aria-hidden="true">·</span> <kbd>{keys.end}</kbd> {onCall ? "hang up" : "end voice"}</div>
      </div>

      <button type="button" class="vi-toggle" aria-label={stage ? "Back to the bar" : "Open full window"} title={stage ? "Back to the bar (esc)" : "Open full window"} aria-keyshortcuts={stage ? "Escape" : undefined} onClick={toggleStage}>
        <Expand stage={stage} />
      </button>
      <div class="vi-sr" role="status" aria-live="polite">{closingIn !== null ? "Voice closes soon for silence. Choose Keep listening to stay." : said}</div>
    </div>
  );
}
