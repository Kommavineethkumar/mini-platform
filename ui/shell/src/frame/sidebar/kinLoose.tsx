// Kin (labs.kin, ROOMS-SPEC.md 3.8): stacks by where tabs came from, beside Tidy. Under the loose tray, each set of loose
// Browser tabs that came from one another (state/kinLoose.ts `looseThreads`) gets one quiet line: "4 tabs from the Ring
// buffers thread", with "Stack them" and "Not now". The words pull the thread, where the sidebar can show it (looking changes
// nothing). "Stack them" is the person's own press: the tabs go into one new Browser stack (kinStack.ts `stackTabs`, tab ids
// only), with a toast that offers Undo for ten seconds. "Not now" hides that offer for this session, with a toast that offers
// Undo for ten seconds too (`notNowLoose`, `undoNotNowLoose`): Undo takes back that Not now only, and the toast names no tab
// or thread. Nothing goes to the Browser and nothing is stored. The palette offers the same sets too, one row each in the
// tray's order, in any layout (`looseOffersNow`, `looseOfferLabels`, frame/roomsCommands.ts `kinLoosePaletteCommands`), and
// the Rooms hallway draws those same sets as these lines (Rooms.tsx).
// Round one hundred and eighty-nine: a set whose thread starts at a row that has gone (a tab closed a minute ago, a shell that
// ended) is named by the title that row had when the sidebar last showed it (state/roomsStore.ts `kinSeenNames`, round one
// hundred and eighty-six), on the line, its Stack and Not now words and the palette's row, as a pulled thread names it. Only
// on screen: Tidy's prompt still lists the sets by tab id only, and nothing named is sent, stored or put on a toast. While
// someone else may be looking (locked, Presenting, Glance-safe) no noted name is used and the set reads "from one thread".
// With Kin off: nothing.
import { signal } from "@preact/signals";
import { Icon } from "@mini/kit";
import { announce } from "../../state/announce";
import { kinTidyLines, looseThreadWords, looseThreads, type LooseThread } from "../../state/kinLoose";
import { labKin } from "../../state/labs";
import { kinGraph } from "../../state/rooms";
import { kinSeenNames, kinShown, rooms, toggleKin } from "../../state/roomsStore";
import { entries, now, sidebarLayoutEntries } from "../../state/sidebar";
import { keyOf, pilesOf, presentFlat, type SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
import { STACK_UNDO_MS, stackTabs } from "./kinStack";

/** Offers the person said "Not now" to, by the anchor's key, for this session. */
export const looseNotNow = signal<ReadonlySet<string>>(new Set());

/**
 * The sets of loose tabs that came from one another, as offered now (none with Kin off). Tidy's prompt reads them by tab id
 * only, so a gone row's noted name is not looked up here.
 */
export function looseThreadsNow(loose: readonly SbEntry[]): LooseThread[] {
  if (!labKin.peek()) return [];
  return looseThreads(loose, kinGraph(entries.peek(), rooms.peek()));
}

/** The lines Tidy adds to its prompt with Kin on: the sets by tab id, so the Agent keeps each in one pile. */
export const kinTidyHint = (loose: readonly SbEntry[]): string[] => kinTidyLines(looseThreadsNow(loose));

/** The offer's words, on the tray's Stack button and in the palette: "Stack 3 tabs from the Ring buffers thread". */
export const looseOfferLabel = (t: LooseThread) => `Group ${looseThreadWords(t)}`;

/**
 * The palette's "Stack 3 tabs from the … thread" rows (frame/roomsCommands.ts `kinLoosePaletteCommands`): the sets the loose
 * tray lists, in its order, among the loose tabs of the sidebar's list, less those the person said Not now to this session.
 * At most `LOOSE_THREADS_MAX`, so a fourth set is not offered. None with Kin off.
 */
export function looseOffersNow(): LooseThread[] {
  if (!labKin.value) return [];
  const { loose } = pilesOf(presentFlat(sidebarLayoutEntries.value, now.value));
  if (loose.length < 2) return [];
  const hidden = looseNotNow.value;
  return looseThreads(loose, kinGraph(entries.value, rooms.value, undefined, kinSeenNames.value)).filter((t) => !hidden.has(t.id));
}

/**
 * The offers' words, one per set, told apart when two would read the same: first by the tabs the set gathers, named as the
 * tray's own line names them ("Stack 2 tabs from one thread: Ring buffers, Durable queues"; a set's tabs are never private),
 * then, for sets whose tabs read the same too, by a number in the order given ("… (2)").
 */
export function looseOfferLabels(threads: readonly LooseThread[]): string[] {
  const told = (words: readonly string[], fix: (w: string, i: number) => string) =>
    words.map((w, i) => (words.filter((x) => x === w).length > 1 ? fix(w, i) : w));
  const named = told(threads.map(looseOfferLabel), (w, i) => `${w}: ${(threads[i]?.tabs ?? []).map((x) => x.title).join(", ")}`);
  return told(named, (w, i) => `${w} (${named.slice(0, i + 1).filter((x) => x === w).length})`);
}

/**
 * "Not now" on a loose-tabs offer: hidden for this session, with a toast that offers Undo for ten seconds. The toast names
 * no tab or thread (it may go to the tide line or Quiet hour's account); the announcement does, as before.
 */
export function notNowLoose(t: LooseThread): void {
  looseNotNow.value = new Set([...looseNotNow.peek(), t.id]);
  announce(`Not now. ${looseThreadWords(t)} stay ungrouped.`);
  const label = looseOfferLabel(t);
  // Round two hundred and ninety-four: quiet, since the status line has just said it, naming the tabs (said once, not twice).
  toast(`Not now. These ${t.tabs.length} tabs stay ungrouped.`, {
    action: "Undo", ttl: STACK_UNDO_MS, icon: "layers", undo: true, quiet: true,
    onAction: () => { undoNotNowLoose(t.id, label); },
  });
}

/** Undo on Not now's toast: takes back that Not now only, so the offer is back. Nothing with Kin off or once undone. */
export function undoNotNowLoose(id: string, label: string): void {
  if (!labKin.peek()) return;
  const before = looseNotNow.peek();
  if (!before.has(id)) return;
  const after = new Set(before);
  after.delete(id);
  looseNotNow.value = after;
  announce(`Offered again: ${label}.`);
}

/** The thread to pull for an offer: the anchor's (a stack's anchor is a live loose tab). */
const pullKey = (t: LooseThread) => keyOf(t.anchor);

/** The last sets worked out. The tray asks for the same ones three times in one drawing (the bar, the Tidy line and these lines). */
let lastSets: { of: readonly unknown[]; sets: LooseThread[] } | undefined;
function setsOf(loose: readonly SbEntry[]): LooseThread[] {
  const of = [loose, entries.value, rooms.value, kinSeenNames.value];
  if (!lastSets || of.some((x, i) => x !== lastSets?.of[i])) lastSets = { of, sets: looseThreads(loose, kinGraph(entries.value, rooms.value, undefined, kinSeenNames.value)) };
  return lastSets.sets;
}

/**
 * The sets the offer lines show now: none with Kin off, and none the person said Not now to. The quiet Tidy offer
 * (TidyOffer.tsx) stays away while any of these shows, so the tray never carries two offers at once.
 */
export function shownLooseThreads(loose: readonly SbEntry[], given?: readonly LooseThread[]): readonly LooseThread[] {
  if (!labKin.value) return [];
  const hidden = looseNotNow.value;
  return (given ?? setsOf(loose)).filter((t) => !hidden.has(t.id));
}

/**
 * The offer lines. The loose tray passes its loose tabs; the Rooms hallway (Rooms.tsx), which has no tray, passes the sets the
 * palette offers (`threads`, frame/roomsCommands.ts `kinLooseTargets`) and its own bar (`home`), so its lines are the
 * palette's rows, in the tray's order, and a Not now in one hides it in all.
 */
export function KinLooseOffers({ loose, threads: given, canShow = true, home = ".sb-loose button" }: {
  loose: readonly SbEntry[]; threads?: readonly LooseThread[]; canShow?: boolean; home?: string;
}) {
  const threads = shownLooseThreads(loose, given);
  if (!threads.length) return null;
  /** The offer goes once pressed: the keyboard moves to the next offer (after Not now) or to the bar above (`home`). */
  const focusAfter = (from: EventTarget | null, nextOffer: boolean) => {
    const box = (from as HTMLElement | null)?.closest(".kin-loose")?.parentElement ?? null;
    requestAnimationFrame(() => {
      const next = (nextOffer ? box?.querySelector<HTMLElement>(".kin-loose .kin-loose-stack") : null) ?? box?.querySelector<HTMLElement>(home);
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
    notNowLoose(t);
  };
  return (
    <ul class="kin-loose" aria-label="Ungrouped tabs that came from one another">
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
            <button type="button" class="rm-ghost kin-loose-stack" title={`Put these ${t.tabs.length} Browser tabs in one group`}
              aria-label={looseOfferLabel(t)} onClick={(ev) => { void stack(t, ev); }}>
              <Icon name="layers" size={12} />Group them
            </button>
            <button type="button" class="rm-ghost kin-loose-not" title="Not now" aria-label={`Not now, keep ${words} ungrouped`}
              onClick={(ev) => { notNow(t, ev); }}>
              <Icon name="x" size={12} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
