// The screen in the session (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "The screen in the session"). People in a
// review session write cards about a Builder app they may not have in front of them. When Builder sent the app's parts in page
// order (the hand-off's `screen`, then each Update's; kept beside the outline under `o:builder`, sessionInStep.ts), the session's
// header offers one quiet line, "The app's screen". Opening it shows a small read-only sketch of the app, like a phone: its
// headings as text, its buttons as small filled pills, its fields as outlined boxes with their label inside, in page order.
//
// - Collapsed by default; one control, a real button with `aria-expanded`. Open or closed is remembered per session on this
//   device (as catchUp.ts remembers when the person was last here), so a sketch someone opened stays open next time.
// - After Builder's Update the sketch is simply the new screen. A part that is not in what the session was first shown (the
//   outline the "What changed" card is measured from) carries a small "New" mark; with no such card, nothing is new.
// - Nothing moves. Only the app's own words are shown: no person, ever.
// - Lab off, not a review session, or no screen kept: nothing at all.
// - A card about a part (aboutPart.ts): when the person can write in the session (`onPart`), each part is a button that starts
//   a card about it; a part that cards are about shows how many, "2". View only, or an ended session: a picture, as before.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Icon, TRAIL_APP_ICON } from "@mini/kit";
import { mini } from "@mini/sdk";
import { appOutlineId, isAppOutline, type AppOutline, type CardAbout, type Kind, type ScreenWords } from "./model";
import { aboutCountText, aboutCounts, aboutKey, aboutOf, PART_WORD, writeAboutLabel } from "./aboutPart";
import { IN_STEP_APP } from "./sessionInStep";
import { trailLab } from "./trail";
import "./ScreenPeek.css";

/** The one line, and the button's name. */
export const PEEK_LABEL = "The app's screen";
/** What each kind of part is, for screen readers (the sketch shows it by its look). */
export { PART_WORD };

const KEY = (session: string) => `creative.screenPeek.${session}`;
/** Whether the person opened the sketch in this session on this device. */
export function peekOpen(session: string): boolean {
  try { return localStorage.getItem(KEY(session)) === "1"; } catch { return false; }
}
function keepPeek(session: string, open: boolean): void {
  try { if (open) localStorage.setItem(KEY(session), "1"); else localStorage.removeItem(KEY(session)); } catch { /* no storage: it lasts this visit */ }
}

/** What the session keeps of the Builder app, when it has a screen; else null. */
export function keptScreen(entries: readonly { id: string; value: unknown }[]): (AppOutline & { screen: ScreenWords }) | null {
  const v = entries.find((e) => e.id === appOutlineId(IN_STEP_APP))?.value;
  return isAppOutline(v) && v.screen?.length ? (v as AppOutline & { screen: ScreenWords }) : null;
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
  const [open, setOpen] = useState(() => peekOpen(session));
  useEffect(() => { setOpen(peekOpen(session)); }, [session]);
  const kept = useMemo(() => (lab && kind === "review" ? keptScreen(entries) : null), [lab, kind, entries]);
  const fresh = useMemo(() => (kept ? newParts(kept, kept.screen) : []), [kept]);
  const keys = useMemo(() => (kept ? partKeys(kept.screen) : []), [kept]);
  // How many cards are about each part; shown once, on the first part with those words.
  const counts = useMemo(() => (kept ? aboutCounts(entries) : null), [kept, entries]);
  if (!kept) return null;
  const app = kept.outline.title;
  const toggle = () => { const next = !open; setOpen(next); keepPeek(session, next); };
  return (
    <div class="screen-peek">
      <Button kind="ghost" size="sm" class="screen-peek-toggle" expanded={open} title={`A sketch of ${app} as Builder last sent it`} onClick={toggle}>
        <Icon name={TRAIL_APP_ICON.builder} size={12} />
        <span>{PEEK_LABEL}</span>
        <Icon name={open ? "up" : "down"} size={12} />
      </Button>
      {open && (
        <figure class="screen-peek-card" aria-label={`Sketch of ${app}`}>
          <figcaption class="screen-peek-app">{app}</figcaption>
          <ol class="screen-peek-parts">
            {kept.screen.map((p, i) => {
              const about = onPart ? aboutOf(p) : null;
              const n = keys[i]?.endsWith(":0") ? counts?.get(aboutKey(p)) ?? 0 : 0;
              const look = <>
                <span class="sr-only">{`${PART_WORD[p.k]}: `}</span>
                <span class="screen-peek-words">{p.t}</span>
                {fresh[i] && <span class="screen-peek-new">New</span>}
              </>;
              return (
                <li key={keys[i]} class={`screen-peek-part ${p.k}`}>
                  {about ? <button type="button" class="screen-peek-press" aria-label={fresh[i] ? `${writeAboutLabel(about)}, new` : writeAboutLabel(about)} title={writeAboutLabel(about)} onClick={() => onPart?.(about)}>{look}</button> : look}
                  {n > 0 && <span class="screen-peek-count" title={aboutCountText(n)}><span aria-hidden="true">{n}</span><span class="sr-only">{aboutCountText(n)}</span></span>}
                </li>
              );
            })}
          </ol>
        </figure>
      )}
    </div>
  );
}
