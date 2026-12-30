// The screen in the session (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "The screen in the session"). People in a
// review session write cards about a Builder app they may not have in front of them. When Builder sent the app's parts in page
// order (the hand-off's `screen`, then each Update's; kept beside the outline under `o:builder`, sessionInStep.ts), the session's
// header offers one quiet line, "The app's screen". Opening it shows a small read-only sketch of the app, like a phone: its
// headings as text, its buttons as small filled pills, its fields as outlined boxes with their label inside, in page order.
//
// - Collapsed by default; one control, a real button with `aria-expanded`. Open or closed is remembered per session on this
//   device (as catchUp.ts remembers when the person was last here), so a sketch someone opened stays open next time.
// - After Builder's Update the sketch is simply the new screen. What changed is marked for each person since they last looked
//   (below); `newParts` (measured from the outline the "What changed" card is) is kept for that card's own reading.
// - Nothing moves. Only the app's own words are shown: no person, ever.
// - Lab off, not a review session, or no screen kept: nothing at all.
// - A card about a part (aboutPart.ts): when the person can write in the session (`onPart`), each part is a button that starts
//   a card about it; a part that cards are about shows how many, "2". View only, or an ended session: a picture, as before.
// - Since you last looked (peekSince.ts, usePeekSince.ts): "New" marks what was added since this person last saw the sketch
//   (no longer only since the first outline), a renamed part shows its old words struck beside the new, parts taken off are
//   listed at the end, and the closed line says how many changes. "Seen" clears them.
// - Review a sketch before it's built (sketchSession.ts): a session started from a screen drawn on a board keeps that sketch, and
//   the same line says "Sketched on the board" (Canvas's icon), open the first time until the person closes it. Parts, cards
//   about a part and since you last looked work the same. A session with both shows the app's screen.
// - The review follows the sketch into the app (reviewFollows.ts): once the sketch is made into an app, its session keeps the app
//   too (in any kind, since the sketch was), and the line becomes "The app's screen", open as the sketch was. Inside the open
//   card one small control, "The app" / "The sketch", shows the sketch as drawn on the board again (view state, never kept).
// - What the app changed from the sketch (peekCompare.ts): with both, one line under that control says how the two differ, and
//   each part that differs carries a quiet mark in words. A mark of since you last looked comes first on a part that has both.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, LinkButton, Segmented, TRAIL_APP_ICON } from "@mini/kit";
import { mini } from "@mini/sdk";
import { appOutlineId, isAppOutline, type AppOutline, type CardAbout, type Kind, type ScreenWords } from "./model";
import { aboutCountText, aboutCounts, aboutKey, aboutOf, PART_WORD, writeAboutLabel } from "./aboutPart";
import { IN_STEP_APP } from "./sessionInStep";
import { trailLab } from "./trail";
import { onDevice } from "./kept";
import { sinceText } from "./peekSince";
import { usePeekSince } from "./usePeekSince";
import { keptSketch } from "./sketchSession";
import { COMPARE_EMPTY, markNote, markState, markText, peekCompare } from "./peekCompare";
import "./ScreenPeek.css";

/** The one line, and the button's name. */
export const PEEK_LABEL = "The app's screen";
/** The same line for a screen a person drew on a board (Review a sketch before it's built). */
export const SKETCH_PEEK_LABEL = "Sketched on the board";
/** What each kind of part is, for screen readers (the sketch shows it by its look). */
export { PART_WORD };

const KEY = (session: string) => `creative.screenPeek.${session}`;
/** Whether the person opened (true) or closed (false) the sketch in this session on this device; null when they did neither. */
export function peekChosen(session: string): boolean | null {
  const v = onDevice.getItem(KEY(session));
  return v === "1" ? true : v === "0" ? false : null;
}
/** Whether the person opened the sketch in this session on this device. */
export const peekOpen = (session: string): boolean => peekChosen(session) === true;
function keepPeek(session: string, open: boolean): void {
  onDevice.setItem(KEY(session), open ? "1" : "0");
}

/** What the session keeps of the Builder app, when it has a screen; else null. */
export function keptScreen(entries: readonly { id: string; value: unknown }[]): (AppOutline & { screen: ScreenWords }) | null {
  const v = entries.find((e) => e.id === appOutlineId(IN_STEP_APP))?.value;
  return isAppOutline(v) && v.screen?.length ? (v as AppOutline & { screen: ScreenWords }) : null;
}

/**
 * What the line shows: the Builder app's screen (a review session, or a session about a sketch the app was made from), else a
 * sketch from a board; null for neither. With both, `sketch` is the sketch, one press away inside the open card.
 */
export interface PeekView { from: "builder" | "canvas"; name: string; screen: ScreenWords; sketch?: { name: string; screen: ScreenWords } }
export function peekView(entries: readonly { id: string; value: unknown }[], kind: Kind): PeekView | null {
  const sketch = keptSketch(entries);
  const app = kind === "review" || sketch ? keptScreen(entries) : null;
  if (app) return { from: "builder", name: app.outline.title, screen: app.screen, ...(sketch ? { sketch: { name: sketch.title, screen: sketch.screen } } : {}) };
  return sketch ? { from: "canvas", name: sketch.title, screen: sketch.screen } : null;
}
/** The control inside the open card of a session with both: which one it shows. */
export const PEEK_SIDES = { app: "The app", sketch: "The sketch" } as const;
export type PeekSide = keyof typeof PEEK_SIDES;

/**
 * Which parts are new since the session was first shown the app: only when a "What changed" card was written (`base`), by
 * words; a part cut to fit (ending "…") matches an item that starts with its words.
 */
export function newParts(kept: Pick<AppOutline, "base">, screen: ScreenWords): boolean[] {
  const was = kept.base ? [kept.base.title, ...kept.base.groups.flatMap((g) => g.items)] : null;
  if (!was) return screen.map(() => false);
  return screen.map((p) => {
    const cut = p.t.endsWith("…") ? p.t.slice(0, -1) : null;
    return !was.some((w) => w === p.t || (cut !== null && w.startsWith(cut)));
  });
}

/** A key for each part: its kind and words, and how many times they came before, since an app may repeat a label. */
export function partKeys(screen: ScreenWords): string[] {
  const seen = new Map<string, number>();
  return screen.map((p) => { const k = `${p.k}:${p.t}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}:${n}`; });
}

const labEnabled = (): boolean => { try { return trailLab(mini.settings); } catch { return false; } };

export function ScreenPeek({ session, kind, entries, onPart }: {
  session: string; kind: Kind; entries: readonly { id: string; value: unknown }[];
  /** A card about a part: start a card about this part. Left out when the person cannot write in the session. */
  onPart?: (about: CardAbout) => void;
}) {
  const [lab, setLab] = useState(() => ({ on: labEnabled() }));
  const labNow = useRef(lab);
  useLayoutEffect(() => {
    const apply = (on: boolean) => {
      if (labNow.current.on === on) return;
      const visit = { on };
      labNow.current = visit; // An observed Off→On pair still starts a new visit, even before a render.
      setLab(visit);
    };
    try {
      const off = mini.on("settings", (s) => apply(trailLab(s)));
      apply(labEnabled());
      return off;
    } catch { return undefined; }
  }, []);
  const isCurrentLab = useCallback(() => lab.on && labNow.current === lab && labEnabled(), [lab]);
  const [chosen, setChosen] = useState(() => peekChosen(session));
  useEffect(() => { setChosen(peekChosen(session)); }, [session]);
  const kept = useMemo(() => (lab.on ? peekView(entries, kind) : null), [lab, kind, entries]);
  // A sketch from a board is what the session is about: open until the person closes it, also once the app made from it is here.
  // The app's screen alone waits to be opened.
  const open = chosen ?? (kept?.from === "canvas" || !!kept?.sketch);
  // With both, the app's screen first; the sketch is one press away. Only for this visit.
  const [side, setSide] = useState<PeekSide>("app");
  useEffect(() => { setSide("app"); }, [session]);
  const both = !!kept?.sketch;
  const showSketch = both && side === "sketch";
  const shown = showSketch && kept?.sketch ? kept.sketch : kept;
  // Since you last looked follows the app's screen; looking at the sketch is not looking at the app.
  const since = usePeekSince(session, kept?.screen ?? null, open && !showSketch, isCurrentLab);
  const keys = useMemo(() => (shown ? partKeys(shown.screen) : []), [shown]);
  // How many cards are about each part; shown once, on the first part with those words.
  const counts = useMemo(() => (kept ? aboutCounts(entries) : null), [kept, entries]);
  // What the app changed from the sketch: only with both.
  const compare = useMemo(() => (kept?.sketch ? peekCompare(kept.sketch.screen, kept.screen) : null), [kept]);
  const compareSourceId = useId();
  const groupedFeedbackId = useId();
  const seenFocus = useRef<{ source: HTMLButtonElement; opener: HTMLButtonElement; session: string } | null>(null);
  useLayoutEffect(() => {
    const focus = seenFocus.current;
    seenFocus.current = null;
    // Clearing the cue retires its focused button. Return only to this same review's disclosure.
    if (!focus || focus.session !== session || focus.source.isConnected || !focus.opener.isConnected) return;
    const doc = focus.opener.ownerDocument;
    if (doc.hasFocus() && (doc.activeElement === doc.body || doc.activeElement === focus.source)) {
      focus.opener.focus({ preventScroll: true });
    }
  });
  if (!kept || !shown) return null;
  const app = kept.name;
  const sketch = kept.from === "canvas";
  const marks = showSketch ? { parts: [], gone: [] } : since;
  const shownName = shown.name;
  // Cards identify parts by kind and label, not by a particular instance of a repeated part.
  const repeated = new Set(shown.screen.flatMap((part, i) => keys[i]?.endsWith(":0") === false ? [aboutKey(part)] : []));
  const describedBy = [both && compare ? compareSourceId : "", repeated.size ? groupedFeedbackId : ""].filter(Boolean).join(" ") || undefined;
  const figureName = both ? `${showSketch ? "Saved board sketch" : "Last shared app screen"}: ${shownName}` : `Sketch of ${shownName}`;
  const toggle = () => { const next = !open; setChosen(next); keepPeek(session, next); };
  const clearSeen = (event: MouseEvent) => {
    const source = event.currentTarget;
    if (source instanceof HTMLButtonElement && source.ownerDocument.hasFocus() && source.ownerDocument.activeElement === source) {
      const opener = source.parentElement?.querySelector<HTMLButtonElement>("button.screen-peek-toggle");
      if (opener) seenFocus.current = { source, opener, session };
    }
    since.seen();
  };
  const changes = sinceText(since.count);
  return (
    <div class="screen-peek">
      <div class="screen-peek-head">
        <Button kind="ghost" size="sm" class="screen-peek-toggle" expanded={open} title={sketch ? `A sketch of ${app} as drawn on the board` : `A sketch of ${app} as Builder last sent it`} onClick={toggle}>
          <Icon name={TRAIL_APP_ICON[kept.from]} size={12} />
          <span>{sketch ? SKETCH_PEEK_LABEL : PEEK_LABEL}</span>
          {!open && changes && <><span class="sr-only">, </span><span class="screen-peek-since">{changes}</span></>}
          <Icon name={open ? "up" : "down"} size={12} />
        </Button>
        {changes && (!open || !showSketch) && <LinkButton tone="muted" class="screen-peek-seen" label={`Seen: clear ${changes}`} onClick={clearSeen}>Seen</LinkButton>}
      </div>
      {open && (
        // With no part to press in it, the sketch itself takes focus so the keyboard can scroll it.
        <figure class="screen-peek-card" tabIndex={onPart ? undefined : 0} aria-label={figureName} aria-describedby={describedBy}>
          {both && (
            <div class="screen-peek-side">
              <Segmented<PeekSide> label="Show" items={(Object.keys(PEEK_SIDES) as PeekSide[]).map((v) => ({ value: v, label: PEEK_SIDES[v] }))} value={side} onChange={setSide} />
            </div>
          )}
          {both && compare && <p class="screen-peek-compare">
            <span class="screen-peek-compare-source" id={compareSourceId}>Compares the last screen Builder shared with the board sketch saved in this session.</span>{" "}
            <span class="screen-peek-compare-summary">{compare.summary}</span>
          </p>}
          {both && !compare && <p class="screen-peek-compare screen-peek-compare-empty">{COMPARE_EMPTY}</p>}
          <figcaption class="screen-peek-app" title={showSketch ? "As drawn on the board" : undefined}>{shownName}</figcaption>
          {repeated.size > 0 && <p id={groupedFeedbackId} class="screen-peek-compare">Feedback is grouped when parts have the same type and label.</p>}
          <ol class="screen-peek-parts">
            {shown.screen.map((p, i) => {
              const about = onPart ? aboutOf(p) : null;
              const n = keys[i]?.endsWith(":0") ? counts?.get(aboutKey(p)) ?? 0 : 0;
              const ch = marks.parts[i] ?? null;
              const was = ch && !ch.added ? ch.was : null;
              const vs = ch ? null : (showSketch ? compare?.sketch[i] : compare?.app[i]) ?? null;
              const look = <>
                <span class="sr-only">{`${PART_WORD[p.k]}: `}</span>
                <span class="screen-peek-words" title={p.t}>{p.t}</span>
                {was !== null && <><s class="screen-peek-was" aria-hidden="true">{was}</s><span class="sr-only">{`, renamed from ${was}`}</span></>}
                {ch?.added && <span class="screen-peek-new">New</span>}
                {vs && <><span class="screen-peek-vs" data-state={markState(vs)} title={markText(vs)} aria-hidden="true">{markText(vs)}</span><span class="sr-only">{markNote(vs)}</span></>}
              </>;
              const note = ch?.added ? ", new" : was !== null ? `, renamed from ${was}` : vs ? markNote(vs) : "";
              return (
                <li key={keys[i]} class={`screen-peek-part ${p.k}`}>
                  {about ? <button type="button" class="screen-peek-press" aria-label={`${writeAboutLabel(about)}${note}`} aria-describedby={repeated.has(aboutKey(about)) ? groupedFeedbackId : undefined} title={writeAboutLabel(about)} onClick={() => onPart?.(about)}>{look}</button> : look}
                  {n > 0 && <span class="screen-peek-count" title={aboutCountText(n)}><span aria-hidden="true">{n}</span><span class="sr-only">{aboutCountText(n)}</span></span>}
                </li>
              );
            })}
          </ol>
          {marks.gone.length > 0 && <>
            <p class="screen-peek-gone-title" aria-hidden="true">Taken off</p>
            <ul class="screen-peek-gone" aria-label="Taken off">
              {marks.gone.map((p, i) => (
                <li key={`${p.k}:${p.t}:${i}`} class="screen-peek-gone-part">
                  <span class="sr-only">{`${PART_WORD[p.k]}: `}</span><s>{p.t}</s><span class="sr-only">, taken off</span>
                </li>
              ))}
            </ul>
          </>}
        </figure>
      )}
    </div>
  );
}
