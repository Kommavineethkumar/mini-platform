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
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Icon, LinkButton, TRAIL_APP_ICON } from "@mini/kit";
import { mini } from "@mini/sdk";
import { appOutlineId, isAppOutline, type AppOutline, type CardAbout, type Kind, type ScreenWords } from "./model";
import { aboutCountText, aboutCounts, aboutKey, aboutOf, PART_WORD, writeAboutLabel } from "./aboutPart";
import { IN_STEP_APP } from "./sessionInStep";
import { trailLab } from "./trail";
import { sinceText } from "./peekSince";
import { usePeekSince } from "./usePeekSince";
import { keptSketch } from "./sketchSession";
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
  try { const v = localStorage.getItem(KEY(session)); return v === "1" ? true : v === "0" ? false : null; } catch { return null; }
}
/** Whether the person opened the sketch in this session on this device. */
export const peekOpen = (session: string): boolean => peekChosen(session) === true;
function keepPeek(session: string, open: boolean): void {
  try { localStorage.setItem(KEY(session), open ? "1" : "0"); } catch { /* no storage: it lasts this visit */ }
}

/** What the session keeps of the Builder app, when it has a screen; else null. */
export function keptScreen(entries: readonly { id: string; value: unknown }[]): (AppOutline & { screen: ScreenWords }) | null {
  const v = entries.find((e) => e.id === appOutlineId(IN_STEP_APP))?.value;
  return isAppOutline(v) && v.screen?.length ? (v as AppOutline & { screen: ScreenWords }) : null;
}

/** What the line shows: the Builder app's screen (a review session only), else a sketch from a board; null for neither. */
export interface PeekView { from: "builder" | "canvas"; name: string; screen: ScreenWords }
export function peekView(entries: readonly { id: string; value: unknown }[], kind: Kind): PeekView | null {
  const app = kind === "review" ? keptScreen(entries) : null;
  if (app) return { from: "builder", name: app.outline.title, screen: app.screen };
  const sketch = keptSketch(entries);
  return sketch ? { from: "canvas", name: sketch.title, screen: sketch.screen } : null;
}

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

export function ScreenPeek({ session, kind, entries, onPart }: {
  session: string; kind: Kind; entries: readonly { id: string; value: unknown }[];
  /** A card about a part: start a card about this part. Left out when the person cannot write in the session. */
  onPart?: (about: CardAbout) => void;
}) {
  const [lab, setLab] = useState(() => { try { return trailLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setLab(trailLab(s))); } catch { return undefined; } }, []);
  const [chosen, setChosen] = useState(() => peekChosen(session));
  useEffect(() => { setChosen(peekChosen(session)); }, [session]);
  const kept = useMemo(() => (lab ? peekView(entries, kind) : null), [lab, kind, entries]);
  // A sketch from a board is what the session is about: open until the person closes it. The app's screen waits to be opened.
  const open = chosen ?? kept?.from === "canvas";
  const since = usePeekSince(session, kept?.screen ?? null, open);
  const keys = useMemo(() => (kept ? partKeys(kept.screen) : []), [kept]);
  // How many cards are about each part; shown once, on the first part with those words.
  const counts = useMemo(() => (kept ? aboutCounts(entries) : null), [kept, entries]);
  if (!kept) return null;
  const app = kept.name;
  const sketch = kept.from === "canvas";
  const toggle = () => { const next = !open; setChosen(next); keepPeek(session, next); };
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
        {changes && <LinkButton tone="muted" class="screen-peek-seen" label={`Seen: clear ${changes}`} onClick={since.seen}>Seen</LinkButton>}
      </div>
      {open && (
        <figure class="screen-peek-card" aria-label={`Sketch of ${app}`}>
          <figcaption class="screen-peek-app">{app}</figcaption>
          <ol class="screen-peek-parts">
            {kept.screen.map((p, i) => {
              const about = onPart ? aboutOf(p) : null;
              const n = keys[i]?.endsWith(":0") ? counts?.get(aboutKey(p)) ?? 0 : 0;
              const ch = since.parts[i] ?? null;
              const was = ch && !ch.added ? ch.was : null;
              const look = <>
                <span class="sr-only">{`${PART_WORD[p.k]}: `}</span>
                <span class="screen-peek-words">{p.t}</span>
                {was !== null && <><s class="screen-peek-was" aria-hidden="true">{was}</s><span class="sr-only">{`, renamed from ${was}`}</span></>}
                {ch?.added && <span class="screen-peek-new">New</span>}
              </>;
              const note = ch?.added ? ", new" : was !== null ? `, renamed from ${was}` : "";
              return (
                <li key={keys[i]} class={`screen-peek-part ${p.k}`}>
                  {about ? <button type="button" class="screen-peek-press" aria-label={`${writeAboutLabel(about)}${note}`} title={writeAboutLabel(about)} onClick={() => onPart?.(about)}>{look}</button> : look}
                  {n > 0 && <span class="screen-peek-count" title={aboutCountText(n)}><span aria-hidden="true">{n}</span><span class="sr-only">{aboutCountText(n)}</span></span>}
                </li>
              );
            })}
          </ol>
          {since.gone.length > 0 && <>
            <p class="screen-peek-gone-title" aria-hidden="true">Taken off</p>
            <ul class="screen-peek-gone" aria-label="Taken off">
              {since.gone.map((p, i) => (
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
