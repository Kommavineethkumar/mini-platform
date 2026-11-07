// The island: the bar (orb, the words, Mute / Done) and the stage (the same orb large, the words large), one picture that the shell's
// clip-path reveals. What is drawn is `Scene`'s job; this file is the markup, the buttons and the keys.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { IslandModeEvent } from "@mini/sdk";
import type { IslandController } from "../controller";
import { copyFor, tailStart } from "../core/copy";
import { isDown, isEndKey, isMuteKey, isUp, shortcutLabel } from "../core/keys";
import type { ModeClient } from "../core/modes";
import type { Face, VoiceSettings } from "../core/types";
import { Scene } from "./scene";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export interface IslandProps {
  ctl: IslandController;
  modes: ModeClient;
  settings: { current: VoiceSettings };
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

const orbLabel = (f: Face) => f === "listening" ? "Send what I said" : f === "thinking" ? "Working" : f === "muted" ? "Muted" : f === "starting" ? "Starting" : "Start listening";

export function Island({ ctl, modes, settings, openSettings }: IslandProps) {
  const [, setN] = useState(0);
  const tick = () => setN((n) => n + 1);
  const root = useRef<HTMLDivElement>(null);
  const night = useRef<HTMLCanvasElement>(null);
  const aurora = useRef<HTMLCanvasElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const orbBox = useRef<HTMLButtonElement>(null);
  const barUi = useRef<HTMLDivElement>(null);
  const stageUi = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);

  useEffect(() => {
    const els = { root: root.current!, night: night.current!, aurora: aurora.current!, wave: wave.current!, orbBox: orbBox.current!, barUi: barUi.current!, stageUi: stageUi.current! };
    const sc = new Scene(els);
    scene.current = sc;
    sc.inputs = () => ({ face: ctl.face, speaking: ctl.speaking, level: ctl.level, levels: ctl.levels });
    sc.setDark(document.documentElement.classList.contains("dark"));
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    sc.setStill(!!mq?.matches);
    const onMq = () => sc.setStill(!!mq?.matches);
    mq?.addEventListener?.("change", onMq);

    const follow = (e: IslandModeEvent) => {
      sc.setSafeLeft(e.safeLeft);
      els.root.style.setProperty("--chip-r", `${e.chip.right + e.chip.width}px`);
      if (e.phase === "start") {
        if (e.mode === "stage") sc.startFold(0, e.durationMs, e.reduceMotion);
        else if (e.from === "stage") sc.startFold(1, e.durationMs, e.reduceMotion);
      } else if (e.phase === "end") sc.settleFold(e.mode === "stage" ? 0 : 1);
    };
    const info = modes.state.info;
    if (info) follow({ ...info, phase: "end", mode: modes.state.mode });
    const offEv = modes.events(follow);
    const offMode = modes.subscribe(() => tick());
    const offCtl = ctl.subscribe(() => { tick(); sc.wake(); });
    const ro = new ResizeObserver(() => sc.resize());
    ro.observe(els.root);
    const offTheme = mini.on("theme", (t: string) => sc.setDark(t === "dark"));
    const offVis = mini.on("visibility", (v: boolean) => sc.setVisible(!!v));
    const onDoc = () => sc.wake();
    document.addEventListener("visibilitychange", onDoc);

    // ---- keys, for when the iframe has the keyboard (the shell handles them when it has it)
    let held = false;
    const down = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const key = settings.current.shortcut;
      if (isDown(e, key)) {
        e.preventDefault();
        if (!e.repeat && !held) { held = true; void ctl.press("shortcut"); }
        return;
      }
      if (!ctl.open) return;
      if (e.key === "Escape") { e.preventDefault(); if (modes.state.target === "stage") ctl.closeStage(); else ctl.end(); }
      else if (isMuteKey(e)) { e.preventDefault(); ctl.toggleMute(); }
      else if (isEndKey(e)) { e.preventDefault(); ctl.end(); }
    };
    const up = (e: KeyboardEvent) => { if (held && isUp(e, settings.current.shortcut)) { held = false; e.preventDefault(); ctl.release(); } };
    const blur = () => { if (held) { held = false; ctl.release(); } };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    sc.wake();
    return () => {
      offEv(); offMode(); offCtl(); ro.disconnect(); offTheme(); offVis();
      mq?.removeEventListener?.("change", onMq);
      document.removeEventListener("visibilitychange", onDoc);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      sc.dispose();
      scene.current = null;
    };
  }, []);

  const f = ctl.face;
  const s = ctl.s;
  const copy = copyFor(s, f, settings.current.wake);
  const stage = modes.state.target === "stage";
  const label = shortcutLabel(settings.current.shortcut, isMac);
  const words = copy.text.split(/\s+/).filter(Boolean);
  const barMax = Math.max(14, Math.floor((window.innerWidth - 296 - 12 - 76) / 7.6));
  const start = tailStart(words, barMax);
  const act = copy.action;
  const runAction = () => (act?.id === "settings" ? openSettings() : ctl.retry());
  const listening = f === "listening";
  const doneLabel = listening ? "Send" : "Done";

  return (
    <div ref={root} class="vi" data-face={f} data-soft={copy.soft ? "1" : undefined} data-stage={stage ? "1" : undefined}>
      <div class="vi-base" aria-hidden="true" />
      <canvas ref={night} class="vi-night" aria-hidden="true" />
      <canvas ref={aurora} class="vi-aurora" aria-hidden="true" />
      <canvas ref={wave} class="vi-wave" aria-hidden="true" />
      <button ref={orbBox} type="button" class="vi-orb" aria-label={orbLabel(f)} onClick={() => ctl.orbClick()} />

      <div ref={barUi} class="vi-bar">
        <div class="vi-cap">
          <span class="vi-status">{copy.status}</span>
          <span class="vi-text"><Words words={words.slice(start)} from={start} /></span>
        </div>
        <div class="vi-bar-btns">
          {act ? <button type="button" class="vi-btn" onClick={runAction}>{act.label}</button>
            : f !== "off" && <button type="button" class="vi-btn" aria-pressed={s.muted} onClick={() => ctl.toggleMute()}><Mic off={s.muted} />{copy.muteLabel}</button>}
          <button type="button" class="vi-btn vi-primary" onClick={() => ctl.done()}>{doneLabel}</button>
        </div>
      </div>

      <div ref={stageUi} class="vi-stage">
        <div class="vi-st-text">
          <div class="vi-st-status">{copy.status}</div>
          <p class="vi-st-words"><Words words={words} /></p>
        </div>
        <div class="vi-st-btns">
          {act && <button type="button" class="vi-btn vi-big" onClick={runAction}>{act.label}</button>}
          <button type="button" class="vi-btn vi-big" aria-pressed={s.muted} onClick={() => ctl.toggleMute()}><Mic off={s.muted} />{copy.muteLabel}</button>
          <button type="button" class="vi-btn vi-big vi-primary" onClick={() => ctl.done()}>{doneLabel}</button>
        </div>
        <div class="vi-st-hint"><kbd>{label}</kbd> hold to talk <span aria-hidden="true">·</span> <kbd>esc</kbd> fold back <span aria-hidden="true">·</span> <kbd>{isMac ? "⌘." : "Ctrl+."}</kbd> end</div>
      </div>

      <button type="button" class="vi-toggle" aria-label={stage ? "Fold back into the bar" : "Open the full window"} title={stage ? "Fold back" : "Open full window"} onClick={() => (stage ? ctl.closeStage() : ctl.openStage())}>
        <Expand stage={stage} />
      </button>
      <div class="vi-sr" role="status" aria-live="polite">{copy.status ? `${copy.status}. ${copy.text}` : ""}</div>
    </div>
  );
}
