// Within thumb reach (Labs): the dock at the bottom of a narrow session (see thumbReach.ts for what it offers and why).
// It reads the live session itself, only for Raise hand, and only once the session has started.
import { frameHidden, Icon, IconButton, useLiveSession, type LiveSessionLike } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { dockOf, dotsOf, type DockLane, slideFrom, thumbReachLab } from "./thumbReach";
import "./thumbDock.css";

/** Follows Settings › Labs › Within thumb reach. */
export function useThumbReachLab(): boolean {
  const [on, setOn] = useState(() => { try { return thumbReachLab(mini.settings); } catch { return false; } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(thumbReachLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The live session's controls the dock uses. */
type DockLive = LiveSessionLike & { raiseHand(up: boolean): unknown };

export function ThumbDock({ lanes, at, onStep, onAdd, readonly, live, fresh }: {
  lanes: readonly DockLane[];
  /** The index of the lane shown. */
  at: number;
  onStep: (at: number) => void;
  /** Takes the person to the shown lane's add field. */
  onAdd: () => void;
  readonly: boolean;
  live: DockLive | null;
  /** A hidden lane that has cards new to you (Life on the lane tabs), lit among the dots. */
  fresh?: (lane: string) => boolean;
}) {
  const snap = useLiveSession(live);
  // The name under the add button slides in from the side the lane came from, as the lane above it does.
  const last = useRef(at);
  const [from, setFrom] = useState<"next" | "prev" | null>(null);
  useEffect(() => {
    const f = slideFrom(last.current, at);
    last.current = at;
    if (f) setFrom(f);
  }, [at]);
  const dock = dockOf(lanes, at);
  const nav = useRef<HTMLElement | null>(null);
  const stepped = useRef<{ source: HTMLButtonElement; direction: "prev" | "next"; at: number; lane: string } | null>(null);
  useLayoutEffect(() => {
    const move = stepped.current;
    stepped.current = null;
    const node = nav.current;
    // At an edge this very button becomes disabled. Keep the keyboard on the same dock, not on the page.
    if (!move || !node || move.at !== at || lanes[at]?.id !== move.lane || !node.contains(move.source) || !move.source.disabled || !dock) return;
    const doc = node.ownerDocument, active = doc.activeElement;
    if (!doc.hasFocus() || frameHidden(doc) || doc.visibilityState === "hidden" ||
      (active && active !== move.source && active !== doc.body && active !== doc.documentElement)) return;
    const back = move.direction === "next" ? dock.prev : dock.next;
    if (!back) return;
    const button = [...node.children].find((child): child is HTMLButtonElement =>
      child instanceof HTMLButtonElement && !child.disabled && child.getAttribute("aria-label") === back.label);
    button?.focus({ preventScroll: true });
  });
  if (!dock) return null;
  const step = (direction: "prev" | "next", event: MouseEvent) => {
    const to = dock[direction], source = event.currentTarget;
    if (!to) return;
    const lane = lanes[to.at];
    if (!lane) return;
    stepped.current = source instanceof HTMLButtonElement && source.ownerDocument.activeElement === source
      ? { source, direction, at: to.at, lane: lane.id } : null;
    onStep(to.at);
  };
  const dots = dotsOf(lanes, at, fresh);
  const started = snap?.phase === "live";
  const handUp = snap?.me.hand === true;
  return (
    <nav ref={nav} class="thumb-dock" aria-label="Lanes and actions">
      <IconButton icon="left" label={dock.prev?.label ?? "No lane before this one"} disabled={!dock.prev} onClick={(e) => step("prev", e)} />
      <div class="thumb-mid">
        {readonly ? (
          <span class="thumb-title" key={`t-${at}`} data-from={from ?? undefined}>{dock.title}</span>
        ) : (
          <button type="button" class="thumb-add" onClick={onAdd}>
            <Icon name="plus" size={14} />
            <span class="thumb-add-words" key={`a-${at}`} data-from={from ?? undefined}>
              <span class="thumb-add-label">{dock.add}</span>
              <span class="thumb-add-lane">{dock.title}</span>
            </span>
          </button>
        )}
        <span class="thumb-dots" aria-hidden="true">
          {dots.map((d) => <span key={d.id} class={`thumb-dot${d.on ? " on" : ""}${d.fresh ? " fresh" : ""}`} />)}
        </span>
      </div>
      {started && live && (
        <IconButton icon="hand" label="Raise hand" pressed={handUp} onClick={() => { live.raiseHand(!handUp); }} />
      )}
      <IconButton icon="right" label={dock.next?.label ?? "No lane after this one"} disabled={!dock.next} onClick={(e) => step("next", e)} />
    </nav>
  );
}
