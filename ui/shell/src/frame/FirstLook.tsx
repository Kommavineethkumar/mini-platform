// First look (Labs, off by default; the switch is Builder's `labsFirstLook`, also in Settings › Labs): the first time a person opens or
// focuses a pane of an app version whose manifest has an `intro`, a small blue card sits inside the pane under its header, its arrow
// pointing up at the pane's title: a badge, a bold title, one line of text, "1 of 3" and Next, then "Got it". Got it or Escape marks
// what was shown as seen on this device, so it never shows again for that version. Display only: plain text nodes, no links, no
// markup, nothing run, no new permission. Mounted once in the main window (WindowApp.tsx); the rules are state/firstLook.ts.
//
// Themes: every colour is a CSS variable, so a change of theme, accent, light/dark or pack repaints the card with nothing kept in
// script. Each frame gives the note its own voice in firstLook.css (`:root[data-frame=…]`), and a pack's stylesheet can restyle it
// through the parts `note`, `note-badge` and `note-button` (state/packStyle.ts). Placement reads what the frame drew: the room above
// the pane's `.pbody`, measured again when the frame changes or the body resizes. Under Poster the card wears its app's colour pair,
// read from the pair number the frame put on the pane's band.
//
// A series of notes also has a small close button, so a pointer can put the rest away early as Escape does; Got it and close
// both mark every note of the series as seen. Next keeps focus from note to note, so a hidden status line says each new note.
import { computed, effect, signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { IconButton, Portal, useOverlayHold, useOverlayReady, useExit } from "@mini/kit";
import { BUILDER_LAB_APP, labById, labOn, readLab } from "../state/labs";
import { appById, dragging, eventTaps, focused, isRuntimeWindow, layout, paletteOpen } from "../state/store";
import { packFrame } from "../state/themePack";
import { deviceStorage, headHeight, introFor, markSeen, placeCard, readSeen, stepLabel, writeSeen, type FirstLookShow, type SeenMap } from "../state/firstLook";
import "./firstLook.css";

/** The lab's switch, followed from Builder's settings. Off until it has been read. */
export const firstLookOn = signal(false);
/** The notes this device has seen, per app and version. */
export const firstLookSeen = signal<SeenMap>(readSeen(deviceStorage()));

let wired = false;
let settingsRevision = 0;
let tap: ((ev: MiniEvent) => void) | null = null;
let stopInstalled: (() => void) | null = null;
/** Builder is installed here: only then is there a switch to read (reading it without Builder only earns a 404). */
const builderHere = computed(() => appById.value.has(BUILDER_LAB_APP));
/** Follow the switch: read once, then on Builder's `app.settings` (the Labs page and Builder both save there) and when Builder changes. */
export function wireFirstLook(): void {
  if (wired) return;
  wired = true;
  const lab = labById("firstlook");
  const pull = async () => {
    if (!lab || !builderHere.peek()) return;
    const revision = ++settingsRevision;
    try {
      const on = await readLab(lab);
      // An older reply must not bring the card back after a newer setting arrived.
      if (settingsRevision === revision) firstLookOn.value = on;
    } catch { /* the host is away: the switch stays as it was (off at start) */ }
  };
  // Read once Builder is in the app list (at start, or when it is installed later); nothing is asked of a host without it.
  stopInstalled = effect(() => {
    if (builderHere.value) void pull();
    else {
      // Removal retires any request made for the previous installation.
      ++settingsRevision;
      firstLookOn.value = false;
    }
  });
  tap = (ev) => {
    if (ev.appId !== BUILDER_LAB_APP || !builderHere.peek()) return;
    if (ev.type === "app.settings" && ev.settings && typeof ev.settings === "object") {
      ++settingsRevision;
      firstLookOn.value = labOn((ev.settings as Record<string, unknown>).labsFirstLook);
    } else if (ev.type === "app.settings" || ev.type === "apps.changed") void pull();
  };
  eventTaps.add(tap);
}

/** Remember what `show` showed as seen, here and in this device's storage. */
export function dismissFirstLook(show: FirstLookShow): void {
  const next = markSeen(firstLookSeen.peek(), show.appId, show.version, show.steps.map((s) => s.index));
  firstLookSeen.value = next;
  writeSeen(deviceStorage(), next);
}

/** Test hook: forget wiring (and its event tap), turn the switch off and forget what was seen in memory. */
export function resetFirstLookForTest(): void {
  wired = false;
  ++settingsRevision;
  if (tap) eventTaps.delete(tap);
  tap = null;
  stopInstalled?.();
  stopInstalled = null;
  firstLookOn.value = false;
  firstLookSeen.value = {};
}

export function FirstLook() {
  const item = focused.value;
  // Not over a pop-out window, a sidebar panel, a drag or the command bar: the card belongs to a pane that is plainly in front.
  if (isRuntimeWindow || !item || item.slot === "sidebar-panel" || dragging.value !== null || paletteOpen.value) return null;
  const show = introFor(appById.value.get(item.appId), item.viewId, firstLookSeen.value, firstLookOn.value);
  if (!show) return null;
  return <Portal><FirstLookCard key={`${item.id}|${show.appId}@${show.version}|${show.steps.map((s) => s.index).join(",")}`} show={show} paneId={item.id} /></Portal>;
}

const paneEl = (id: string): HTMLElement | null => {
  const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id;
  return document.querySelector<HTMLElement>(`section.pane[data-pane="${esc}"]`);
};

function FirstLookCard({ show, paneId }: { show: FirstLookShow; paneId: string }) {
  useOverlayHold("first-look"); // native pages are swapped for pictures while the card is up, so it sits above them
  const ready = useOverlayReady();
  const [at, setAt] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  // Poster's colour pair (1 to 6) of the app's band, a number and never a colour: the frame's css turns it into --c/--k.
  const [pair, setPair] = useState<string | null>(null);
  // Counts the pane turning up on the page after this card did, so the card is placed then.
  const [arrived, setArrived] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  const primary = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  const lay = layout.value; // placed again when panes move or resize
  const frame = packFrame.value; // and when the pack's frame changes, which redraws every pane's head
  const steps = show.steps;
  const i = Math.min(at, steps.length - 1);
  const step = steps[i];
  const last = i >= steps.length - 1;
  const ids = `flk-${paneId.replace(/[^A-Za-z0-9_-]/g, "_")}`;

  useLayoutEffect(() => {
    const pane = paneEl(paneId);
    if (!pane) {
      setPos(null); setPair(null);
      // The frame draws a newly opened pane in its own pass, which can land after this card's: look again once it is on the page.
      if (typeof MutationObserver === "undefined") return;
      const mo = new MutationObserver(() => { if (paneEl(paneId)) { mo.disconnect(); setArrived((n) => n + 1); } });
      mo.observe(document.body, { childList: true, subtree: true });
      return () => mo.disconnect();
    }
    const body = () => pane.querySelector<HTMLElement>(":scope > .pbody");
    const place = () => {
      const r = pane.getBoundingClientRect();
      const b = body()?.getBoundingClientRect();
      const ph = pane.querySelector<HTMLElement>(".phead")?.getBoundingClientRect().height;
      const head = headHeight(r.top, r.height, b ? b.top : null, ph ?? null);
      setPos(placeCard({ left: r.left, top: r.top, width: r.width, height: r.height }, head, { w: window.innerWidth, h: window.innerHeight }));
      const p = pane.querySelector("[data-pair]")?.getAttribute("data-pair") ?? null;
      setPair(p && /^[1-9]$/.test(p) ? p : null);
    };
    place();
    // A frame change re-renders the panes' heads in the same pass; measure once more after it has painted.
    const raf = typeof requestAnimationFrame === "undefined" ? 0 : requestAnimationFrame(place);
    window.addEventListener("resize", place);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(pane);
    const b = body();
    if (b) ro?.observe(b);
    return () => { if (raf) cancelAnimationFrame(raf); window.removeEventListener("resize", place); ro?.disconnect(); };
  }, [paneId, lay, frame, arrived]);

  // Shown: the primary button takes the keyboard, so Enter steps on and Escape closes.
  const shown = ready && pos !== null;
  useEffect(() => { if (shown) primary.current?.focus({ preventScroll: true }); }, [shown]);

  const close = () => {
    const back = opener.current;
    const inside = !!root.current?.contains(document.activeElement);
    dismissFirstLook(show);
    // Focus goes back where it was (the app's frame, a pane control) when the card had it.
    if (inside && back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !root.current?.contains(document.activeElement)) return;
      e.preventDefault(); e.stopPropagation();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  });

  const count = stepLabel(i, steps.length);
  return (
    <div ref={root} class="flk" role="dialog" aria-modal="false" aria-labelledby={`${ids}-t`} aria-describedby={`${ids}-b`}
      data-ready={shown ? "1" : "0"} data-pair={pair ?? undefined} hidden={pos === null}
      style={pos ? { left: `${pos.left}px`, top: `${pos.top}px`, width: `${pos.width}px` } : undefined}>
      <span class="flk-arrow" aria-hidden="true" />
      {show.appName && <div class="flk-app">{show.appName}</div>}
      <div class="flk-top">
        <span id={`${ids}-t`} class="flk-title">{step.title}</span>
        {show.badge && <span class="flk-badge">{show.badge}</span>}
        {!last && <IconButton icon="x" label="Close notes" size={12} onClick={close} />}
      </div>
      <p id={`${ids}-b`} class="flk-body">{step.body}</p>
      <div class="flk-foot">
        {count && <span class="flk-count" aria-label={`Note ${count}`}>{count}</span>}
        <span class="flk-grow" />
        {/* The focus ring is drawn on this holder in the card's own text colour, so it shows on whatever the theme paints the card. */}
        <span class="flk-act"><button ref={primary} type="button" class="flk-btn" onClick={() => (last ? close() : setAt(i + 1))}>{last ? "Got it" : "Next"}</button></span>
      </div>
      <span class="sr-only" role="status">{i > 0 ? `Note ${count}. ${step.title}. ${step.body}` : ""}</span>
    </div>
  );
}
