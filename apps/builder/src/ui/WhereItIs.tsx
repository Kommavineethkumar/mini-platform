// Where this app is (Trail, Labs; core/whereItIs.ts, docs/design/trail.md "Where this app is"). The app's own chip at the end of
// the Trail path ("… › Builder · Tally") becomes a button once Builder knows a place the app has gone to. Pressing it opens one
// small panel under the chip, the kit's Popover as a dialog (Escape and a press outside close it; the focus moves in and goes
// back to the chip), with one row per place, in order: the board, the review session, the talk about the differences from the
// sketch (talkHome.ts; it arrives once Creative answers, never while the panel waits, and says "Creative review not confirmed" when
// a later ask gets no answer), the sketch it was made from. Each row is
// the place's app mark and name, its state in a short phrase, and exactly one action: Update where this device sent that place an
// older version (that place only), else Open through Builder's re-checked way back. Nothing is added to the strip itself.
//
// Notes from one place: a row's notes count is a quiet link ("3 notes from Launch board") that closes the panel and opens the
// strip's list showing only that place's notes. Update's result is said in its own row, in a polite live region, while the
// strip says it too; the row's state then reads "Sent this version".
//
// Live across apps (docs/design/trail.md "Live across apps"): while the panel is open and on screen, it asks Creative how many
// people are in the talk now (the kit's `useTrailLive`: as it opens, every 30 s, on focus; never while closed or hidden). With 1 or
// more, the talk's row says "Live in Creative · 3 here" with a small dot in Creative's tint under its state; with no one there or
// no answer it says nothing more. The line is words, not only colour, and not a live region, so it is read when reached.
// Live in the review too: the review session's row says the same for the review the app's sketch had, asked by the sketch's key and
// the session the row names (`reviewLiveAt`), so a newer session from Get feedback never shows the sketch review's count.
//
// Motion: the panel fades and scales in as every kit popover does; its rows arrive a beat apart, like the Trail chips. With
// reduced motion (Settings, else the system), or in a hidden frame, nothing moves. Kit tokens only (WhereItIs.css).
import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { frameHidden, Icon, linkButtonClass, motionLevel, Popover, TRAIL_APP_ICON, TrailLive, useTrailLive, type TrailHereOpen } from "@mini/kit";
import type { WorkBoardUpdate } from "@mini/sdk";
import {
  actionWords, inStepPlace, liveOn, notesFromLabel, reviewLiveAt, rowUpdated, stateParts, UPDATING_WORDS, updatingLabel, WHERE_TITLE, whereLabel, type WhereKind,
  type WherePlace,
} from "../core/whereItIs";
import type { TalkLiveAsk } from "./talkHome";
import type { ReviewLiveAsk } from "./reviewHome";
import type { Back } from "../core/handoff";
import type { InStepTo } from "../core/inStep";
import "./WhereItIs.css";

/** The panel's width: a few short rows. */
export const WHERE_WIDTH = 300;

export interface WhereItIsProps {
  /** The app's name, as its chip shows it. */
  name: string;
  places: readonly WherePlace[];
  /** Where the panel sits: under the chip. */
  x: number;
  y: number;
  /** An Update is on its way: the button says so and is not pressed twice. */
  busy?: boolean;
  /** Update that one place only; what it answers (that place's result) is said in the row. */
  onUpdate: (to: InStepTo) => Promise<WorkBoardUpdate | undefined> | undefined;
  /** Read the notes from one place: the panel closes and the strip's list opens showing that place's notes only. */
  onNotes?: (kind: WhereKind, name: string) => void;
  /** Open the place there, through its re-checked way back. */
  onOpen: (back: Back) => void;
  onClose: () => void;
  /** Live across apps: the talk's key and how to ask Creative how many are in it now (ui/talkHome.ts); left out with no talk. */
  live?: TalkLiveAsk;
  /** Live in the review too: the sketch's key and how to ask how many are in its review now (ui/reviewHome.ts); left out with none. */
  reviewLive?: ReviewLiveAsk;
  /** The frame's on-screen state (`mini.onActive`), so the live count is asked only while it can be seen. */
  onActive?: (cb: (active: boolean) => void) => () => void;
}

/** The panel itself. */
export function WhereItIs(p: WhereItIsProps) {
  // Nobody sees a hidden frame move; with reduced motion the rows simply appear.
  const still = motionLevel() !== "full" || frameHidden();
  const label = whereLabel(p.name);
  // The focus moves in: the kit's dialog gives it to the first row's action; a panel with no action at all takes it itself.
  // The first row's action takes it even where a notes count comes before it.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el) (el.querySelector<HTMLElement>(".bd-where-act") ?? el).focus({ preventScroll: true }); }, []);
  // The row whose Update is on its way, and what the last one said, in that row.
  const [updating, setUpdating] = useState<WhereKind | null>(null);
  const [said, setSaid] = useState<{ kind: WhereKind; text: string; ok: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // Live across apps: asked only while this panel is open (it is mounted only then) and on screen.
  const now = useTrailLive(p.live?.key, p.live?.ask, p.onActive ? { onActive: p.onActive } : {});
  // Live in the review too: the review row's session with the sketch's key; a new session there is a new thing to ask about.
  const reviewAt = reviewLiveAt(p.places, p.reviewLive?.sketch);
  const askReview = p.reviewLive?.ask;
  const inReview = useTrailLive(reviewAt ? `${reviewAt.sketch} ${reviewAt.session}` : null,
    reviewAt && askReview ? () => askReview(reviewAt.sketch, reviewAt.session) : null, p.onActive ? { onActive: p.onActive } : {});
  const update = (kind: WhereKind, to: InStepTo) => {
    setSaid(null);
    setUpdating(kind);
    void Promise.resolve(p.onUpdate(to)).then((r) => r, () => undefined).then((r) => {
      if (!alive.current) return;
      setUpdating(null);
      if (r) setSaid({ kind, ...rowUpdated(kind, r) });
      // A place with no way back has no action once it is up to date: the focus stays in the panel.
      requestAnimationFrame(() => { const el = box.current; if (el?.isConnected && !el.contains(document.activeElement)) el.focus({ preventScroll: true }); });
    });
  };
  return (
    <Popover x={p.x} y={p.y} width={WHERE_WIDTH} label={label} role="dialog" onClose={p.onClose}>
      <div ref={box} class="bd-where" tabIndex={-1} data-still={still ? "" : undefined}>
        <p class="bd-where-head" aria-hidden="true">{WHERE_TITLE}</p>
        <ul class="bd-where-list" aria-label={label}>
          {p.places.map((place, i) => {
            const act = actionWords(place);
            const to = inStepPlace(place.kind);
            const isUpdate = place.action === "update";
            const busy = isUpdate && (!!p.busy || updating !== null);
            const mine = isUpdate && updating === place.kind;
            const press = () => {
              if (isUpdate) { if (to && !busy) update(place.kind, to); return; }
              if (place.back) { p.onOpen(place.back); p.onClose(); }
            };
            const { lead, count } = stateParts(place);
            const onNotes = p.onNotes;
            const rowSaid = said?.kind === place.kind ? said : null;
            const here = liveOn(place, now.here, inReview.here);
            return (
              <li key={place.kind} class="bd-where-row" data-place={place.kind} style={{ "--where-i": String(i) }}>
                <span class="bd-where-mark" aria-hidden="true"><Icon name={TRAIL_APP_ICON[place.app]} size={14} /></span>
                <span class="bd-where-words">
                  <span class="bd-where-name ell" title={place.name}>{place.name}</span>
                  <span class="bd-where-state">
                    {count && onNotes ? <>
                      {lead && <>{lead} · </>}
                      {/* The count is a quiet link, not a second action: it opens the notes from here. */}
                      <button type="button" class={linkButtonClass("muted", "inline", "hover", "bd-where-notes")} aria-label={notesFromLabel(place.notes, place.name)}
                        onClick={() => { onNotes(place.kind, place.name); p.onClose(); }}>{count}</button>
                    </> : place.state}
                  </span>
                  {here !== null && <TrailLive here={here} class="bd-where-live" />}
                  {/* What this row's Update did, said here as well as in the strip. */}
                  <span class="bd-where-said" role="status" data-ok={rowSaid ? String(rowSaid.ok) : undefined}>{rowSaid?.text}</span>
                </span>
                {/* One button whatever it does, so the focus stays on it when Update turns into Open. */}
                {act && <button type="button" class={linkButtonClass("accent", "inline", "hover", `bd-where-act${isUpdate ? " bd-where-update" : ""}`)} aria-label={mine ? updatingLabel(act.label) : act.label}
                  aria-disabled={busy ? "true" : undefined} data-busy={mine ? "" : undefined} onClick={press}>{mine ? UPDATING_WORDS : act.text}</button>}
              </li>
            );
          })}
        </ul>
      </div>
    </Popover>
  );
}

export interface UseWhereItIs {
  /** The lab is on and this is the app's working screen. */
  on: boolean;
  name: string;
  places: readonly WherePlace[];
  busy?: boolean;
  onUpdate: (to: InStepTo) => Promise<WorkBoardUpdate | undefined> | undefined;
  onOpen: (back: Back) => void;
  onNotes?: (kind: WhereKind, name: string) => void;
  /** The panel opened: what it shows may be asked again (the talk, talkHome.ts). */
  onShow?: () => void;
  /** Live across apps: who is in the talk now, asked while the panel is open (talkHome.ts). */
  live?: TalkLiveAsk;
  /** Live in the review too: who is in the sketch's review now, asked while the panel is open (reviewHome.ts). */
  reviewLive?: ReviewLiveAsk;
  onActive?: (cb: (active: boolean) => void) => () => void;
}

/**
 * The chip's button (the kit Trail's `here.open`) and the panel it opens. No chip button while the lab is off or Builder knows
 * no place: the last chip then stays plain words.
 */
export function useWhereItIs(o: UseWhereItIs): { chip: TrailHereOpen | undefined; sheet: JSX.Element | null } {
  const [at, setAt] = useState<{ x: number; y: number; chip: HTMLButtonElement } | null>(null);
  const has = o.on && o.places.length > 0;
  useEffect(() => { if (!has) setAt(null); }, [has]);
  const close = () => {
    const chip = at?.chip;
    setAt(null);
    // The kit's popover hands the focus back to what opened it; if that did not happen (the focus went nowhere), the chip takes it.
    requestAnimationFrame(() => { if (chip?.isConnected && (!document.activeElement || document.activeElement === document.body)) chip.focus({ preventScroll: true }); });
  };
  const chip: TrailHereOpen | undefined = has ? {
    label: whereLabel(o.name),
    expanded: !!at,
    onPress: (el) => {
      if (at) { close(); return; }
      const r = el.getBoundingClientRect();
      setAt({ x: r.left, y: r.bottom + 4, chip: el });
      o.onShow?.();
    },
  } : undefined;
  const sheet = has && at
    ? <WhereItIs name={o.name} places={o.places} x={at.x} y={at.y} busy={!!o.busy} onUpdate={o.onUpdate} onOpen={o.onOpen}
      {...(o.onNotes ? { onNotes: o.onNotes } : {})} {...(o.live ? { live: o.live } : {})} {...(o.reviewLive ? { reviewLive: o.reviewLive } : {})} {...(o.onActive ? { onActive: o.onActive } : {})} onClose={close} />
    : null;
  return { chip, sheet };
}
