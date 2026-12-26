// The team shelf in the command bar: "Team shelf" opens it, "Keep … for the team" and "Take … off the team shelf" act on what the
// pane in front shows, and each thing on the shelf is a row of its own, found by its name. commands.ts lists these with the other
// rows of the moment and hands names starting `shelf.` to `runShelfCommand`. Run by name when they do not apply, they do nothing.
import type { SharedView } from "../state/sharedItems";
import { focused, paletteOpen } from "../state/store";
import { keepForTeam, keptEntry, openShelf, shelfRows, takeOffShelf } from "../state/teamShelf";
import { hasShelf, nobodyIn } from "../state/teamSize";
import { discussable } from "./discussionCommands";
import { focusFrontView } from "./focusReturn";

export const SHELF_PREFIX = "shelf.";
export const SHELF_KEEP = "shelf.keep", SHELF_TAKE_OFF = "shelf.takeOff", SHELF_OPEN = "shelf.open:";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

/** What a view shows, when its team can keep it and this person may change the shelf. Somebody alone keeps nothing for a team, but can take off what is there. */
export function keepable(itemId: string | undefined): SharedView | null {
  const v = discussable(itemId);
  return v?.scope.capabilities.canWrite && (!nobodyIn(v.scope) || keptEntry(v)) ? v : null;
}
const front = () => keepable(focused.value?.id);

/** Always a command, so a person can give it a key of their own in Settings. */
export const SHELF_COMMANDS: Record<string, () => void> = { openTeamShelf: () => { paletteOpen.value = false; openShelf(); } };
export const SHELF_PALETTE_COMMANDS: Row[] = [{
  name: "openTeamShelf", title: "Team shelf", sub: "The things your team is working from in this workspace",
  keywords: ["team", "shelf", "shared", "kept", "pinned", "pins", "links", "items"], icon: "bookmark", available: () => hasShelf.value,
}];

export function shelfPaletteCommands(): Row[] {
  const v = front(), words = (t: string) => ["team", "shelf", ...t.toLowerCase().split(/\s+/)];
  return [
    ...(!v ? [] : keptEntry(v)
      ? [{ name: SHELF_TAKE_OFF, title: `Take ${v.title} off the team shelf`, sub: "It stays where it is, and leaves the shelf for everyone", keywords: ["take off", "remove", "unpin", ...words(v.title)], icon: "bookmark", available: () => !!front() }]
      : [{ name: SHELF_KEEP, title: `Keep ${v.title} for the team`, sub: "Everyone in this workspace can find it on the team shelf", keywords: ["keep", "pin", "share", "add", ...words(v.title)], icon: "bookmark", available: () => !!front() }]),
    ...shelfRows.value.map((r) => ({
      name: `${SHELF_OPEN}${r.id}`, title: r.title, sub: r.blocked ? `On the team shelf. ${r.blocked}` : `On the team shelf, in ${r.app}`,
      keywords: ["open", ...words(r.title), ...(r.note ? r.note.toLowerCase().split(/\s+/) : [])], icon: "bookmark", available: () => true,
    })),
  ];
}

/** Run a `shelf.` row. True when it did something. */
export function runShelfCommand(name: string): boolean {
  if (name.startsWith(SHELF_OPEN)) {
    const r = shelfRows.peek().find((x) => x.id === name.slice(SHELF_OPEN.length));
    if (!r) return false;
    paletteOpen.value = false;
    if (r.open()) focusFrontView();
    return true;
  }
  const v = front(), kept = v && keptEntry(v);
  if (!v || (name !== SHELF_KEEP && name !== SHELF_TAKE_OFF)) return false;
  paletteOpen.value = false;
  if (name === SHELF_KEEP) void keepForTeam(v); else if (kept) void takeOffShelf(v.scope, kept.id);
  return name === SHELF_KEEP || !!kept;
}
