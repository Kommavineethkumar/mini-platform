// Fork the moment in the command bar (labs.fork; state/forkMomentStore.ts). Each row is listed only when it applies:
//   - "Fork from here" while Tape's scrubber is on an earlier moment that can be forked (Tape on too): Rewind the desk's
//     scrubber while it is open, else the Tape frame the panes show as a diagram;
//   - "Keep fork", "Back to <room>" and "Close fork" while you are in a fork you have not kept ("Back" only while the desk it
//     was forked from is still there to go back to).
// They do exactly what the buttons in Rewind the desk and in the Rooms branch do: nothing is run again and nothing is
// recorded. commands.ts lists these with the other rows of the moment and hands their names to `runForkCommand`. Run by
// name when they do not apply (a stale menu or shortcut), each does nothing and says false.
import { forkWhen } from "../state/forkMoment";
import { backFromFork, closeFork, forkBackTo, forkFromMoment, keepFork, liveForkRoom, scrubbedMoment } from "../state/forkMomentStore";
import { rewindOpen, tapePreview } from "../state/deskTapeStore";
import { paletteOpen } from "../state/store";

export const FORK_FROM = "fork.fromHere";
export const FORK_KEEP = "fork.keep";
export const FORK_BACK = "fork.back";
export const FORK_CLOSE = "fork.close";
export const FORK_NAMES: readonly string[] = [FORK_FROM, FORK_KEEP, FORK_BACK, FORK_CLOSE];

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const KEYS = ["fork", "branch", "labs"];

/** The palette's Fork the moment rows now: only those that apply (none with the lab off). */
export function forkPaletteCommands(now = Date.now()): Row[] {
  const rows: Row[] = [];
  const m = scrubbedMoment();
  if (m) {
    rows.push({
      name: FORK_FROM, title: "Open this moment as a new room",
      sub: `A new room laid out as the desk was at ${forkWhen(m.at, now)}; the desk you are on stays as it is`,
      keywords: [...KEYS, "fork from here", "rewind", "tape", "moment", "earlier", "new room", "time travel"], icon: "branch",
      available: () => scrubbedMoment() !== null,
    });
  }
  const room = liveForkRoom();
  const f = room?.fork;
  if (room && f) {
    const live = () => liveForkRoom()?.id === room.id;
    rows.push({
      name: FORK_KEEP, title: "Keep this copy", sub: `Keep ${room.name} as an ordinary room`,
      keywords: [...KEYS, "keep", "save", "room"], icon: "check", available: live,
    });
    const back = forkBackTo(f);
    if (back !== null) {
      rows.push({
        name: FORK_BACK, title: `Back to ${back}`, sub: "Go back to the desk this copy was made from; the copy stays in Rooms",
        keywords: [...KEYS, "back", "go back", "return", "room", "desk"], icon: "refresh", available: () => live() && forkBackTo(f) !== null,
      });
    }
    rows.push({
      name: FORK_CLOSE, title: "Close this copy", sub: `Go back to ${back ?? "the desk"} and delete this copy, with Undo`,
      keywords: [...KEYS, "close", "delete", "discard", "remove", "room"], icon: "x", available: live,
    });
  }
  return rows;
}

/** Run one of the names above. True when it did something; false when it does not apply now (or is not one of ours). */
export function runForkCommand(name: string): boolean {
  if (name === FORK_FROM) {
    const m = scrubbedMoment();
    if (!m) return false;
    paletteOpen.value = false;
    if (forkFromMoment(m.id)) { rewindOpen.value = false; tapePreview.value = null; }
    return true;
  }
  const room = liveForkRoom();
  if (!room?.fork || !FORK_NAMES.includes(name)) return false;
  if (name === FORK_BACK && forkBackTo(room.fork) === null) return false;
  paletteOpen.value = false;
  if (name === FORK_KEEP) keepFork(room.id);
  else if (name === FORK_BACK) backFromFork(room.id);
  else closeFork(room.id);
  return true;
}
