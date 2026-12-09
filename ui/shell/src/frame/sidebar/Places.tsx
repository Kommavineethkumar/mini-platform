// Pins as places, the Places section (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"): every
// pinned tab that keeps a place, with what it remembers ("Spot kept", "Away", "Spot moved"). Pressing a row shows the tab and
// opens the place where the person was (the Browser's `home` or `place` action); the remove button unpins the tab, which
// stays open. Round thirteen: Notes' pinned notes are places too (the same action ids on `item` rows): a press opens the
// note at its heading anchor, and remove unpins the note. Folded until the person opens it, since the favourites grid already shows the same pins. Rides on Gravity's
// switch. Nothing here acts without a press, and nothing of the spot itself (scroll, selection) reaches the shell.
import { Icon } from "@mini/kit";
import { buildArc, flatten, keyOf, type ArcModel } from "../../state/sidebarModel";
import { appName, entries, now } from "../../state/sidebar";
import { PLACE_REMOVE_ACTION, placeLabel, placesOf, placeStatus, type Place } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { EntryIcon, SectionHead, useOpen } from "./rows";
import { sidebarCommand } from "./commands";

export const PLACES_SECTION = "places";

/** The places in the sidebar: pinned tabs (the favourites), then apps' pinned items that keep a place (Notes' pinned notes), then pinned Agent chats. */
export const placesOfArc = (arc: ArcModel): Place[] =>
  placesOf([...arc.pins, ...arc.sections.filter((s) => s.id.startsWith("item:")).flatMap((s) => flatten(s.nodes)), ...arc.sections.filter((s) => s.id === "chat").flatMap((s) => flatten(s.nodes))]);

/** Show the place's tab, then bring it back to where the person was on the page (when the Browser offers a way). */
export async function openPlace(p: Place): Promise<void> {
  await sidebarCommand(p.entry, "activate");
  if (p.open) await sidebarCommand(p.entry, "action", { action: p.open });
}

/** Unpin the place's tab: the place ends, the tab stays open in the tab list. */
export const removePlace = (p: Place) => sidebarCommand(p.entry, "action", { action: PLACE_REMOVE_ACTION });

function PlaceRow({ p }: { p: Place }) {
  const status = placeStatus(p);
  const e = p.entry;
  return (
    <div class={`sb-item sb-place${e.selected ? " sel" : ""}`} data-entry={keyOf(e)} data-moved={p.moved ? "" : undefined}>
      <button type="button" class="sb-r" aria-label={placeLabel(p)} title={p.away ? `${p.name}\nNow showing ${e.title}` : p.name} onClick={() => void openPlace(p)}>
        <EntryIcon e={e} />
        <span class="t">{p.name}</span>
        {status && <span class="sb-right"><span class={`sb-meta sb-place-status${p.moved ? " moved" : ""}`}>{status}</span></span>}
      </button>
      {p.removable && (
        <span class="sb-hov">
          <button type="button" class="sb-x" aria-label={`Remove ${p.name} from places`} title={e.kind === "tab" ? "Remove place (unpins the tab)" : "Remove place (unpins it)"} onClick={() => void removePlace(p)}>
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
      {open && places.map((p) => <PlaceRow key={keyOf(p.entry)} p={p} />)}
    </>
  );
}
