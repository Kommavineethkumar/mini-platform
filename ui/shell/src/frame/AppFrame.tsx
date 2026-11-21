// AppFrame: the sandboxed iframe host for one app view + its side of the bridge (CONTRACT § 5).
import { effect, signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { InstalledApp, Slot } from "@mini/types";
import { AppIcon, Button, Icon, Spinner, getMotion } from "@mini/kit";
import { api, explain, hostUrl } from "../api/client";
import type { AppMessage, MenuSpec } from "../state/bridgeMsg";
import { materialField } from "../state/glass";
import { registerGlassFrame, scheduleGlass } from "../state/glassBridge";
import { applyIsland } from "../state/island";
import type { ViewItem } from "../state/layout";
import { contexts, dragging, finishTabDrag, focusView, islands, openView, resolvedTheme, sidebarMode, sidebarShown, sidebarSheet, sidebarWidth, layout, titles, toast } from "../state/store";
import { engineAction } from "../state/engineActions";
import { setTabDrag, tabDrag } from "../state/tabDrag";
import { isDesktop, occlude } from "../state/occlusion";
import { act as actOnSuggestion, dashboardWatching, postToDashboard, refreshSuggestions, suggestFromApp } from "../state/suggestions";
import { DASHBOARD_APP } from "../state/widgets";
import { placeFromDashboard, postLibraryToDashboard } from "../state/dashboardCatalog";
import { audienceContext } from "../state/audience";
import { sameRect, shellZoom, toWindowRect, type Rect } from "./rect";
import { renewIn, slotFor, slotUpdate } from "../state/slotMsg";
import { frameById, markReady, post, registerFrame, type FrameCtx } from "./bridge";
import { micBridge, micFrameOf } from "./micRuntime";
import { onPlaced } from "./layer/placed";
import { rememberTitle } from "../state/frames";
import { showAppMenu } from "../state/appMenu";
import type { FrameHandoff, HandoffInit } from "../state/popHandoff";
import { announce, announceFromFrame, forgetFrameAnnouncer } from "../state/announce";
import { readSettings } from "./settingsPush";
import { forgetCollabStatus, inTeamContext, recordCollabStatus, relayCollabLocal, resolveCollabScope, setAppCollabMode, wireCollabRelay } from "../state/collabScope";

/** `lifecycle {state}` (CONTRACT § 5, "Frame lifecycle"); "discarding" is sent by state/frames.ts. */
const lifecycleOf = (hidden: boolean | undefined) => (hidden ? "hidden" : "active");

/** App-requested context menu, rendered by <AppContextMenu/> at shell level (state/appMenu.ts). */
export { appMenu } from "../state/appMenu";

/** Tell the host an app's UI started (or not). A version installed by an update stays on probation until then; elsewhere it is a no-op. */
const startedSent = new Set<string>();
function reportStarted(appId: string, ok: boolean, error?: string, version = "") {
  if (ok) { const k = `${appId}@${version}`; if (startedSent.has(k)) return; startedSent.add(k); }
  void api.started(appId, ok, error).catch(() => { /* an older host has no such route */ });
}

const SAFE_PATH = /^[A-Za-z0-9._\-/]+$/;
const enc = encodeURIComponent;

export function frameSrc(app: InstalledApp, viewId: string, instance: string): string | null {
  const entry = app.manifest.entry?.ui;
  if (!entry || !SAFE_PATH.test(entry) || entry.includes("..") || entry.startsWith("/")) return null;
  return `${hostUrl()}/apps/${enc(app.id)}/${enc(app.version)}/${entry}?view=${enc(viewId)}&instance=${enc(instance)}`;
}

/**
 * One app view's iframe. `layered`: it lives in the frame layer (frame/layer/), which places it over its slot and
 * tells it when it moved; `hidden` then flips without remounting anything (the iframe keeps running). `handoff`: a pop-out
 * window's view (state/popHandoff.ts) takes its init params from there and gets its queued `view.params` after init.
 */
export function AppFrame({ item, app, hidden, slotOverride, layered, surface, handoff }: { item: ViewItem; app: InstalledApp; hidden?: boolean; slotOverride?: Slot; layered?: boolean; surface?: string; handoff?: FrameHandoff }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState("");
  const [attempt, setAttempt] = useState(0);
  // Apps that never say hello (no SDK) still lose the boot placeholder a moment after their page loaded.
  const [loaded, setLoaded] = useState(false);
  const view = app.manifest.views.find((v) => v.id === item.viewId) ?? app.manifest.views[0];
  const src = view ? frameSrc(app, view.id, item.id) : null;
  // Latest props for handlers registered once per frame.
  const live = useRef({ item, app, hidden, handoff });
  live.current = { item, app, hidden, handoff };
  // The slot the app was last told (init, then `slot` messages). A move keeps the iframe, so it must be told.
  const slotNow = slotFor(item.slot, slotOverride);
  const slotSent = useRef(slotNow);
  useEffect(() => {
    const next = slotUpdate(slotSent.current, slotNow);
    const ctx = frameById(item.id);
    if (next && ctx?.ready) { post(ctx, { type: "slot", slot: next }); slotSent.current = next; }
  }, [slotNow, item.id]);

  // Shown ⇄ hidden without a reload: tell the app (visibility + lifecycle) and let go of what only a visible
  // frame may hold (pop-up room over native pages, the microphone).
  const shownRef = useRef(!hidden);
  const releaseHold = useRef<(() => void) | null>(null);
  // The `visibility` value the app was last told. A window the OS covers and uncovers can fire `visibilitychange` several
  // times in a row (macOS: occlusion, Mission Control, switching between two Mini windows); an app hears a change, not
  // every event, or each repeat would make it reload its data and redraw (the "flicker" of CONTRACT § 5, Frame lifecycle).
  const visSent = useRef<boolean | null>(null);
  useEffect(() => {
    const shown = !hidden;
    if (shownRef.current === shown) return;
    shownRef.current = shown;
    scheduleGlass(); // a hidden frame's glass goes, a shown one's comes back
    const ctx = frameById(item.id);
    if (!ctx?.ready) return;
    if (!shown) { releaseHold.current?.(); micBridge.release(micFrameOf(ctx), "clip"); }
    const visible = shown && document.visibilityState === "visible";
    if (visSent.current !== visible) { visSent.current = visible; post(ctx, { type: "visibility", visible }); }
    post(ctx, { type: "lifecycle", state: lifecycleOf(hidden) });
  }, [hidden, item.id]);

  // A layout effect: the frame must be registered with the bridge in the same task that put its iframe in the page.
  // A passive effect runs after the next paint (or a timer), and by then a small app has loaded and said `hello` to
  // a shell that was not listening yet; in a new native window the paint can be late by a long way (CONTRACT § 5).
  useLayoutEffect(() => {
    const iframe = ref.current;
    const win = iframe?.contentWindow;
    if (!win || !view || !src) return;
    setPhase("loading");
    setLoaded(false);
    let rectOn = false;
    let raf = 0;
    let gone = false;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    const onLoad = () => {
      clearTimeout(loadTimer);
      if (reg.ctx.ready) return;
      loadTimer = setTimeout(() => setLoaded(true), 1500);
    };
    iframe.addEventListener("load", onLoad);
    const tokenR = api.appToken(app.id, { id: view.id, instance: item.id, surface });
    const tokenP = tokenR.then((r) => r.token);
    tokenP.catch((e) => { if (!gone) { setErr(explain(e)); setPhase("error"); } });
    // Tokens last 24 h: push a fresh one before the app's expires (`token` message, CONTRACT § 5).
    let renewTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRenew = (expiresAt?: number) => {
      renewTimer = setTimeout(async () => {
        try {
          const r = await api.appToken(app.id, { id: view.id, instance: item.id, surface });
          if (gone) return;
          post(reg.ctx, { type: "token", token: r.token });
          scheduleRenew(r.expiresAt);
        } catch { if (!gone) scheduleRenew(Date.now() + 5 * 60_000 + 3600_000); }
      }, renewIn(expiresAt, Date.now()));
    };
    tokenR.then((r) => { if (!gone) scheduleRenew(r.expiresAt); }).catch(() => {});

    // Liquid Glass: the app's `glass.panels`, offset by this iframe and clipped to it; nothing while hidden.
    const glass = registerGlassFrame(iframe, () => !live.current.hidden);

    // Rect pushes (native pages follow them): measured once per animation frame, sent only when they changed.
    let lastRect: Rect | null = null;
    let followUntil = 0; // keep measuring every frame until then (CSS transitions, drags, live resizes)
    const measure = (): Rect | null => { const el = ref.current; return el ? toWindowRect(el.getBoundingClientRect(), shellZoom()) : null; };
    const pushRect = () => {
      raf = 0;
      if (!rectOn) return;
      const r = measure();
      if (r && !sameRect(r, lastRect)) { lastRect = r; post(reg.ctx, { type: "rect", ...r }); }
      if (performance.now() < followUntil || dragging.value !== null || document.querySelector(".shell.is-resizing, .shell.is-dragging")) raf = requestAnimationFrame(pushRect);
    };
    const schedule = () => { glass.changed(); if (rectOn && !raf) raf = requestAnimationFrame(pushRect); };
    const follow = (ms = 450) => { followUntil = Math.max(followUntil, performance.now() + ms); schedule(); };
    // An app asked for pop-up room over its native pages (`occlude` message, CONTRACT § 5).
    let appHold: (() => void) | null = null;
    releaseHold.current = () => { if (appHold) { appHold(); appHold = null; } };

    // The document the handoff controller last started (`hello.doc`), and the init it got (state/popHandoff.ts).
    let handoffDoc: { doc?: string; start?: HandoffInit; settings?: ReturnType<typeof readSettings> } | undefined;
    /** The scope this frame was last told (serialised), so an unchanged one is not sent twice. */
    let scopeSent = "";
    const handler = async (msg: AppMessage) => {
      const { item: it, app: a, hidden: hid } = live.current;
      switch (msg.type) {
        case "ui/engineAction": {
          const result = await engineAction(a.id, msg);
          post(reg.ctx, { type: "ui/engineAction.result", re: msg.id, ...result });
          break;
        }
        case "ui/tabDrag":
          if (a.id !== "dev.mini.browser" || hid) break;
          if (msg.active && msg.tab) setTabDrag({ ...msg.tab, appId: a.id, sourceInstance: it.id });
          else if (tabDrag.value?.sourceInstance === it.id) {
            const bounds = ref.current?.getBoundingClientRect();
            finishTabDrag(msg.end && bounds ? { ...msg.end, x: bounds.left + msg.end.x, y: bounds.top + msg.end.y } : undefined);
          }
          break;
        case "hello": {
          // A (re)loaded page in the same window is a new document: whatever the old one was recording ends here.
          micBridge.release(micFrameOf(reg.ctx), "drop");
          glass.report([]); // ...and its glass panels went with it

          // The SDK repeats its `hello` until it hears `init`, with the same `doc` token. A repeat is the same document:
          // it must not start a new handoff document (that would post its in-flight events to it a second time).
          // A `hello` without a token (an older SDK) counts as a new document.
          const repeat = msg.doc !== undefined && handoffDoc?.doc === msg.doc;
          if (!repeat) handoffDoc = { doc: msg.doc };
          const thisDoc = handoffDoc!;
          // Until this document has its init, the old document's `ready` no longer holds.
          if (!repeat) reg.ctx.ready = false;
          try {
            const [token, settings] = await Promise.all([tokenP, thisDoc.settings ??= readSettings(a.id).catch(() => ({}))]);
            if (gone || thisDoc !== handoffDoc) break;
            const ho = live.current.handoff;
            // `handoff: 1` with a `doc` token: the SDK completes handoffs explicitly and tells its repeats apart.
            const start = ho ? (thisDoc.start ??= ho.begin(msg.handoff === 1 && msg.doc !== undefined)) : { params: live.current.item.params };
            const collab = resolveCollabScope(a.id);
            scopeSent = collab ? JSON.stringify(collab) : "";
            post(reg.ctx, {
              type: "init", hostUrl: hostUrl(), token, app: { id: a.id, version: a.version }, desktop: isDesktop(),
              view: { id: view.id, instance: it.id, slot: (slotSent.current = slotFor(it.slot, slotOverride)), params: start.params, ...("resume" in start ? { resume: start.resume } : {}), ...("handoff" in start && start.handoff ? { handoff: start.handoff } : {}) },
              context: contexts.value?.active ?? { workspace: "" }, theme: resolvedTheme.value, ...materialField(), settings, ...(collab ? { collab } : {}), ...(msg.id ? { re: msg.id } : {}),
            });
            markReady(reg.ctx);
            ho?.ready(reg.ctx);
            setPhase("ready");
            clearTimeout(loadTimer);
            reportStarted(a.id, true, undefined, a.version); // AK6: a new version on probation is kept once it says hello
            console.debug(`[mini] frame ready ${it.id} (${a.id})`);
            // A new document always hears where it stands, whatever the last one was told.
            const hiddenNow = live.current.hidden;
            post(reg.ctx, { type: "visibility", visible: (visSent.current = !hiddenNow && document.visibilityState === "visible") });
            post(reg.ctx, { type: "lifecycle", state: lifecycleOf(hiddenNow) });
            // A frame that loads after the setting or the layout changed still starts from the right values.
            post(reg.ctx, { type: "motion", motion: getMotion() });
            post(reg.ctx, { type: "sidebar", visible: sidebarShown.value });
            post(reg.ctx, { type: "audience", audience: audienceContext.value });
            if (a.id === DASHBOARD_APP) { postToDashboard(); void postLibraryToDashboard(); }
          } catch (e) {
            if (gone || thisDoc !== handoffDoc) break;
            setErr(explain(e)); setPhase("error"); reportStarted(a.id, false, explain(e));
          }
          break;
        }
        case "setTitle":
          rememberTitle(it.id, { title: msg.title, subtitle: msg.subtitle });
          if (!hid) titles.value = { ...titles.value, [it.id]: { title: msg.title, subtitle: msg.subtitle } };
          break;
        case "island":
          islands.value = applyIsland(islands.value, { appId: a.id, state: msg.state, text: msg.text, progress: msg.progress });
          break;
        case "openView": {
          // `context` (checked by bridgeMsg): open it in that workspace; the store switches there first.
          const routing = { ...(msg.context ? { context: msg.context } : {}), instance: msg.instance, newInstance: msg.newInstance, slot: msg.slot };
          if (!msg.app || msg.app === a.id) openView({ appId: a.id, viewId: msg.view, params: msg.params, ...routing });
          // Mini's own pages (Settings, Library, Requests …) need no grant: the person sees exactly what opened.
          else if (msg.app === "core") openView({ appId: "core", viewId: msg.view, params: msg.params, ...routing });
          // Another app's view: the host checks the `shell.views` grant and that the app is in the target workspace.
          else tokenP.then((t) => api.openViewAs(t, { appId: msg.app!, viewId: msg.view, params: msg.params, ...routing })).catch((e) => toast(explain(e), { icon: "warn" }));
          break;
        }
        case "toast":
          toast(msg.text, { action: msg.action, onAction: msg.action ? () => post(reg.ctx, { type: "command", name: "toast.action", args: { action: msg.action } }) : undefined });
          break;
        case "focus":
          if (!hid) focusView(it.id);
          break;
        case "handoff.mode":
          // Only a document that got its init can change what it is judged by.
          if (handoffDoc?.start) live.current.handoff?.mode(msg.complete);
          break;
        case "handoff.done":
          // Only the document that got this init can name its handoff id; a stale or unknown id changes nothing. A failed
          // one (`ok: false`) stays uncompleted: the next document gets it again.
          if (handoffDoc?.start?.handoff === msg.handoff) live.current.handoff?.done(msg.handoff, msg.ok);
          break;
        case "requestRect": {
          rectOn = true;
          const r = measure();
          if (r) { lastRect = r; post(reg.ctx, { type: "rect", ...r, ...(msg.id ? { re: msg.id } : {}) }); }
          break;
        }
        case "widgets.suggest": { // AK10: an app suggests one of its widgets; the shell decides, the person adds
          const r = suggestFromApp(a.id, msg);
          post(reg.ctx, { type: "widgets.suggest.result", re: msg.id, ...r });
          break;
        }
        case "suggestion.act": // the Dashboard's Suggested shelf; no other app may press a card
          if (a.id === DASHBOARD_APP && !hid) void actOnSuggestion(msg.card, msg.op);
          break;
        case "suggestions.watch":
          if (a.id === DASHBOARD_APP) { dashboardWatching.value = msg.visible && !hid; if (msg.visible) { postToDashboard(); void refreshSuggestions(); void postLibraryToDashboard(); } }
          break;
        case "widget.place": // the Dashboard's catalog: add to the sidebar, or open the Widget Gallery; no other app may
          if (a.id === DASHBOARD_APP && !hid) void placeFromDashboard(msg);
          break;
        case "occlude":
          if (msg.on && !hid) { if (!appHold) appHold = occlude(`app:${a.id}`); }
          else if (appHold) { appHold(); appHold = null; }
          break;
        case "glass.panels":
          glass.report(msg.panels);
          break;
        case "mic.start": case "mic.devices":
          // Only a frame the person can see may ask for the microphone; the grant check happens in the bridge.
          if (hid) {
            post(reg.ctx, { type: "mic.pending", re: msg.id });
            post(reg.ctx, { type: "mic.error", re: msg.id, name: "NotAllowedError", message: "A hidden view cannot use the microphone." });
          } else void micBridge.handle(micFrameOf(reg.ctx), msg);
          break;
        case "mic.stop": case "mic.cancel":
          void micBridge.handle(micFrameOf(reg.ctx), msg);
          break;
        // Collaborative rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.5).
        case "collab.scope.get": {
          const scope = resolveCollabScope(a.id);
          // No workspace yet: no answer, and the SDK keeps its fail-closed (read-only) fallback.
          if (scope) { scopeSent = JSON.stringify(scope); post(reg.ctx, { type: "collab.scope", re: msg.id, scope }); }
          break;
        }
        case "collab.local": // to this app's other frames here and in the other windows; never back to the sender
          relayCollabLocal(reg.ctx, { room: msg.room, scopeKey: msg.scopeKey, payload: msg.payload });
          break;
        case "collab.mode": {
          // The override is per app: every frame of the app hears the new scope from its own `pushScope` effect.
          const changed = setAppCollabMode(a.id, msg.mode);
          if (!changed) pushScope(true); // the asker always gets an answer
          else if (inTeamContext.value) announce(msg.mode === "personal" ? `${a.manifest.name}: working in your personal copy.` : `${a.manifest.name}: back to the team workspace.`, { key: `collab-mode:${a.id}` });
          break;
        }
        case "collab.status":
          recordCollabStatus(it.id, { room: msg.room, status: msg.status, readOnly: msg.readOnly, peers: msg.peers });
          break;
        case "announce": // a hidden view does not speak; a visible one at most once per 500 ms
          if (!hid) announceFromFrame(it.id, msg.text, msg.priority);
          break;
        case "contextMenu": {
          const r = ref.current?.getBoundingClientRect();
          if (hid) break;
          showAppMenu({ items: msg.items, x: (r?.left ?? 0) + (msg.x ?? 24), y: (r?.top ?? 0) + (msg.y ?? 24), answer: (selected) => { if (msg.id) post(reg.ctx, { type: "commandResult", re: msg.id, output: { selected } }); } });
          break;
        }
      }
    };

    const reg = registerFrame({ itemId: item.id, appId: app.id, win, hostOrigin: new URL(hostUrl()).origin, handler });
    // `collab.scope`: pushed when the context, the person's role or this app's personal-copy mode changes what the app may do.
    wireCollabRelay();
    function pushScope(force = false) {
      const scope = resolveCollabScope(app.id);
      if (!scope || !reg.ctx.ready) return;
      const wire = JSON.stringify(scope);
      if (!force && wire === scopeSent) return;
      scopeSent = wire;
      post(reg.ctx, { type: "collab.scope", scope });
    }
    const stopScope = effect(() => pushScope());
    const ro = new ResizeObserver(schedule);
    if (ref.current) ro.observe(ref.current);
    const onResize = () => follow(250);
    const onMotion = () => follow();
    const motionEvents = ["transitionrun", "transitionend", "animationstart", "animationend"] as const;
    // In the frame layer, the layer tells the frame when it moved (it already follows layout, sidebar and motion).
    // Elsewhere (pop-out window, voice island) the frame follows the window itself.
    const offPlaced = layered ? onPlaced(item.id, () => { glass.changed(); if (rectOn) { cancelAnimationFrame(raf); pushRect(); } }) : null;
    if (!layered) {
      window.addEventListener("resize", onResize);
      window.addEventListener("scroll", schedule, true);
      for (const ev of motionEvents) document.addEventListener(ev, onMotion, true);
      document.addEventListener("fullscreenchange", onResize);
    }
    const onVis = () => {
      const visible = !live.current.hidden && document.visibilityState === "visible";
      // A window that goes to the background stops listening: the clip so far goes back to the app that asked.
      if (!visible) micBridge.release(micFrameOf(reg.ctx), "clip");
      // Before the handshake there is nobody to tell: `hello` answers with the state as it is then.
      if (!reg.ctx.ready || visSent.current === visible) return;
      visSent.current = visible;
      post(reg.ctx, { type: "visibility", visible });
    };
    document.addEventListener("visibilitychange", onVis);
    // Anything that moves the frame without resizing it (layout swaps, sidebar width) also re-pushes the rect.
    const stop = layered ? () => {} : effect(() => { layout.value; sidebarWidth.value; sidebarMode.value; sidebarSheet.value; dragging.value; follow(); });
    return () => {
      gone = true; clearTimeout(renewTimer);
      clearTimeout(loadTimer); iframe.removeEventListener("load", onLoad);
      if (tabDrag.value?.sourceInstance === item.id) setTabDrag(null);
      micBridge.release(micFrameOf(reg.ctx), "drop"); // the frame is gone: nobody to give audio to
      if (appHold) { appHold(); appHold = null; }
      releaseHold.current = null;
      stop(); stopScope(); offPlaced?.(); ro.disconnect(); cancelAnimationFrame(raf); glass.dispose();
      forgetCollabStatus(item.id); forgetFrameAnnouncer(item.id);
      if (!layered) {
        window.removeEventListener("resize", onResize); window.removeEventListener("scroll", schedule, true);
        for (const ev of motionEvents) document.removeEventListener(ev, onMotion, true);
        document.removeEventListener("fullscreenchange", onResize);
      }
      document.removeEventListener("visibilitychange", onVis);
      reg.unregister();
    };
    // A new instance id / app version / retry remounts the iframe (key on the element below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, app.id, app.version, view?.id, attempt]);

  if (!view || !src) {
    return <div class="frame-note"><Icon name="warn" size={20} /><div>{app.manifest.name} has no view called "{item.viewId}".</div></div>;
  }
  return (
    <>
      <iframe
        key={`${item.id}:${app.version}:${attempt}`} ref={ref} src={src} data-item={item.id}
        data-native={app.manifest.capabilities?.some((c) => c.id === "host.webview") ? "1" : undefined}
        title={`${app.manifest.name}${view.title && view.title !== app.manifest.name ? ` · ${view.title}` : ""}`}
        sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads" allow="clipboard-read; clipboard-write; microphone" referrerpolicy="no-referrer"
      />
      {phase === "loading" && !hidden && (layered
        ? !loaded && <BootNote app={app} />
        : <div class="frame-note" style={{ pointerEvents: "none", background: "transparent" }} aria-hidden="true" />)}
      {phase === "error" && (
        <div class="frame-note" role="alert">
          <Icon name="warn" size={20} />
          <div style={{ maxWidth: 320 }}>{app.manifest.name} could not start. {err}</div>
          <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      )}
    </>
  );
}

/** While a frame boots: the ground at once, then the app's icon and a spinner (frame/layer/layer.css). */
function BootNote({ app }: { app: InstalledApp }) {
  return (
    <div class="fl-boot" role="status" aria-label={`Opening ${app.manifest.name}`}>
      <AppIcon src={api.iconUrl(app.id)} size={28} fallback="box" />
      <Spinner size={14} color="var(--muted)" />
    </div>
  );
}
