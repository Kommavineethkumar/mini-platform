// Pins as places, the Places section (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"): every
// pinned tab that keeps a place, with what it remembers ("Spot kept", "Away", "Spot moved"). Pressing a row shows the tab and
// opens the place where the person was (the Browser's `home` or `place` action); the remove button unpins the tab, which
// stays open. Round thirteen: Notes' pinned notes are places too (the same action ids on `item` rows): a press opens the
// note at its heading anchor, and remove unpins the note. Folded until the person opens it, since the favourites grid already shows the same pins. Rides on Gravity's
// switch. Nothing here acts without a press, and nothing of the spot itself (scroll, selection) reaches the shell.
// More places on one page: the other places a pinned tab keeps on its page ("Bulk API, halfway down") are listed under it,
// each opened on its own; removing one forgets it, with Undo for `PLACE_UNDO_MS`. Removing the first place unpins it, with
// Undo when the app kept the place (the Browser keeps it a minute; placeUndo.ts). Notes offers more places in one note the
// same way ("Queue notes, under Durable queues"), listed under the note and forgotten with the same Undo.
import { Icon } from "@mini/kit";
import { buildArc, flatten, keyOf, type ArcModel } from "../../state/sidebarModel";
import { appName, entries, now } from "../../state/sidebar";
import { MORE_PLACE_RESTORE, placeLabel, placesOf, placeStatus, type Place } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { toast } from "../../state/store";
import { announce } from "../../state/announce";
import { EntryIcon, SectionHead, useOpen } from "./rows";
import { sidebarCommand } from "./commands";
import { offerPlaceUndo } from "./placeUndo";

export const PLACES_SECTION = "places";

/** The places in the sidebar: pinned tabs (the favourites), then apps' pinned items that keep a place (Notes' pinned notes), then pinned Agent chats. */
export const placesOfArc = (arc: ArcModel): Place[] =>
  placesOf([...arc.pins, ...arc.sections.filter((s) => s.id.startsWith("item:")).flatMap((s) => flatten(s.nodes)), ...arc.sections.filter((s) => s.id === "chat").flatMap((s) => flatten(s.nodes))]);

/** Show the place's tab, then bring it back to where the person was on the page (when the Browser offers a way). */
export async function openPlace(p: Place): Promise<void> {
  await sidebarCommand(p.entry, "activate");
  if (p.open) await sidebarCommand(p.entry, "action", { action: p.open });
}

/** How long the toast's Undo stays up after another place on a page was forgotten (the Browser keeps it a minute). */
export const PLACE_UNDO_MS = 10_000;

/**
 * Remove a place: unpin its tab (the place ends, the tab stays open in the tab list), or, for another place on the page, forget
 * that place, with Undo, which asks the Browser to bring it back while it still can.
 */
export async function removePlace(p: Place): Promise<void> {
  if (!p.remove) return;
  const done = await sidebarCommand(p.entry, "action", { action: p.remove });
  // The page's first place: unpinning ends it; when the app kept it a while, the toast offers Undo (placeUndo.ts).
  if (!p.more) { if (done !== null) offerPlaceUndo(p.entry, p.remove, done, p.name); return; }
  if (done === null) return;
  const words = `Forgot the place ${p.name}.`;
  announce(words);
  toast(words, {
    action: "Undo", ttl: PLACE_UNDO_MS, icon: "history", undo: true,
    onAction: () => { void sidebarCommand(p.entry, "action", { action: `${MORE_PLACE_RESTORE}${p.more}` }); },
  });
}

function PlaceRow({ p }: { p: Place }) {
  const status = placeStatus(p);
  const e = p.entry;
  return (
    <div class={`sb-item sb-place${p.more ? " sb-place-more" : ""}${e.selected && !p.more ? " sel" : ""}`} data-entry={keyOf(e)} data-place={p.more ?? undefined} data-moved={p.moved ? "" : undefined}>
      <button type="button" class="sb-r" aria-label={placeLabel(p)} title={p.away ? `${p.name}\nNow showing ${e.title}` : p.name} onClick={() => void openPlace(p)}>
        <EntryIcon e={e} />
        <span class="t">{p.name}</span>
        {status && <span class="sb-right"><span class={`sb-meta sb-place-status${p.moved ? " moved" : ""}`}>{status}</span></span>}
      </button>
      {p.removable && (
        <span class="sb-hov">
          <button type="button" class="sb-x" aria-label={p.more ? `Forget the place ${p.name}` : `Remove ${p.name} from places`} title={p.more ? (e.kind === "tab" ? "Forget this place (the page's other places stay)" : "Forget this place (its other places stay)") : e.kind === "tab" ? "Remove place (unpins the tab)" : "Remove place (unpins it)"} onClick={() => void removePlace(p)}>
            <Icon name="x" size={11} stroke={1.7} />
          </button>
        </span>
      )}
    </div>
  );
}

export function PlacesSection() {
  const places = labGravity.value ? placesOfArc(buildArc(entries.value, now.value, appName)) : [];
  const open = useOpen(PLACES_SECTION, false);
  if (!places.length) return null;
  return (
    <>
      <SectionHead id={PLACES_SECTION} title="Places" count={places.length} icon="pin" defaultOpen={false} />
      {open && places.map((p) => <PlaceRow key={p.key} p={p} />)}
    </>
  );
}
