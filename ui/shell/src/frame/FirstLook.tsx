// First look (Labs, off by default; the switch is Builder's `labsFirstLook`, also in Settings › Labs): the first time a person opens or
// focuses a pane of an app version whose manifest has an `intro`, a small blue card sits inside the pane under its header, its arrow
// pointing up at the pane's title: a badge, a bold title, one line of text, "1 of 3" and Next, then "Got it". Got it or Escape marks
// what was shown as seen on this device, so it never shows again for that version. Display only: plain text nodes, no links, no
// markup, nothing run, no new permission. Mounted once in the main window (WindowApp.tsx); the rules are state/firstLook.ts.
import { signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Portal, useOverlayHold, useOverlayReady } from "@mini/kit";
import { BUILDER_LAB_APP, labById, labOn, readLab } from "../state/labs";
import { appById, dragging, eventTaps, focused, isRuntimeWindow, layout, paletteOpen } from "../state/store";
import { deviceStorage, introFor, markSeen, placeCard, readSeen, stepLabel, writeSeen, type FirstLookShow, type SeenMap } from "../state/firstLook";
import "./firstLook.css";

/** The lab's switch, followed from Builder's settings. Off until it has been read. */
export const firstLookOn = signal(false);
/** The notes this device has seen, per app and version. */
export const firstLookSeen = signal<SeenMap>(readSeen(deviceStorage()));

let wired = false;
let tap: ((ev: MiniEvent) => void) | null = null;
/** Follow the switch: read once, then on Builder's `app.settings` (the Labs page and Builder both save there) and when Builder changes. */
export function wireFirstLook(): void {
  if (wired) return;
  wired = true;
  const lab = labById("firstlook");
  const pull = async () => {
    if (!lab) return;
    try { firstLookOn.value = await readLab(lab); }
    catch { /* Builder is not installed here, or the host is away: the switch stays as it was (off at start) */ }
  };
  void pull();
  tap = (ev) => {
    if (ev.appId !== BUILDER_LAB_APP) return;
    if (ev.type === "app.settings" && ev.settings && typeof ev.settings === "object") firstLookOn.value = labOn((ev.settings as Record<string, unknown>).labsFirstLook);
    else if (ev.type === "app.settings" || ev.type === "apps.changed") void pull();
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
  if (tap) eventTaps.delete(tap);
  tap = null;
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
  const root = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  const lay = layout.value; // placed again when panes move or resize
  const steps = show.steps;
  const i = Math.min(at, steps.length - 1);
  const step = steps[i]!;
  const last = i >= steps.length - 1;
  const ids = `flk-${paneId.replace(/[^A-Za-z0-9_-]/g, "_")}`;

  useLayoutEffect(() => {
    const pane = paneEl(paneId);
    if (!pane) { setPos(null); return; }
    const place = () => {
      const r = pane.getBoundingClientRect();
      const head = pane.querySelector<HTMLElement>(".phead")?.getBoundingClientRect().height ?? 0;
      setPos(placeCard({ left: r.left, top: r.top, width: r.width, height: r.height }, head, { w: window.innerWidth, h: window.innerHeight }));
    };
    place();
    window.addEventListener("resize", place);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(pane);
    return () => { window.removeEventListener("resize", place); ro?.disconnect(); };
  }, [paneId, lay]);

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
      data-ready={shown ? "1" : "0"} hidden={pos === null}
      style={pos ? { left: `${pos.left}px`, top: `${pos.top}px`, width: `${pos.width}px` } : undefined}>
      <span class="flk-arrow" aria-hidden="true" />
      <div class="flk-top">
        <span id={`${ids}-t`} class="flk-title">{step.title}</span>
        {show.badge && <span class="flk-badge">{show.badge}</span>}
      </div>
      <p id={`${ids}-b`} class="flk-body">{step.body}</p>
      <div class="flk-foot">
        {count && <span class="flk-count" aria-label={`Note ${count}`}>{count}</span>}
        <span class="flk-grow" />
        <button ref={primary} type="button" class="flk-btn" onClick={() => (last ? close() : setAt(i + 1))}>{last ? "Got it" : "Next"}</button>
      </div>
    </div>
  );
}
