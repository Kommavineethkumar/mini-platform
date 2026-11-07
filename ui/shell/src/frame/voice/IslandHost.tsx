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
import { appById, apps, hooks, islandEntries, paletteOpen, sidebarMode, sidebarWidth, toast, winH, winW } from "../../state/store";
import { ISLAND_ID, VOICE_ID, VOICE_ISLAND_ID, parseModeRequest, takeoverApp, voiceCommandApp, voiceSessionApp, type TakeoverMode } from "../../state/island";
import { occlude, postDesktop } from "../../state/occlusion";
import { activityNow, activityState, buildPresented, routeAct } from "../../state/islandActivities";
import { presenter, wireIsland } from "../../state/islandWire";
import { criticallyDamped, sampleCurve } from "./curve";
import { clipPath, geometry, type Geometry } from "./geometry";
import { ModeController, type Box, type ModeEnv, type PlayHandle } from "./modeController";
import { isDown, isUp, nativeAccelerator, readShortcut, shortcutLabel } from "./shortcut";
import { dock, globalShortcut, ISLAND_ITEM_ID, pillW, SESSION_ITEM_ID, shortcut, takeover } from "./hostState";
import { pressVoice, releaseVoice, startVoice, voiceAvailable, voiceCommand, voiceFrame } from "./start";
import { routeEnv } from "./routeEnv";
import { checkMigration } from "./migration";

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

/** The most the Island app may ask for in the band (px). */
const DOCK_MAX = { w: 560, h: 440 };

/** Where the docked pill / card sits: centred on the band's middle slot; the 30 px pill is centred in the 48 px band. */
export function dockRect(slot: { left: number; width: number } | null, want: { w: number; h: number }, winWidth: number, g: Geometry): { x: number; y: number; w: number; h: number } {
  const w = Math.max(0, Math.min(want.w, winWidth - 16));
  const centre = slot ? slot.left + slot.width / 2 : g.bar.x + g.bar.w / 2;
  const x = Math.max(8, Math.min(centre - w / 2, winWidth - 8 - w));
  return { x: Math.round(x), y: 9, w, h: want.h };
}

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const nameOf = (id: string) => (id.startsWith("core") ? "Mini" : appById.value.get(id)?.manifest.name ?? id);

export function IslandHost() {
  const app = takeoverApp(apps.value);
  const voice = voiceSessionApp(apps.value);
  const wrapRef = useRef<HTMLDivElement>(null);
  const appKey = `${app ? `${app.id}@${app.version}` : ""}|${voice ? `${voice.id}@${voice.version}` : ""}`;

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
      if (!docked()) {
        // Not shown yet (or nothing to show): the frame still gets laid out in the window, invisible, so it can measure itself and say what size it wants.
        w.dataset.box = "probe";
        w.style.clipPath = "";
        w.style.left = "0px"; w.style.top = "0px"; w.style.width = `${DOCK_MAX.w}px`; w.style.height = `${DOCK_MAX.h}px`;
        return;
      }
      const slot = (document.querySelector(".island-slot") ?? document.querySelector(".tb-center"))?.getBoundingClientRect() ?? null;
      const r = dockRect(slot, dock.value, winW.value, currentGeometry());
      w.dataset.box = "dock";
      w.style.clipPath = "";
      w.style.left = `${r.x}px`; w.style.top = `${r.y}px`; w.style.width = `${r.w}px`; w.style.height = `${r.h}px`;
    };
    ctrl = new ModeController(domEnv(() => wrapRef.current, sendToApp, () => sendToApp({ type: "visibility", visible: true }), placeDock));

    // ---- messages from the island app's frames (the bridge ignores the types it does not know)
    const pushState = () => {
      const host = frameById(ISLAND_ITEM_ID);
      if (!host?.ready || presenter.value !== "app") return;
      const items = buildPresented(activityState.value, islandEntries.value, nameOf, activityNow.value);
      post(host, { type: "island.state", v: 1, now: Date.now(), items, reduceMotion: reduced() });
    };
    let lastSig = "";
    const stopState = effect(() => {
      const items = buildPresented(activityState.value, islandEntries.value, nameOf, activityNow.value);
      const sig = JSON.stringify(items);
      if (sig === lastSig) return;
      lastSig = sig;
      pushState();
    });
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data as { mini?: number; type?: string; w?: unknown; h?: unknown; op?: unknown; key?: unknown; action?: unknown } | null;
      if (!d || d.mini !== 1 || typeof d.type !== "string" || !ev.source || !islandId) return;
      const known = framesOf(islandId).find((c) => c.win === ev.source);
      if (!known || (ev.origin !== "null" && ev.origin !== known.hostOrigin)) return; // only the app's own frames
      const host = frameById(ISLAND_ITEM_ID);
      if (d.type === "island.mode" && host && ev.source === host.win) {
        const req = parseModeRequest(d);
        if (req) void ctrl.request(req.mode, req.id);
      } else if (d.type === "hello" && host && ev.source === host.win) {
        // A (re)loaded app does not know where things stand: tell it as soon as it has its `init`.
        void waitReady(host, 8000).then((ok) => { if (ok) { ctrl.sync(); lastSig = ""; pushState(); } });
      } else if (d.type === "island.start") {
        startVoice("home");
      } else if (d.type === "island.dock" && host && ev.source === host.win) {
        const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0);
        const next = { w: n(d.w, 560), h: n(d.h, 440) };
        if (next.h > 0 && next.h <= 48 && next.w > 0) pillW.value = next.w;
        if (next.w !== dock.value.w || next.h !== dock.value.h) dock.value = next.w && next.h ? next : { w: 0, h: 0 };
      } else if (d.type === "island.act" && host && ev.source === host.win && typeof d.op === "string" && typeof d.key === "string") {
        routeAct(routeEnv, d.op, d.key.slice(0, 160), typeof d.action === "string" ? d.action.slice(0, 64) : undefined, activityState.value, islandEntries.value);
      }
    };
    window.addEventListener("message", onMessage);

    // ---- layout changes: keep the wrapper on the band / stage / dock slot
    const stopLayout = effect(() => {
      void [winW.value, winH.value, sidebarMode.value, sidebarWidth.value];
      ctrl.relayout();
      if (!ctrl.busy && ctrl.settled !== "rest") ctrl.sync();
    });
    const stopDock = effect(() => { void [dock.value, presenter.value, winW.value, sidebarMode.value, sidebarWidth.value, takeover.value]; requestAnimationFrame(placeDock); });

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
    const stopRegister = effect(() => {
      const acc = shortcut.value;
      const native = nativeAccelerator(acc);
      if (native) postDesktop({ type: "shortcut.register", name: "voice", accelerator: native });
      void globalShortcut.value;
      tellVoice();
    });

    let held = false;
    // While the island is up and the shell has the keyboard: Esc folds back / ends, ⇧⌘M mutes, ⌘. ends (the app handles the same keys when it has focus).
    const islandKey = (e: KeyboardEvent): boolean => {
      const up = takeover.value !== "rest";
      const card = dock.value.h > 48 && takeover.value === "rest" && presenter.value === "app";
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && !e.altKey && !mod && !e.shiftKey && !editable(e.target) && !paletteOpen.value) {
        if (card) { const c = frameById(ISLAND_ITEM_ID); if (c?.ready) post(c, { type: "command", name: "island.collapse", args: {} }); return true; }
        if (up) { const c = frameById(ISLAND_ITEM_ID) ?? voiceFrame(); if (c?.ready) post(c, { type: "command", name: "voice.escape", args: {} }); return true; }
        return false;
      }
      if (!up) return false;
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") { voiceCommand("voice.mute"); return true; }
      if (mod && !e.shiftKey && !e.altKey && e.key === ".") { voiceCommand("voice.end"); return true; }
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
      const prevCommand = saved.command;
      shell.command = (name: string) => (name === "voice" ? (startVoice("native"), true) : prevCommand.call(shell, name));
      // Press and release from the operating system: the same flow as the key in the window.
      shell.shortcut = (name, phase) => {
        if (name !== "voice") return false;
        if (phase === "down") { if (!held) { held = true; pressVoice("shortcut"); } } else if (phase === "up") { if (held) { held = false; releaseVoice(); } }
        return true;
      };
      shell.shortcutResult = (r) => {
        const x = r as { name?: string; ok?: boolean; reason?: string; accelerator?: string } | null;
        if (!x || x.name !== "voice") return false;
        if (x.ok) { lastGood = shortcut.value; globalShortcut.value = { ...globalShortcut.value, registered: true }; return true; }
        const failed = shortcut.value;
        toast(`${shortcutLabel(failed)} could not be used${x.reason ? `: ${x.reason}` : ""}. Keeping ${shortcutLabel(lastGood)}.`, { icon: "warn" });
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
        if (!supported && was) toast(`${x.reason || "System-wide shortcuts do not work in this session."} The voice shortcut works while Mini is the active window.`, { icon: "warn" });
        return true;
      };
    }

    return () => {
      alive = false;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", onBlur);
      stopLayout(); stopDock(); stopState(); stopRegister(); stopLoad();
      if (hooks.pushSettings !== prevPush) hooks.pushSettings = prevPush;
      if (shell && saved) { shell.command = saved.command; shell.shortcut = saved.shortcut; shell.shortcutResult = saved.shortcutResult; shell.globalShortcuts = saved.globalShortcuts; }
      ctrl.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appKey]);

  // The presenter's link: the shell keeps the Island app's `bar` view mounted for as long as it is installed and enabled.
  const mic = micActive.value;
  const micHere = !!mic && (mic.appId === VOICE_ID || mic.appId === VOICE_ISLAND_ID) && takeover.value !== "rest";
  const card = !!app && presenter.value === "app" && takeover.value === "rest" && dock.value.h > 48;
  return (
    <>
      {voice && (
        // Voice's session view holds the microphone and the voice session. It is a real, shown frame (a hidden one may not use the
        // microphone) of one pixel, invisible and out of the tab order; the person sees the island, not this.
        <div class="vi-session" aria-hidden="true" {...({ inert: true } as object)}>
          <AppFrame item={{ id: SESSION_ITEM_ID, appId: voice.id, viewId: "session", slot: "pane" }} app={voice} slotOverride="topbar-island" />
        </div>
      )}
      {card && <div class="vi-scrim" data-testid="island-scrim" onClick={() => { const c = frameById(ISLAND_ITEM_ID); if (c?.ready) post(c, { type: "command", name: "island.collapse", args: {} }); }} />}
      {app && (
        <div ref={wrapRef} class="vi-host" data-box="none" data-mode={takeover.value} role="region" aria-label={app.id === ISLAND_ID ? "Island" : "Voice"} aria-hidden={takeover.value === "rest" && !(presenter.value === "app" && dock.value.w > 0 && app.id === ISLAND_ID) ? "true" : undefined}>
          <AppFrame item={{ id: ISLAND_ITEM_ID, appId: app.id, viewId: "bar", slot: "pane" }} app={app} slotOverride="topbar-island" />
          {micHere && (
            <button type="button" class="vi-mic" data-testid="vi-mic-live" aria-label={`Microphone in use by ${appById.value.get(mic!.appId)?.manifest.name ?? "Voice"}. Stop listening`} title="Your microphone is in use. Click to stop." onClick={() => micBridge.stopByUser()}>
              <span class="rec" aria-hidden="true" />Mic in use
            </button>
          )}
        </div>
      )}
    </>
  );
}

