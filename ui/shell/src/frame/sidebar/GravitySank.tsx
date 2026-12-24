// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity), what sank: in the Tabs lens's Most used sort, tabs that sank
// into Later since the person last looked are named once, with why ("You had not opened them for 3 days or more") and three
// presses. Bring back floats them up (gravity.ts `liftTabs`, Undo on the toast for 10 s); Show opens Later at them; Leave them
// says the person saw. Nothing moves until a press, and nothing is closed either way. Pure rules: state/gravitySank.ts.
import { Button } from "@mini/kit";
import { announce } from "../../state/announce";
import { liftTabs } from "../../state/gravity";
import { markSankSeen, newlySunk, sankNoticeOf, sankSeen, type SankNotice, type SankRow } from "../../state/gravitySank";
import { labGravity } from "../../state/labSignals";
import { folded, toggleFold } from "../../state/sidebar";
import { daysSince, keyOf, type SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
import { EntryIcon } from "./rows";

/** How long the toast's Undo stays up after the sunk tabs were brought back. */
export const SANK_UNDO_MS = 10_000;
/** The Later tray's open key in the Thread list (Thread.tsx `isOpen("thread:later", false)`). */
const LATER_OPEN = "open:thread:later";

/** The notice for the sunk tabs the person has not been told about, or null. */
export function sankNotice(
  sunk: readonly SbEntry[], lastVisit: (e: SbEntry) => number, now: number, isPrivate: (e: SbEntry) => boolean,
): SankNotice | null {
  if (!labGravity.value) return null;
  return sankNoticeOf(newlySunk(sunk, lastVisit, sankSeen.value, isPrivate), now);
}

/**
 * Bring the newly sunk tabs back (the person's press): they leave Later and float up with the "back" cue. They count as told,
 * so Undo puts them back in Later without naming them again. Returns the keys brought back.
 */
export function bringSankBack(n: SankNotice, now: number = Date.now()): string[] {
  const keys = n.rows.map((r) => keyOf(r.entry));
  markSankSeen(n.rows);
  const undo = liftTabs(keys, now);
  const words = keys.length === 1 ? `Brought “${n.rows[0].entry.title}” back from Later.` : `Brought ${keys.length} tabs back from Later.`;
  announce(words);
  toast(words, {
    action: "Undo", ttl: SANK_UNDO_MS, icon: "history", undo: true,
    onAction: () => {
      const back = undo();
      if (!labGravity.peek()) return;
      announce(back ? (back === 1 ? "Put back in Later." : `Put ${back} tabs back in Later.`) : "Those tabs were opened since, so they stay up.");
    },
  });
  return keys;
}

/**
 * What sank, named once. `all` is every tab the weight sort sank now (told or not), so "Leave them" forgets tabs that came back
 * up. `onBrought` gets the keys brought back; `onShown` the keys to show in Later; `onLeft` runs after "Leave them".
 */
export function GravitySank({ notice, all, now, onBrought, onShown, onLeft }: {
  notice: SankNotice;
  all: readonly SankRow[];
  now: number;
  onBrought: (keys: string[]) => void;
  onShown: (keys: string[]) => void;
  onLeft: () => void;
}) {
  const n = notice.rows.length;
  const more = n - notice.named.length;
  const them = n === 1 ? "it" : "them";
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of the list, not a form; a fieldset brings a form's box and disabled semantics
    <div class="th-sank" role="group" aria-label={n === 1 ? "A tab moved to Later" : `${n} tabs moved to Later`}>
      <p class="th-rs-t">{notice.sentence}</p>
      <ul class="th-rs-list">
        {notice.named.map((r) => {
          const d = daysSince(r.lastVisit, now);
          return (
            <li key={keyOf(r.entry)}>
              <EntryIcon e={r.entry} size={13} />
              <span class="t" data-cut-tip="">{r.entry.title}</span>
              <span class="sb-meta"><span aria-hidden="true">{d} d ago</span><span class="sr-only">{`last opened ${d} ${d === 1 ? "day" : "days"} ago`}</span></span>
            </li>
          );
        })}
        {more > 0 && <li class="th-sank-more"><span class="sb-meta">and {more} more</span></li>}
      </ul>
      <div class="th-rs-acts">
        <Button kind="primary" size="sm" label={n === 1 ? `Bring back ${notice.rows[0].entry.title}` : `Bring back ${n} tabs`} onClick={() => onBrought(bringSankBack(notice))}>Bring back</Button>
        <Button kind="ghost" size="sm" label={`Show ${them} in Later`} onClick={() => {
          markSankSeen(all, true);
          if (!folded.peek().has(LATER_OPEN)) toggleFold(LATER_OPEN);
          onShown(notice.rows.map((r) => keyOf(r.entry)));
        }}>Show</Button>
        <Button kind="ghost" size="sm" label={`Leave ${them} in Later`} onClick={() => { markSankSeen(all, true); onLeft(); }}>Leave {them}</Button>
      </div>
    </div>
  );
}
