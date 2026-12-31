// Hosts the Voice Island app's `bar` view (slot `topbar-island`) and lets it take over the top band or the whole content area.
//
// The iframe lives in a fixed wrapper. Settled in `bar` the wrapper is exactly the top band; in `stage` it is the whole content area
// (right of the sidebar, top to bottom). While it moves between the two the wrapper already has the stage's box, and only its
// `clip-path` animates (an inset of the stage, from the bar strip to everything), so the iframe is never resized mid-flight and the
// motion runs on the compositor. The app animates its own layers (night, orb, words) on the same curve from the `island.mode` message.
import "./voice.css";
import { useEffect, useRef } from "preact/hooks";
import { effect } from "@preact/signals";
import { currentSlideW, onSidebarPlacement } from "../sidebarSlide";
import { AppFrame } from "../AppFrame";
import { frameById, post, tapFrameMessages, waitReady } from "../bridge";
import { micActive, micBridge } from "../micRuntime";
import { api } from "../../api/client";
import { mayAddHere } from "../../state/addOpen";
import { appById, apps, hooks, islandEntries, paletteOpen, sidebarMode, sidebarWidth, toast, winH, winW } from "../../state/store";
import { ISLAND_ID, VOICE_ID, VOICE_ISLAND_ID, takeoverApp, voiceCommandApp, voiceSessionApp } from "../../state/island";
import { occlude, postDesktop, whenOcclusionReady } from "../../state/occlusion";
import { activityState, routeAct } from "../../state/islandActivities";
import { bandNow } from "../../state/islandPresented";
import { audienceContext } from "../../state/audience";
import { canStartTimers } from "../../state/reminderTimers";
import { effectiveLook } from "../../state/glass";
import { recordingChord } from "../../state/shortcuts";
import { presenter, wireIsland } from "../../state/islandWire";
import { criticallyDamped, sampleCurve } from "./curve";
import { barClip, clipPath, dockRect, geometry, LIQUID_FLOAT, stageClip, type Geometry } from "./geometry";
import { ModeController, type Box, type ModeEnv, type PlayHandle } from "./modeController";
import { isDown, isUp, readShortcut, shortcutLabel } from "./shortcut";
import { dock, firstTimeHere, globalShortcut, ISLAND_ITEM_ID, markRegistered, NO_SYSTEM_KEYS_TOLD, pillW, refusedWords, SESSION_ITEM_ID, shortcut, takeover, watchShortcut } from "./hostState";
import { pressVoice, releaseVoice, startVoice, voiceAvailable, voiceCommand, voiceFrame } from "./start";
import { routeEnv } from "./routeEnv";
import { VoiceRim } from "./VoiceRim";
import { voiceFramesDue } from "./afterPage";
import { fullScreen } from "../../state/fullScreen";
import { windowChromePlatform } from "../../state/windowOps";
import { CAPTION_W } from "../../state/windowState";
import { checkMigration } from "./migration";
import { escapeTalkMark } from "../../state/talkPointLive";
import { islandTailed } from "../../state/pointerTailStore";
import { appHold, ccOpen, ccPress } from "../../state/islandControlsStore";
import { labIslandControls } from "../../state/labSignals";
import { islandSettled, routeSettled, watchSettledExpiry } from "../../state/tideSettledIsland";
import { noteTidePushed, resetTideGuard, routeTideAnswer, stopTideGuard, tideAnswerItems, tideCardOpen } from "./tideIslandApp";
import { stopTideWait, tideWaitItems } from "./tideIslandWait";
import { routeTideGoTo, stopTideGoTo, tideGoToItems } from "./tideIslandGoTo";

/** The geometry's `desktop` (outside full screen, where they are hidden): the native window draws traffic lights over the top left, which only macOS does. */
const desktop = !!(window as any).__MINI__?.token && (window as any).__MINI__?.platform === "macos";
const reduced = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const frames = (n: number) => new Promise<void>((resolve) => {
  let i = 0;
  const t = setTimeout(resolve, 160 * n); // a hidden window never paints: do not wait for it
  const step = () => { if (++i >= n) { clearTimeout(t); resolve(); } else requestAnimationFrame(step); };
  requestAnimationFrame(step);
});

export function currentGeometry(): Geometry {
  const m = sidebarMode.value;
  const sbw = currentSlideW() ?? (m === "full" ? sidebarWidth.value : m === "rail" ? 68 : 0);
  // Voice takes over the full top band across from the sidebar (never clipped on the left by `keep`). Under Liquid Glass it floats
  // like the panels around it instead of running edge to edge against them.
  return geometry({ winW: winW.value, winH: winH.value, sbw, desktop: desktop && !fullScreen.value, sidebarFull: m === "full", keep: 0, right: windowChromePlatform() === "windows" ? CAPTION_W : 0, float: effectiveLook.value === "liquid" ? LIQUID_FLOAT : undefined });
}

/** The DOM half of the mode change: place the wrapper, run the animation, report where it got to. */
function domEnv(wrap: () => HTMLDivElement | null, post: (msg: Record<string, unknown>) => void, visible: (on: boolean) => void, atRest: () => void): ModeEnv {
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
      if (box === "none") { w.style.clipPath = ""; atRest(); return; }
      const r = box === "stage" ? g.stage : g.bar;
      w.style.left = `${r.x}px`; w.style.top = `${r.y}px`; w.style.width = `${r.w}px`; w.style.height = `${r.h}px`;
      w.style.clipPath = box === "stage" ? stageClip(amount, g) : box === "band" ? barClip(g) : "";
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
          if (plan.kind === "unfold") w.style.clipPath = stageClip(1, g);
          timer = setTimeout(done, dur);
          return { cancel: () => { clearTimeout(timer); return plan.kind === "unfold" ? 1 : from; } };
        }
        const kf = sampleCurve().map(({ offset, value }) => ({ offset, clipPath: clipPath(from + (to - from) * value, g) }));
        const a = w.animate(kf, { duration: dur, easing: "linear", fill: "forwards" });
        running = a;
        a.onfinish = () => { running = null; a.cancel(); w.style.clipPath = stageClip(to, g); done(); };
        return { cancel: () => { const t = Math.min(1, Math.max(0, Number(a.currentTime ?? 0) / dur)); const s = from + (to - from) * criticallyDamped(t); a.onfinish = null; a.cancel(); running = null; w.style.clipPath = stageClip(s, g); return s; } };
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
    // Two frames, and (on the desktop) until the pictures of the native pages are up: the stage starts when both are true.
    frames: (n) => Promise.all([frames(n), whenOcclusionReady()]).then(() => undefined),
    visible,
    mode: (m) => { takeover.value = m; },
  };
}

/** The most the Island app may ask for in the band (px). */
const DOCK_MAX = { w: 560, h: 440 };

export { dockRect };

/** The microphone is on for Voice (or the retired Voice Island): the shell's own indicator says so. */
const voiceMicLive = () => { const m = micActive.peek(); return !!m && (m.appId === VOICE_ID || m.appId === VOICE_ISLAND_ID); };
const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function IslandHost() {
  const app = takeoverApp(apps.value);
  const voice = voiceSessionApp(apps.value);
  const wrapRef = useRef<HTMLDivElement>(null);
  const appKey = `${app ? `${app.id}@${app.version}` : ""}|${voice ? `${voice.id}@${voice.version}` : ""}`;

  const due = voiceFramesDue.value;

  useEffect(() => {
    wireIsland();
    void checkMigration();
    const islandId = app?.id ?? "";
    const sendToApp = (msg: Record<string, unknown>) => { const ctx = frameById(ISLAND_ITEM_ID); if (ctx) post(ctx, msg as { type: string }); };
    const docked = () => dock.value.w > 0 && dock.value.h > 0 && presenter.value === "app";
    let ctrl: ModeController;

    // ---- the docked pill / card: the island app's box in the middle of the band while it is at rest
    const placeDock = () => {
      const w = wrapRef.current;
      if (!w || !ctrl || ctrl.busy || ctrl.settled !== "rest" || ctrl.target !== "rest") return;
      if (islandId !== ISLAND_ID) { w.dataset.box = "none"; return; } // the retired Voice Island has no dock
      // Pointer tail (labs.pointertail): while the tail is the status (focused window, not touch), or there is none, the docked pill steps aside
      // like the built-in one; an open card stays. It is laid out unseen, as before it is shown, so it can still measure itself.
      // One island as a controller (labs.islandcc): while its control centre has the island's place, the docked pill steps aside the same way.
      // A press on the pill (the Island app's `island.hold`) keeps it where it is until it is let go or the control centre opens.
      if (!docked() || (((islandTailed.peek() && ccPress.peek() === "idle") || ccOpen.peek()) && dock.value.h <= 48)) {
        // Not shown yet (or nothing to show): the frame still gets laid out in the window, invisible, so it can measure itself and say what size it wants.
        w.dataset.box = "probe";
        w.style.clipPath = "";
        w.style.left = "0px"; w.style.top = "0px"; w.style.width = `${DOCK_MAX.w}px`; w.style.height = `${DOCK_MAX.h}px`;
        return;
      }
      const slotEl = document.querySelector(".island-slot");
      const slot = (slotEl ?? document.querySelector(".tb-center"))?.getBoundingClientRect() ?? null;
      // The band's free stretch (between the sidebar button and the buttons on the right) is the pill's room.
      const free = slotEl ? document.querySelector(".topband > .window-drag-space")?.getBoundingClientRect() : null;
      const room = free && free.width > 0 ? { left: free.left + 4, right: free.right - 4 } : null;
      const r = dockRect(slot && { left: slot.left, width: slot.width, height: slotEl ? slot.height : undefined }, dock.value, winW.value, currentGeometry(), room);
      w.dataset.box = "dock";
      w.style.clipPath = "";
      w.style.left = `${r.x}px`; w.style.top = `${r.y}px`; w.style.width = `${r.w}px`; w.style.height = `${r.h}px`;
    };
    ctrl = new ModeController(domEnv(() => wrapRef.current, sendToApp, () => sendToApp({ type: "visibility", visible: true }), placeDock));

    // ---- messages from the island app's frames (the bridge ignores the types it does not know)
    const pushState = () => {
      const host = frameById(ISLAND_ITEM_ID);
      if (!host?.ready || presenter.value !== "app") return;
      // Tide: requests settled away from this window keep a quiet line last in the list (state/tideSettledIsland.ts), and one
      // waiting request that may be answered in place carries its cells with Deny and a guarded Approve (./tideIslandApp.ts),
      // and the Needs you entry says how long it has waited and when it expires once that is near (./tideIslandWait.ts), and
      // offers Go to the pane the request came from when it is on screen and not in front (./tideIslandGoTo.ts).
      const items = tideWaitItems(tideGoToItems(tideAnswerItems([...bandNow(), ...islandSettled()])));
      // `hold`: One island as a controller (labs.islandcc) is on, so a press and hold on the app's pill opens the control centre.
      post(host, { type: "island.state", v: 1, now: Date.now(), items, reduceMotion: reduced(), hold: labIslandControls.peek(), timers: canStartTimers.peek(), place: true, add: mayAddHere.peek() });
      noteTidePushed();
    };
    let lastSig = "";
    const stopSettled = watchSettledExpiry();
    const stopState = effect(() => {
      const items = tideWaitItems(tideGoToItems(tideAnswerItems([...bandNow(), ...islandSettled()])));
      // The presenter is in it: what was pushed before the app took the island over went nowhere, so it is told again.
      const sig = `${presenter.value}${labIslandControls.value ? 1 : 0}${canStartTimers.value ? 1 : 0}${mayAddHere.value ? 1 : 0}${JSON.stringify(items)}`;
      if (sig === lastSig) return;
      lastSig = sig;
      pushState();
    });
    // The shell's one message dispatcher (frame/bridge.ts) validates `island.*` and `hello`; this only acts on the Island app's own frames.
    const offTap = tapFrameMessages((ctx, msg) => {
      if (!islandId || ctx.appId !== islandId) return;
      const host = frameById(ISLAND_ITEM_ID);
      const fromHost = !!host && ctx === host;
      if (msg.type === "island.mode" && fromHost) {
        void ctrl.request(msg.mode, msg.id);
      } else if (msg.type === "hello" && fromHost) {
        // A (re)loaded app does not know where things stand: tell it as soon as it has its `init`.
        resetTideGuard();
        void waitReady(host, 8000).then((ok) => { if (ok) { ctrl.sync(); lastSig = ""; pushState(); } });
      } else if (msg.type === "island.start") {
        startVoice("home");
      } else if (msg.type === "island.dock" && fromHost) {
        if (msg.h > 0 && msg.h <= 48 && msg.w > 0) pillW.value = msg.w;
        if (msg.w !== dock.value.w || msg.h !== dock.value.h) dock.value = msg.w && msg.h ? { w: msg.w, h: msg.h } : { w: 0, h: 0 };
      } else if (msg.type === "island.act" && fromHost) {
        // Tide's Go to (./tideIslandGoTo.ts) only moves focus on the press; once it has, the app's card closes.
        const went = routeTideGoTo(msg.op, msg.key, msg.action);
        if (went === "moved") sendToApp({ type: "command", name: "island.collapse", args: {} });
        else if (went === null && routeSettled(msg.op, msg.key) === null && routeTideAnswer(msg.op, msg.key, msg.action) === null) routeAct(routeEnv, msg.op, msg.key, msg.action, activityState.value, islandEntries.value, audienceContext.peek());
      } else if (msg.type === "island.hold" && fromHost && presenter.value === "app") {
        // One island as a controller (labs.islandcc; `appHold` does nothing with it off): the app's pill held opens the control centre.
        appHold(msg.phase);
      }
    });

    // ---- layout changes: keep the wrapper on the band / stage / dock slot
    const stopLayout = effect(() => {
      void [winW.value, winH.value, sidebarMode.value, sidebarWidth.value, effectiveLook.value];
      ctrl.relayout();
      if (!ctrl.busy && ctrl.settled !== "rest") ctrl.sync();
    });
    // Tide: the Island app's card is open while it asks for more than the pill; opening it starts Approve's guard again.
    const stopTideCard = effect(() => { tideCardOpen(dock.value.h > 48 && presenter.value === "app"); });
    let dockRaf = 0;
    const scheduleDock = () => {
      if (dockRaf) return;
      dockRaf = requestAnimationFrame(() => { dockRaf = 0; placeDock(); });
    };
    const stopPlacement = onSidebarPlacement(() => {
      if (dockRaf) { cancelAnimationFrame(dockRaf); dockRaf = 0; }
      if (ctrl.settled === "rest") placeDock();
      else ctrl.relayout();
    });
    const stopDock = effect(() => { void [dock.value, presenter.value, winW.value, sidebarMode.value, sidebarWidth.value, takeover.value, islandTailed.value, ccOpen.value, ccPress.value]; scheduleDock(); });

    // ---- the shortcut, read from Voice's settings (validated: see shortcut.ts), and registered system-wide when the desktop can
    let alive = true;
    const settingsOwner = () => voiceCommandApp(apps.value)?.id ?? VOICE_ID;
    const loadShortcut = (s: unknown) => { shortcut.value = readShortcut((s as Record<string, unknown> | null)?.shortcut); };
    // Read the saved shortcut once the voice app is there (and again if it is installed later); with no voice app there is nothing to ask for.
    let loadedFor = "";
    const stopLoad = effect(() => {
      const v = voiceCommandApp(apps.value);
      if (!v || v.id === loadedFor) return;
      loadedFor = v.id;
      api.settings(v.id).then((s) => alive && loadShortcut(s)).catch(() => {});
    });
    const prevPush = hooks.pushSettings;
    hooks.pushSettings = (id, s) => { prevPush(id, s); if (id === VOICE_ID || id === VOICE_ISLAND_ID) loadShortcut(s); };
    let lastGood = shortcut.value;
    const tellVoice = () => {
      const v = voiceFrame();
      if (v?.ready) post(v, { type: "command", name: "voice.shortcutStatus", args: { accelerator: shortcut.value, ...globalShortcut.value } });
    };
    const stopRegister = watchShortcut(postDesktop, tellVoice);

    let held = false;
    // While the island is up and the shell has the keyboard: Esc folds back / ends, ⇧⌘M mutes, ⌘. ends (the app handles the same keys when it has focus).
    const islandKey = (e: KeyboardEvent): boolean => {
      const up = takeover.value !== "rest";
      const card = dock.value.h > 48 && takeover.value === "rest" && presenter.value === "app";
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && !e.altKey && !mod && !e.shiftKey && !editable(e.target) && !paletteOpen.value) {
        if (escapeTalkMark(e)) return true; // Talk and point (Labs): while there are marks, Esc takes the last one back first
        if (card) { const c = frameById(ISLAND_ITEM_ID); if (c?.ready) post(c, { type: "command", name: "island.collapse", args: {} }); return true; }
        if (up) { const c = frameById(ISLAND_ITEM_ID) ?? voiceFrame(); if (c?.ready) post(c, { type: "command", name: "voice.escape", args: {} }); return true; }
        return false;
      }
      // Mute and stop work whenever Voice is live, docked pill or not: the microphone being on is enough (a session that
      // is open without it, in the island at rest, is the card: it also takes them). They do nothing when Voice is idle.
      if (!up && !card && !voiceMicLive()) return false;
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") { voiceCommand("voice.mute"); return true; }
      if (mod && !e.shiftKey && !e.altKey && e.key === ".") { voiceCommand("voice.end"); return true; }
      return false;
    };
    const onDown = (e: KeyboardEvent) => {
      // A key being recorded in Settings belongs to the recorder: the talk shortcut pressed there is not a call to talk.
      if (e.isComposing || recordingChord.peek()) return;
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

    // ---- the native side (window.__MINI_SHELL__): the menu command, the system-wide shortcut with its press/release, its answer
    type Shell = {
      command(name: string): boolean;
      shortcut?(name: string, phase: string): boolean;
      shortcutResult?(r: unknown): boolean;
      globalShortcuts?(r: unknown): boolean;
    };
    const shell = (window as unknown as { __MINI_SHELL__?: Shell }).__MINI_SHELL__;
    const saved = shell ? { command: shell.command, shortcut: shell.shortcut, shortcutResult: shell.shortcutResult, globalShortcuts: shell.globalShortcuts } : null;
    if (shell && saved) {
      // Press and release from the operating system: the same flow as the key in the window.
      shell.shortcut = (name, phase) => {
        if (name !== "voice") return false;
        if (phase === "down") { if (!held) { held = true; pressVoice("shortcut"); } } else if (phase === "up") { if (held) { held = false; releaseVoice(); } }
        return true;
      };
      shell.shortcutResult = (r) => {
        const x = r as { name?: string; ok?: boolean; reason?: string; accelerator?: string } | null;
        if (!x || x.name !== "voice") return saved.shortcutResult?.(r) ?? false;
        if (x.ok) { lastGood = shortcut.value; markRegistered(); return true; }
        const failed = shortcut.value;
        // A desktop without system-wide shortcuts (GNOME before 48, many Wayland desktops) refuses the usual key at every start. Nobody
        // chose anything then, and the key works inside Mini: Settings › Voice says so, and no notice does.
        if (failed === lastGood && !globalShortcut.value.supported) return true;
        const said = refusedWords(failed, lastGood, x.reason, shortcutLabel);
        if (said) toast(said, { icon: "warn" });
        if (failed !== lastGood) {
          shortcut.value = lastGood;
          const owner = settingsOwner();
          void api.settings(owner).then((cur) => api.saveSettings(owner, { ...cur, shortcut: lastGood })).catch(() => {});
        }
        return true;
      };
      shell.globalShortcuts = (r) => {
        const x = r as { supported?: boolean; reason?: string } | null;
        if (!x) return false;
        const supported = x.supported !== false;
        const was = globalShortcut.value.supported;
        globalShortcut.value = { supported, reason: supported ? undefined : String(x.reason ?? "").slice(0, 200), registered: globalShortcut.value.registered };
        if (!supported && was && firstTimeHere(NO_SYSTEM_KEYS_TOLD)) toast(`${x.reason || "System-wide shortcuts do not work in this session."} The voice shortcut works while Mini is the active window.`, { icon: "warn" });
        return true;
      };
    }

    return () => {
      alive = false;
      offTap();
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", onBlur);
      stopPlacement();
      if (dockRaf) cancelAnimationFrame(dockRaf);
      stopLayout(); stopDock(); stopState(); stopSettled(); stopRegister(); stopLoad(); stopTideCard(); stopTideGuard(); stopTideWait(); stopTideGoTo();
      if (hooks.pushSettings !== prevPush) hooks.pushSettings = prevPush;
      if (shell && saved) { shell.command = saved.command; shell.shortcut = saved.shortcut; shell.shortcutResult = saved.shortcutResult; shell.globalShortcuts = saved.globalShortcuts; }
      ctrl.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appKey, due]); // `due`: the island's box is placed here, and before that there is no box to place

  // The presenter's link: the shell keeps the Island app's `bar` view mounted for as long as it is installed and enabled.
  const mic = micActive.value;
  const micHere = !!mic && (mic.appId === VOICE_ID || mic.appId === VOICE_ISLAND_ID) && takeover.value !== "rest";
  // Hover and a screen reader name the same action: who holds the microphone, and that pressing stops it.
  const micLabel = micHere ? `Microphone in use by ${appById.value.get(mic.appId)?.manifest.name ?? "Voice"}. Stop listening` : "";
  const card = !!app && presenter.value === "app" && takeover.value === "rest" && dock.value.h > 48;
  // The Island app's pill while the Pointer tail stands in for it (labs.pointertail): unseen, so out of the tab order and the reading order too.
  const tailed = !!app && presenter.value === "app" && takeover.value === "rest" && dock.value.h <= 48 && ((islandTailed.value && ccPress.value === "idle") || ccOpen.value);
  return (
    <>
      <VoiceRim />
      {due && voice && (
        // Voice's session view holds the microphone and the voice session. It is a real, shown frame (a hidden one may not use the
        // microphone) of one pixel, invisible and out of the tab order; the person sees the island, not this.
        <div class="vi-session" aria-hidden="true" {...({ inert: true } as object)}>
          <AppFrame item={{ id: SESSION_ITEM_ID, appId: voice.id, viewId: "session", slot: "pane" }} app={voice} slotOverride="topbar-island" />
        </div>
      )}
      {card && <div class="vi-scrim" data-testid="island-scrim" aria-hidden="true" onClick={() => { const c = frameById(ISLAND_ITEM_ID); if (c?.ready) post(c, { type: "command", name: "island.collapse", args: {} }); }} />}
      {due && app && (
        <div ref={wrapRef} class="vi-host" data-box="none" data-mode={takeover.value} role="region" aria-label={app.id === ISLAND_ID ? "Island" : "Voice"} aria-hidden={tailed || (takeover.value === "rest" && !(presenter.value === "app" && dock.value.w > 0 && app.id === ISLAND_ID)) ? "true" : undefined}
          {...(tailed ? { inert: true } : {})}>
          <AppFrame item={{ id: ISLAND_ITEM_ID, appId: app.id, viewId: "bar", slot: "pane" }} app={app} slotOverride="topbar-island" />
          {micHere && (
            <button type="button" class="vi-mic" data-testid="vi-mic-live" aria-label={micLabel} title={micLabel} onClick={() => micBridge.stopByUser()}>
              <span class="rec" aria-hidden="true" />Mic in use
            </button>
          )}
        </div>
      )}
    </>
  );
}

