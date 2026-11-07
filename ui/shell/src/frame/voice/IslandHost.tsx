// Hosts the Voice Island app's `bar` view (slot `topbar-island`) and lets it take over the top band or the whole content area.
//
// The iframe lives in a fixed wrapper. Settled in `bar` the wrapper is exactly the top band; in `stage` it is the whole content area
// (right of the sidebar, top to bottom). While it moves between the two the wrapper already has the stage's box, and only its
// `clip-path` animates (an inset of the stage, from the bar strip to everything), so the iframe is never resized mid-flight and the
// motion runs on the compositor. The app animates its own layers (night, orb, words) on the same curve from the `island.mode` message.
import "./voice.css";
import { useEffect, useRef } from "preact/hooks";
import { effect } from "@preact/signals";
import { AppFrame } from "../AppFrame";
import { frameById, framesOf, post, waitReady } from "../bridge";
import { micActive, micBridge } from "../micRuntime";
import { api } from "../../api/client";
import { apps, hooks, paletteOpen, sidebarMode, sidebarWidth, winH, winW } from "../../state/store";
import { VOICE_ISLAND_ID, parseModeRequest, voiceIslandApp, type TakeoverMode } from "../../state/island";
import { occlude } from "../../state/occlusion";
import { criticallyDamped, sampleCurve } from "./curve";
import { clipPath, geometry, type Geometry } from "./geometry";
import { ModeController, type Box, type ModeEnv, type PlayHandle } from "./modeController";
import { isDown, isUp, readShortcut } from "./shortcut";
import { shortcut, takeover, VOICE_ITEM_ID } from "./hostState";
import { pressVoice, releaseVoice, startVoice, voiceAvailable } from "./start";

const desktop = !!(window as any).__MINI__?.token;
const reduced = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const frames = (n: number) => new Promise<void>((resolve) => {
  let i = 0;
  const t = setTimeout(resolve, 160 * n); // a hidden window never paints: do not wait for it
  const step = () => { if (++i >= n) { clearTimeout(t); resolve(); } else requestAnimationFrame(step); };
  requestAnimationFrame(step);
});

export function currentGeometry(): Geometry {
  const m = sidebarMode.value;
  return geometry({ winW: winW.value, winH: winH.value, sbw: m === "full" ? sidebarWidth.value : m === "rail" ? 56 : 0, desktop, sidebarFull: m === "full" });
}

/** The DOM half of the mode change: place the wrapper, run the animation, report where it got to. */
function domEnv(wrap: () => HTMLDivElement | null, post: (msg: Record<string, unknown>) => void, visible: (on: boolean) => void): ModeEnv {
  let running: Animation | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => { clearTimeout(timer); running?.cancel(); running = null; };
  return {
    geometry: currentGeometry,
    reduceMotion: reduced,
    setBox(box: Box, amount: number) {
      const w = wrap();
      if (!w) return;
      stop();
      const g = currentGeometry();
      w.dataset.box = box;
      if (box === "none") { w.style.clipPath = ""; return; }
      const r = box === "stage" ? g.stage : g.bar;
      w.style.left = `${r.x}px`; w.style.top = `${r.y}px`; w.style.width = `${r.w}px`; w.style.height = `${r.h}px`;
      w.style.clipPath = box === "stage" && amount < 1 ? clipPath(amount, g) : "";
    },
    play({ plan, from, to }, done): PlayHandle {
      const w = wrap();
      if (!w) { queueMicrotask(done); return { cancel: () => to }; }
      stop();
      const g = currentGeometry();
      const dur = plan.durationMs;
      const reduce = reduced();
      if (plan.kind === "fold" || plan.kind === "unfold") {
        if (reduce) {
          // Reduce Motion: no travelling edge. The app cross-fades its layers; the shell just reveals / folds at the end of it.
          if (plan.kind === "unfold") w.style.clipPath = "";
          timer = setTimeout(done, dur);
          return { cancel: () => { clearTimeout(timer); return plan.kind === "unfold" ? 1 : from; } };
        }
        const kf = sampleCurve().map(({ offset, value }) => ({ offset, clipPath: clipPath(from + (to - from) * value, g) }));
        const a = w.animate(kf, { duration: dur, easing: "linear", fill: "forwards" });
        running = a;
        a.onfinish = () => { running = null; a.cancel(); w.style.clipPath = to >= 1 ? "" : clipPath(to, g); done(); };
        return { cancel: () => { const t = Math.min(1, Math.max(0, Number(a.currentTime ?? 0) / dur)); const s = from + (to - from) * criticallyDamped(t); a.onfinish = null; a.cancel(); running = null; w.style.clipPath = s >= 1 ? "" : clipPath(s, g); return s; } };
      }
      // enter / leave: the wrapper rises into place and fades (fade only under Reduce Motion)
      const enter = plan.kind === "enter";
      const lift = reduce ? 0 : 8;
      const kf = sampleCurve(20).map(({ offset, value }) => {
        const k = enter ? value : 1 - value;
        return { offset, opacity: k, transform: `translateY(${-lift * (1 - k)}px)` };
      });
      const a = w.animate(kf, { duration: dur, easing: "linear", fill: enter ? "none" : "forwards" });
      running = a;
      a.onfinish = () => { running = null; a.cancel(); done(); };
      return { cancel: () => { a.onfinish = null; a.cancel(); running = null; return to; } };
    },
    occlude,
    post,
    frames,
    visible,
    mode: (m) => { takeover.value = m; },
  };
}

export function VoiceIslandHost() {
  const app = voiceIslandApp(apps.value);
  const wrapRef = useRef<HTMLDivElement>(null);
  const appKey = app ? `${app.id}@${app.version}` : "";

  useEffect(() => {
    if (!app) return;
    const sendToApp = (msg: Record<string, unknown>) => { const ctx = frameById(VOICE_ITEM_ID); if (ctx) post(ctx, msg as { type: string }); };
    const ctrl = new ModeController(domEnv(() => wrapRef.current, sendToApp, (on) => sendToApp({ type: "visibility", visible: on })));

    // ---- messages from the app's frames
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data as { mini?: number; type?: string } | null;
      if (!d || d.mini !== 1 || typeof d.type !== "string" || !ev.source) return;
      const known = framesOf(VOICE_ISLAND_ID).find((c) => c.win === ev.source);
      if (!known || (ev.origin !== "null" && ev.origin !== known.hostOrigin)) return; // only the app's own frames
      const host = frameById(VOICE_ITEM_ID);
      if (d.type === "island.mode" && host && ev.source === host.win) {
        const req = parseModeRequest(d);
        if (req) void ctrl.request(req.mode, req.id);
      } else if (d.type === "hello" && host && ev.source === host.win) {
        // A (re)loaded app does not know where things stand: tell it as soon as it has its `init`.
        void waitReady(host, 8000).then((ok) => { if (ok) ctrl.sync(); });
      } else if (d.type === "island.start") {
        startVoice("home");
      }
    };
    window.addEventListener("message", onMessage);

    // ---- layout changes: keep the wrapper on the band / stage
    const stopLayout = effect(() => { void [winW.value, winH.value, sidebarMode.value, sidebarWidth.value]; ctrl.relayout(); if (!ctrl.busy && ctrl.settled !== "rest") ctrl.sync(); });

    // ---- the shortcut, read from the app's settings (validated: see shortcut.ts)
    let alive = true;
    const loadShortcut = (s: unknown) => { shortcut.value = readShortcut((s as Record<string, unknown> | null)?.shortcut); };
    api.settings(VOICE_ISLAND_ID).then((s) => alive && loadShortcut(s)).catch(() => {});
    const prevPush = hooks.pushSettings;
    hooks.pushSettings = (id, s) => { prevPush(id, s); if (id === VOICE_ISLAND_ID) loadShortcut(s); };

    let held = false;
    // While the island is up and the shell has the keyboard: Esc folds back / ends, ⇧⌘M mutes, ⌘. ends (the app handles the same keys when it has focus).
    const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const command = (name: string) => { const ctx = frameById(VOICE_ITEM_ID); if (ctx?.ready) post(ctx, { type: "command", name, args: {} }); };
    const islandKey = (e: KeyboardEvent): boolean => {
      if (takeover.value === "rest") return false;
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && !e.altKey && !mod && !e.shiftKey && !editable(e.target) && !paletteOpen.value) { command("voice.escape"); return true; }
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") { command("voice.mute"); return true; }
      if (mod && !e.shiftKey && !e.altKey && e.key === ".") { command("voice.end"); return true; }
      return false;
    };
    const onDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (islandKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
      if (!voiceAvailable()) return;
      if (held && e.repeat) { e.preventDefault(); return; }
      if (e.repeat || !isDown(e, shortcut.value)) return;
      e.preventDefault(); e.stopPropagation();
      held = true;
      pressVoice("shortcut");
    };
    const onUp = (e: KeyboardEvent) => {
      if (!held || !isUp(e, shortcut.value)) return;
      held = false;
      e.preventDefault();
      releaseVoice();
    };
    const onBlur = () => { if (held) { held = false; releaseVoice(); } };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", onBlur);

    // ---- the native menu / global shortcut: `window.__MINI_SHELL__.command("voice")`
    const shell = (window as unknown as { __MINI_SHELL__?: { command(name: string): boolean } }).__MINI_SHELL__;
    const prevCommand = shell?.command;
    if (shell && prevCommand) shell.command = (name: string) => (name === "voice" ? (startVoice("native"), true) : prevCommand(name));

    return () => {
      alive = false;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", onBlur);
      stopLayout();
      if (hooks.pushSettings !== prevPush) hooks.pushSettings = prevPush;
      if (shell && prevCommand) shell.command = prevCommand;
      ctrl.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appKey]);

  const mic = micActive.value;
  const micHere = !!mic && mic.appId === VOICE_ISLAND_ID && takeover.value !== "rest";
  if (!app) return null;
  return (
    <div ref={wrapRef} class="vi-host" data-box="none" data-mode={takeover.value} role="region" aria-label="Voice" aria-hidden={takeover.value === "rest" ? "true" : undefined}>
      <AppFrame item={{ id: VOICE_ITEM_ID, appId: app.id, viewId: "bar", slot: "pane" }} app={app} slotOverride="topbar-island" />
      {micHere && (
        <button type="button" class="vi-mic" data-testid="vi-mic-live" aria-label="Microphone in use by Voice Island. Stop listening" title="Voice Island is using your microphone. Click to stop." onClick={() => micBridge.stopByUser()}>
          <span class="rec" aria-hidden="true" />Mic in use
        </button>
      )}
    </div>
  );
}
