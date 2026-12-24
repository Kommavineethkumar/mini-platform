// "Team shelf" on the paired phone (docs/design/collaboration-framework.md, "Team shelf"), the shell's part: the shelf of the workspace
// or project in front, in the team's own order, and a press that opens one of its things here. Published in this shell's Remote state
// (state/remoteSync.ts). The phone's part is apps/remote/src/teamshelf.ts and ui/TeamShelf.tsx.
//
// A press counts only for the place the phone was shown and for a thing it listed. While Mini is locked the phone gets nothing, and no
// press counts.
import { computed, signal } from "@preact/signals";
import { ON_PHONE_MAX, parseShelfWire, type ShelfDigest, type ShelfLast, type ShelfWire } from "../../../../apps/remote/src/teamshelf";
import { lockedNow } from "./audience";
import { activeTeamScope } from "./itemDiscussions";
import { placeName, shelfIsOld, shelfRows } from "./teamShelf";

/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;
const seen: string[] = [];

// Ids on the wire are made up here: no key or account is in them, and one from before a reload fits nothing.
const born = Math.random().toString(36).slice(2, 10);
const ids = new Map<string, string>();
function idFor(what: string): string {
  const id = ids.get(what) ?? `${born}-${ids.size + 1}`;
  ids.set(what, id);
  return id;
}

/** What came of the last press, for the place it was pressed in. */
const pressed = signal<{ key: string; last: ShelfLast } | null>(null);

/** What the paired phone gets, or null while nothing is on the shelf. */
export const phoneShelfDigest = computed<ShelfDigest | null>(() => {
  const scope = activeTeamScope.value, rows = shelfRows.value;
  if (!scope?.self || !rows.length || lockedNow.value) return null;
  return {
    v: 1, place: idFor(scope.key), where: placeName(scope),
    items: rows.slice(0, ON_PHONE_MAX).map((r) => ({
      id: idFor(`${scope.key}|${r.id}`), title: r.title, app: r.app ?? "", by: r.by, ...(r.note ? { note: r.note } : {}), ...(r.blocked ? { off: r.blocked } : {}),
    })),
    ...(shelfIsOld(scope) ? { old: true as const } : {}),
    last: pressed.value?.key === scope.key ? pressed.value.last : null,
  };
});

function act(key: string, w: ShelfWire): Omit<ShelfLast, "cmd"> {
  if (w.place !== idFor(key)) return { ok: false, say: "Another workspace is open on your computer now. Look at its shelf, and try again." };
  const row = shelfRows.peek().find((r) => idFor(`${key}|${r.id}`) === w.id);
  if (!row) return { ok: false, say: "It is no longer on the shelf." };
  if (!row.blocked && row.open()) return { ok: true, say: `${row.title} is open on your computer.` };
  return { ok: false, say: `${row.title} did not open. ${row.blocked ?? "Its app did not open it."}` };
}

/** A press from the paired phone (`focus_app core/shelf`, which the host marked as from one). */
export function takeShelfFromPhone(params: unknown): void {
  const w = parseShelfWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  const scope = activeTeamScope.peek();
  if (!scope?.self || lockedNow.peek()) return;
  pressed.value = { key: scope.key, last: { cmd: w.cmd, ...act(scope.key, w) } };
}

/** Test hook. */
export function __resetPhoneShelfForTests(): void { pressed.value = null; seen.length = 0; ids.clear(); }
