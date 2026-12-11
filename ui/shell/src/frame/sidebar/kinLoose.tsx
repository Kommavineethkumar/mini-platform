// Kin (labs.kin, ROOMS-SPEC.md 3.8): stacks by where tabs came from, beside Tidy. Under the loose tray, each set of loose
// Browser tabs that came from one another (state/kinLoose.ts `looseThreads`) gets one quiet line: "4 tabs from the Ring
// buffers thread", with "Stack them" and "Not now". The words pull the thread, where the sidebar can show it (looking changes
// nothing). "Stack them" is the person's own press: the tabs go into one new Browser stack (kinStack.ts `stackTabs`, tab ids
// only), with a toast that offers Undo for ten seconds. "Not now" hides that offer for this session. The palette offers the
// first set too, in any layout (`looseOfferNow`, frame/roomsCommands.ts `rooms.kinLoose`). With Kin off: nothing.
import { signal } from "@preact/signals";
import { Icon } from "@mini/kit";
import { announce } from "../../state/announce";
import { kinTidyLines, looseThreadWords, looseThreads, type LooseThread } from "../../state/kinLoose";
import { labKin } from "../../state/labs";
import { kinGraph } from "../../state/rooms";
import { kinShown, rooms, toggleKin } from "../../state/roomsStore";
import { entries, now } from "../../state/sidebar";
import { keyOf, pilesOf, present, type SbEntry } from "../../state/sidebarModel";
import { stackTabs } from "./kinStack";

/** Offers the person said "Not now" to, by the anchor's key, for this session. */
export const looseNotNow = signal<ReadonlySet<string>>(new Set());

/** The sets of loose tabs that came from one another, as offered now (none with Kin off). */
export function looseThreadsNow(loose: readonly SbEntry[]): LooseThread[] {
  if (!labKin.peek()) return [];
  return looseThreads(loose, kinGraph(entries.peek(), rooms.peek()));
}

/** The lines Tidy adds to its prompt with Kin on: the sets by tab id, so the Agent keeps each in one pile. */
export const kinTidyHint = (loose: readonly SbEntry[]): string[] => kinTidyLines(looseThreadsNow(loose));

/** The offer's words, on the tray's Stack button and in the palette: "Stack 3 tabs from the Ring buffers thread". */
export const looseOfferLabel = (t: LooseThread) => `Stack ${looseThreadWords(t)}`;

/**
 * The palette's "Stack 3 tabs from the … thread" (frame/roomsCommands.ts `rooms.kinLoose`): the set the loose tray lists
 * first, among the loose tabs of the sidebar's list, unless the person said Not now to it this session. Null with Kin off.
 */
export function looseOfferNow(): LooseThread | null {
  if (!labKin.value) return null;
  const { loose } = pilesOf(present(entries.value, now.value));
  if (loose.length < 2) return null;
  const hidden = looseNotNow.value;
  return looseThreads(loose, kinGraph(entries.value, rooms.value)).find((t) => !hidden.has(t.id)) ?? null;
}

/** The thread to pull for an offer: the anchor's (a stack's anchor is a live loose tab). */
const pullKey = (t: LooseThread) => keyOf(t.anchor);

export function KinLooseOffers({ loose, canShow = true }: { loose: readonly SbEntry[]; canShow?: boolean }) {
  if (!labKin.value) return null;
  const hidden = looseNotNow.value;
  const threads = looseThreads(loose, kinGraph(entries.value, rooms.value)).filter((t) => !hidden.has(t.id));
  if (!threads.length) return null;
  /** The offer goes once pressed: the keyboard moves to the next offer (after Not now) or to the loose tray's bar. */
  const focusAfter = (from: EventTarget | null, nextOffer: boolean) => {
    const box = (from as HTMLElement | null)?.closest(".kin-loose")?.parentElement ?? null;
    requestAnimationFrame(() => {
      const next = (nextOffer ? box?.querySelector<HTMLElement>(".kin-loose .kin-loose-stack") : null) ?? box?.querySelector<HTMLElement>(".sb-loose button");
      next?.focus();
    });
  };
  const stack = async (t: LooseThread, ev: Event) => {
    const from = ev.currentTarget;
    const ok = await stackTabs({ anchor: t.anchor, tabs: t.tabs, left: t.left });
    if (ok) focusAfter(from, false);
  };
  const notNow = (t: LooseThread, ev: Event) => {
    focusAfter(ev.currentTarget, true);
    looseNotNow.value = new Set([...looseNotNow.peek(), t.id]);
    announce(`Not now. ${looseThreadWords(t)} stay loose.`);
  };
  return (
    <ul class="kin-loose" aria-label="Loose tabs that came from one another">
      {threads.map((t) => {
        const words = looseThreadWords(t);
        const shown = kinShown.value === pullKey(t);
        return (
          <li key={t.id}>
            <Icon name="branch" size={12} />
            {canShow ? (
              <button type="button" class="t" aria-pressed={shown} title={shown ? "Show all tabs" : "Show this thread"}
                aria-label={`${words}: ${t.tabs.map((x) => x.title).join(", ")}. ${shown ? "Show all tabs" : "Show the thread"}`}
                onClick={() => { toggleKin(pullKey(t)); }}>{words}</button>
            ) : (
              <span class="t" title={t.tabs.map((x) => x.title).join(", ")}>{words}</span>
            )}
            <button type="button" class="rm-ghost kin-loose-stack" title={`Put these ${t.tabs.length} Browser tabs in one stack`}
              aria-label={looseOfferLabel(t)} onClick={(ev) => { void stack(t, ev); }}>
              <Icon name="layers" size={12} />Stack them
            </button>
            <button type="button" class="rm-ghost kin-loose-not" title="Not now" aria-label={`Not now, keep ${words} loose`}
              onClick={(ev) => { notNow(t, ev); }}>
              <Icon name="x" size={11} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
