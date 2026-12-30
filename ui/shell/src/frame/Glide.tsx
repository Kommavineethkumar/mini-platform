// Glide (lab `labs.glide`, state/glide.ts): switch apps by pulling back from the one in front. Hold Control and tap Tab
// (Ctrl+Tab off a Mac): the view in front shrinks back onto a canvas where every open view stands, stacked in the order
// you last used them, over the window blurred behind. Each Tab glides the camera to the next view on a spring (Shift goes
// back), an app rail on the left lights the one you are on, and a minimap shows where you are. Letting go of Control
// pushes back in until that view fills the panes; Escape goes back to where you were. Space pulls back to the whole
// canvas. The palette's "Glide between apps" opens it without a held key: Return lands, Escape leaves.
//
// What makes it Mini's: each card carries the app's live line from the island (Needs you, Working with its progress,
// Listening), so gliding past the Agent shows what it is doing, and N glides straight to the next view that needs you.
// The canvas wears the theme: every colour, radius and shadow is a token, and a theme pack (yours, or one your company
// publishes through the portal) can give the backdrop its own colour with its own token `x-glide`.
//
// The apps that are open but out of sight (the sidebar's Open apps) stand on the canvas too: with one pane, opening an app puts the
// one before it out of sight, so they are most of what there is to glide to. Landing on one is a press on its row in the sidebar.
//
// The canvas draws cards, not the apps themselves: an app frame is never moved or resized by Glide (the frame layer
// keeps every iframe where it is). The cards are see-through while a view fills the panes and grow solid as the camera
// pulls back, so the view in front is what you see at both ends of the move. Landing goes through `replaceLayout`
// (Undo layout change steps back); nothing is closed. Reduced motion jumps instead of gliding.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, SPRINGS, reducedMotion, springAnimator, useOverlayHold, type SpringAnimator, formatShortcut } from "@mini/kit";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { CORE, findItem, type ViewItem } from "../state/layout";
import { labGlide } from "../state/labSignals";
import { openRows, showApp } from "../state/openApps";
import { focusView, focusedId, islandEntries, itemTitle as titleOf, layout, replaceLayout } from "../state/store";
import { shortcutOs } from "../state/shortcuts";
import { pageIcon } from "../state/pages";
import {
  GLIDE_SCALE, isOpenAppItem, withOpenApps, appHue, canvasBox, cardStatuses, nextNeeding, canvasTransform, cameraOn, cardBox, frontLayout, glideItems, overviewCamera, pullback, stepIndex, toMinimap, viewportBox,
  type Box, type Camera, type CardStatus, type Size,
} from "../state/glide";
import { glideMru, glideRelease, glideRequest, wireGlideMru } from "../state/glideStore";
import { isGlideChord } from "@mini/types/shellKeys";
import { broadcast } from "./bridge";
import { focusFrontView, focusOrigin, returnFocus } from "./focusReturn";
import "./glide.css";

/** The minimap's size on screen (px). */
const MAP: Size = { w: 112, h: 84 };
/** Wheel travel (px) that moves one view. */
const WHEEL_STEP = 60;

type Phase = "choose" | "landing" | "leaving";
interface Session {
  items: ViewItem[];
  sel: number;
  held: boolean;
  overview: boolean;
  phase: Phase;
  /** The panes' box on screen when Glide opened. */
  view: Box;
  /** Where focus was, for Escape. */
  origin: HTMLElement | null;
}

/** The panes' box on screen (the whole window when there is no #main). */
function panesBox(): Box {
  const r = document.querySelector("#main")?.getBoundingClientRect();
  if (r && r.width > 0 && r.height > 0) return { x: r.left, y: r.top, w: r.width, h: r.height };
  return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
}

const sizeOf = (b: Box): Size => ({ w: b.w, h: b.h });
const camVec = (c: Camera) => [c.x, c.y, c.s];
const vecCam = (v: readonly number[]): Camera => ({ x: v[0] ?? 0, y: v[1] ?? 0, s: v[2] ?? 1 });
/** Stop within half a pixel, and within 1/2000 of the scale. */
const CAM_TOLERANCE = [0.5, 0.5, 0.0005];

// The chord itself (Control+Tab) is `isGlideChord` in @mini/types/shellKeys: an app frame's SDK runtime matches with the
// same function while the lab is on, because keyboard focus in a frame keeps the key from this window.
export { isGlideChord };

/** A card's words. An app out of sight says what it was last showing; a title that only repeats the app's name is left out. */
function itemTitle(it: ViewItem): { app: string; title: string; icon: string } {
  const t = titleOf(it);
  const title = isOpenAppItem(it) ? openRows.peek().find((r) => r.appId === it.appId)?.title ?? "" : t.title;
  return { ...t, title: title === t.app ? "" : title };
}
/** The view a card stands for as it is now, or null once it is closed. */
function stillOpen(it: ViewItem | undefined): ViewItem | null {
  if (!it) return null;
  if (isOpenAppItem(it)) return openRows.peek().some((r) => r.appId === it.appId) ? it : null;
  const cur = findItem(layout.peek(), it.id);
  return cur?.slot === "pane" ? cur : null;
}

function sayItem(it: ViewItem, i: number, n: number): string {
  const t = itemTitle(it);
  const st = cardStatuses(islandEntries.peek()).get(it.appId);
  return `${t.app}${t.title ? `, ${t.title}` : ""}.${st ? ` ${statusWords(st)}.` : ""} ${i + 1} of ${n}.`;
}

const STATUS_LABEL: Record<CardStatus["kind"], string> = { needs: "Needs you", working: "Working", listening: "Listening" };
const statusWords = (st: CardStatus) => (st.text && st.text !== STATUS_LABEL[st.kind] ? `${STATUS_LABEL[st.kind]}: ${st.text}` : STATUS_LABEL[st.kind]);

/** A card's live line: what the app is doing now (the island's state for it), so a glide past it shows the work. */
function StatusLine({ st }: { st: CardStatus | undefined }) {
  if (!st) return null;
  return (
    <span class={`gl-status ${st.kind}`}>
      <span class="gl-status-dot" aria-hidden="true" />{statusWords(st)}
      {st.kind === "working" && st.progress !== undefined && <span class="gl-progress" aria-hidden="true"><span style={{ width: `${Math.round(st.progress * 100)}%` }} /></span>}
    </span>
  );
}

function ItemIcon({ item, size }: { item: ViewItem; size: number }) {
  if (item.appId === CORE) return <Icon name={pageIcon(item.viewId)} size={size} />;
  return <AppIcon src={api.iconUrl(item.appId)} size={size} fallback={itemTitle(item).icon} />;
}

export function Glide() {
  const on = labGlide.value;
  const [session, setSession] = useState<Session | null>(null);
  const live = useRef<Session | null>(null);
  const anim = useRef<SpringAnimator | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const frameBox = useRef<HTMLDivElement>(null);
  const wheel = useRef(0);
  const started = useRef<Session | null>(null);
  /** A check run on every drawn frame, for a move that changes course partway (a quick tap's arc). */
  const waypoint = useRef<((cam: Camera) => boolean) | null>(null);

  useEffect(() => { if (on) wireGlideMru(); }, [on]);
  // Keyboard focus in an app frame keeps the chord from this window, so while the lab is on every frame is told to
  // forward it (`shell.glide`), and told to stop when the lab goes off. A frame that loads later hears it with its
  // `init` (AppFrame). With the lab never on nothing is sent, and a frame has no listener for the chord at all.
  useEffect(() => {
    if (!on) return;
    broadcast({ type: "shell.chords", glide: true });
    return () => broadcast({ type: "shell.chords", glide: false });
  }, [on]);
  // Native pages step aside while it is up, so the canvas shows over them too.
  useOverlayHold("glide", !!session);

  const update = (next: Session | null) => { live.current = next; setSession(next); };

  const draw = (v: readonly number[]) => {
    const s = live.current;
    if (!s) return;
    const cam = vecCam(v);
    if (waypoint.current?.(cam)) waypoint.current = null;
    const center = { x: s.view.x + s.view.w / 2, y: s.view.y + s.view.h / 2 };
    if (canvas.current) canvas.current.style.transform = canvasTransform(cam, center);
    root.current?.style.setProperty("--glide-p", String(Math.round(pullback(cam.s) * 1000) / 1000));
    const fb = frameBox.current;
    if (fb) {
      const view = sizeOf(s.view);
      const m = toMinimap(viewportBox(cam, view), canvasBox(s.items.length, view), MAP);
      fb.style.transform = `translate(${Math.round(m.x * 10) / 10}px, ${Math.round(m.y * 10) / 10}px)`;
      fb.style.width = `${Math.max(2, Math.round(m.w))}px`;
      fb.style.height = `${Math.max(2, Math.round(m.h))}px`;
    }
  };

  const close = (land: boolean) => {
    const s = live.current;
    anim.current?.stop();
    anim.current = null;
    started.current = null;
    waypoint.current = null;
    update(null);
    if (!s) return;
    if (land) focusFrontView();
    else if (!returnFocus(s.origin)) focusFrontView();
  };

  const choiceCamera = (s: Session): Camera => (s.overview ? overviewCamera(s.items.length, sizeOf(s.view)) : cameraOn(s.sel, sizeOf(s.view), GLIDE_SCALE));

  const select = (i: number, opts: { overview?: boolean } = {}) => {
    const s = live.current;
    if (s?.phase !== "choose") return;
    const next: Session = { ...s, sel: stepIndex(i, 0, s.items.length), overview: opts.overview ?? false };
    update(next);
    anim.current?.to(camVec(choiceCamera(next)));
    const it = next.items[next.sel];
    if (it) announce(sayItem(it, next.sel, next.items.length), { key: "glide", coalesceMs: 120 });
  };
  const move = (step: number) => { const s = live.current; if (s) select(stepIndex(s.sel, step, s.items.length)); };
  const toggleOverview = () => { const s = live.current; if (s) select(s.sel, { overview: !s.overview }); };

  // A view closed while the canvas is up: it leaves the canvas, and the choice stays on the same view when that is still
  // there. With fewer than two views left there is nothing to glide between.
  const dropClosed = () => {
    const s = live.current;
    if (s?.phase !== "choose") return;
    const items = s.items.flatMap((it) => stillOpen(it) ?? []);
    if (items.length === s.items.length) return;
    if (items.length < 2) { announce("The other views closed, so there is nothing to glide to.", { key: "glide" }); cancel(); return; }
    const chosen = s.items[s.sel]?.id;
    const kept = items.findIndex((it) => it.id === chosen);
    const next: Session = { ...s, items, sel: kept >= 0 ? kept : Math.min(s.sel, items.length - 1) };
    update(next);
    anim.current?.to(camVec(choiceCamera(next)));
    const it = next.items[next.sel];
    if (it && kept < 0) announce(sayItem(it, next.sel, next.items.length), { key: "glide", coalesceMs: 120 });
  };

  const land = (i?: number) => {
    const s = live.current;
    if (s?.phase !== "choose") return;
    const sel = i ?? s.sel;
    // The chosen view as it stands now: the session's list is a snapshot, so views may have closed or focus moved since.
    const it = stillOpen(s.items[sel]);
    if (!it) { cancel(); return; }
    const next: Session = { ...s, sel, phase: "landing", overview: false };
    update(next);
    // The layout changes now, so the chosen view is the one under the cards as they clear. Compared by id: the view in
    // front when Glide opened may no longer be the one focused.
    if (isOpenAppItem(it)) showApp(it.appId);
    else if (it.id !== focusedId.peek()) {
      const l = frontLayout(layout.peek(), focusedId.peek(), it.id);
      if (l) replaceLayout(l, [], it.id); else focusView(it.id);
    }
    const t = itemTitle(it);
    announce(`${t.app}${t.title ? `, ${t.title}` : ""}.`, { key: "glide" });
    const a = anim.current;
    if (!a) { close(true); return; }
    const view = sizeOf(s.view);
    const full = camVec(cameraOn(sel, view, 1));
    waypoint.current = null;
    const now = vecCam(a.values);
    if (pullback(now.s) >= 0.5 || sel === 0 || reducedMotion()) { a.to(full, () => close(true)); return; }
    // A quick tap: the camera has hardly pulled back, so it arcs: back out while it travels, and in once it is most of
    // the way there, keeping its speed (a spring retargeted mid-flight bends rather than restarts).
    const there = cameraOn(sel, view, GLIDE_SCALE);
    const from = now.y;
    a.to(camVec(there));
    waypoint.current = (cam) => {
      if (Math.abs(cam.y - there.y) > Math.abs(from - there.y) * 0.45) return false;
      a.to(full, () => close(true));
      return true;
    };
  };

  const cancel = () => {
    const s = live.current;
    if (s?.phase !== "choose") return;
    update({ ...s, phase: "leaving", overview: false });
    waypoint.current = null;
    const a = anim.current;
    if (!a) { close(false); return; }
    a.to(camVec(cameraOn(0, sizeOf(s.view), 1)), () => close(false));
  };

  const start = (held: boolean, step: number) => {
    if (live.current) { move(step); return; }
    const l = layout.peek();
    const items = withOpenApps(glideItems(l, focusedId.peek(), glideMru.peek()), l, openRows.peek());
    if (items.length < 2) { announce("Only one view is open, so there is nothing to glide to."); return; }
    const s: Session = { items, sel: stepIndex(0, step, items.length), held, overview: false, phase: "choose", view: panesBox(), origin: focusOrigin() };
    update(s);
  };

  // A new session: start the camera on the view in front, at full size, then pull back to the chosen one.
  useLayoutEffect(() => {
    const s = live.current;
    if (!s || started.current) return;
    started.current = s;
    const view = sizeOf(s.view);
    const a = springAnimator(camVec(cameraOn(0, view, 1)), SPRINGS.glide, draw, { tolerance: CAM_TOLERANCE });
    anim.current = a;
    draw(a.values);
    // Take the keyboard, and take it back once more if a closing palette hands focus back to where it was.
    root.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (live.current === s && root.current && document.activeElement !== root.current) root.current.focus({ preventScroll: true });
    }));
    // A quick tap (Control already up) lands as soon as the session exists.
    if (s.phase === "landing") return;
    a.to(camVec(choiceCamera(s)));
    const it = s.items[s.sel];
    if (it) announce(`Glide. ${sayItem(it, s.sel, s.items.length)}`, { key: "glide" });
  }, [session]);

  // The palette's request, or the chord from an app frame (held).
  // Taken whether or not the lab is on, so a request made with it off cannot be replayed by a later mount.
  useEffect(() => glideRequest.subscribe((r) => {
    if (!r) return;
    glideRequest.value = null;
    if (!labGlide.peek()) return;
    // The chord opens nothing behind a dialog, wherever it was pressed (the palette's own request comes as it closes).
    if (r.held && !live.current && document.querySelector('[aria-modal="true"]')) return;
    start(r.held, r.step);
  }), []);

  // Control let go while an app frame still had the keyboard: this window never hears that keyup, the frame says so.
  useEffect(() => {
    let seen = glideRelease.peek();
    return glideRelease.subscribe((n) => {
      if (n === seen) return;
      seen = n;
      const s = live.current;
      if (s?.held && s.phase === "choose") land();
    });
  }, []);

  // Views that close while the canvas is up.
  useEffect(() => layout.subscribe(dropClosed), []);
  useEffect(() => openRows.subscribe(dropClosed), []);

  // Keys: the chord opens it (from anywhere the shell has the keyboard); while it is up, it owns the keyboard.
  useEffect(() => {
    if (!on) return;
    const onDown = (e: KeyboardEvent) => {
      const s = live.current;
      if (!s) {
        if (!isGlideChord(e) || e.isComposing || e.defaultPrevented) return;
        if (document.querySelector('[aria-modal="true"]')) return; // a dialog or the palette has the keyboard
        e.preventDefault(); e.stopPropagation();
        if (!e.repeat) start(true, e.shiftKey ? -1 : 1); // a held Tab never opens it again behind a landing
        return;
      }
      if (s.phase !== "choose") { if (e.key !== "Control") { e.preventDefault(); e.stopPropagation(); } return; }
      // A missed Control release lands on the next key, except an explicit Escape still goes back.
      if (s.held && !e.ctrlKey && e.key !== "Control" && e.key !== "Escape") { e.preventDefault(); e.stopPropagation(); land(); return; }
      let handled = true;
      // A held Tab moves one view per press, not a spin through every card; the arrows keep repeating to travel further.
      if (e.key === "Tab") { if (!e.repeat) move(e.shiftKey ? -1 : 1); }
      else if (e.key === "ArrowDown" || e.key === "ArrowRight") move(1);
      else if (e.key === "ArrowUp" || e.key === "ArrowLeft") move(-1);
      else if (e.key === "Home") select(0);
      else if (e.key === "End") select(s.items.length - 1);
      else if (e.key === " " || e.code === "Space") toggleOverview();
      else if (e.key === "n" || e.key === "N") {
        const i = nextNeeding(s.items, s.sel, cardStatuses(islandEntries.peek()));
        if (i >= 0) select(i); else announce("Nothing open needs you.", { key: "glide" });
      }
      else if (e.key === "Enter") land();
      else if (e.key === "Escape") cancel();
      else if (e.key === "Control" || e.key === "Shift") handled = false;
      else handled = true; // nothing else reaches the page while the canvas is up
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    };
    const onUp = (e: KeyboardEvent) => {
      const s = live.current;
      if (s?.held && s.phase === "choose" && e.key === "Control") { e.preventDefault(); land(); }
    };
    const onBlur = () => { if (live.current?.phase === "choose") cancel(); };
    // A keyup nobody heard (Control let go as the keyboard moved from an app frame to this window): the pointer knows
    // whether Control is still down, so the first move or press without it lands instead of leaving the canvas open.
    const onPointer = (e: PointerEvent) => {
      const s = live.current;
      if (s?.held && s.phase === "choose" && !e.ctrlKey) land();
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointermove", onPointer, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointermove", onPointer, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, [on]);

  // Turning the lab off closes it where it is.
  useEffect(() => { if (!on && live.current) close(false); }, [on]);
  useEffect(() => () => { anim.current?.stop(); }, []);

  if (!on || !session) return null;
  const s = session;
  const view = sizeOf(s.view);
  const all = canvasBox(s.items.length, view);
  const sel = s.items[s.sel];
  const selT = sel ? itemTitle(sel) : null;
  const mac = shortcutOs === "mac";
  const tab = formatShortcut("Tab"), shift = mac ? "⇧" : "Shift";
  const status = cardStatuses(islandEntries.value);
  const needing = s.items.some((it) => status.get(it.appId)?.kind === "needs");

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    wheel.current += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(wheel.current) < WHEEL_STEP) return;
    move(wheel.current > 0 ? 1 : -1);
    wheel.current = 0;
  };

  return (
    <div ref={root} class="glide" data-testid="glide" data-phase={s.phase} data-overview={s.overview ? "" : undefined}
      role="dialog" aria-modal="true" aria-label="Glide between apps" tabIndex={-1}
      onWheel={onWheel} onClick={(e) => { if (e.target === e.currentTarget) cancel(); }}>
      <div class="gl-backdrop" aria-hidden="true" onClick={() => cancel()} />
      <div ref={canvas} class="gl-canvas" aria-hidden="true">
        {s.items.map((it, i) => {
          const b = cardBox(i, view);
          const t = itemTitle(it);
          return (
            <div key={it.id} class={`gl-card${i === s.sel ? " sel" : ""}`} data-item={it.id}
              style={{ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, "--gl-hue": String(appHue(it.appId)) }}
              onClick={(e) => { e.stopPropagation(); if (s.phase === "choose") land(i); }}>
              <div class="gl-bar"><ItemIcon item={it} size={16} /><span class="gl-app">{t.app}</span>{t.title && <span class="gl-ttl">{t.title}</span>}</div>
              <div class="gl-body">
                <span class="gl-mark"><ItemIcon item={it} size={72} /></span>
                <span class="gl-name">{t.title || t.app}</span>
                <StatusLine st={status.get(it.appId)} />
              </div>
            </div>
          );
        })}
      </div>

      <div class="gl-rail" role="listbox" aria-label="Open views" aria-activedescendant={sel ? `gl-opt-${sel.id}` : undefined}
        style={{ left: `${Math.round(s.view.x + 16)}px`, top: `${Math.round(s.view.y + s.view.h / 2)}px` }}>
        {s.items.map((it, i) => {
          const t = itemTitle(it);
          return (
            <div key={it.id} id={`gl-opt-${it.id}`} role="option" aria-selected={i === s.sel} class={`gl-tile${i === s.sel ? " sel" : ""}`}
              title={t.title ? `${t.app}: ${t.title}` : t.app}
              onClick={(e) => { e.stopPropagation(); if (s.phase !== "choose") return; if (i === s.sel) land(i); else select(i); }}>
              <ItemIcon item={it} size={36} />
              {status.get(it.appId) && <span class={`gl-dot ${status.get(it.appId)!.kind}`} aria-hidden="true" />}
              {i === s.sel && (
                <span class="gl-label"><span class="gl-label-app">{t.app}</span>{t.title && <span class="gl-label-ttl">{t.title}</span>}{status.get(it.appId) && <span class={`gl-label-st ${status.get(it.appId)!.kind}`}>{statusWords(status.get(it.appId)!)}</span>}</span>
              )}
            </div>
          );
        })}
      </div>

      <div class="gl-map" aria-hidden="true" style={{ left: `${Math.round(s.view.x + s.view.w - MAP.w - 16)}px`, top: `${Math.round(s.view.y + s.view.h - MAP.h - 16)}px`, width: `${MAP.w}px`, height: `${MAP.h}px` }}>
        {s.items.map((it, i) => {
          const m = toMinimap(cardBox(i, view), all, MAP);
          return <span key={it.id} class={`gl-map-card${i === s.sel ? " sel" : ""}`} style={{ left: `${m.x}px`, top: `${m.y}px`, width: `${Math.max(2, m.w)}px`, height: `${Math.max(2, m.h)}px`, "--gl-hue": String(appHue(it.appId)) }} />;
        })}
        <span ref={frameBox} class="gl-map-view" />
      </div>

      <div class="gl-hint" aria-hidden="true" style={{ left: `${Math.round(s.view.x + s.view.w / 2)}px`, top: `${Math.round(s.view.y + s.view.h - 16)}px` }}>
        {s.held ? <><span class="kbd">{mac ? "⌃ ⇥" : "Ctrl+Tab"}</span> next</> : <><span class="kbd">{tab}</span> next</>}
        <span class="kbd">{shift}</span> back <span class="kbd">Space</span> {s.overview ? "closer" : "everything"}
        {needing && <><span class="kbd">N</span> needs you</>}
        {s.held ? <> · let go to open</> : <> <span class="kbd">{formatShortcut("Enter")}</span> open</>} <span class="kbd">Esc</span> stay
      </div>
      <span class="sr-only">{selT ? `${selT.app}${selT.title ? `, ${selT.title}` : ""}` : ""}</span>
    </div>
  );
}
