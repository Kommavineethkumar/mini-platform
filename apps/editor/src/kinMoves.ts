// Kin (labs, round eighty-three): a maker and a Copy link follow a file the person renamed in Files. The Editor keeps which
// Agent chat made a file (`made`, `madeKey`) and which file a Copy came from (`forks` with the places) by workspace path
// (place.ts), so a rename used to leave them behind on a path that is gone, and the next publish forgot them. Files tells
// no app of a rename itself; the shell does. Only when the person renamed a file or folder in Files' own Rename dialog does
// Files post `files.moved {from, to}` to Mini's window, and with Kin on the shell says `kin.moved {workspace, from, to}` to
// one Editor frame of that workspace, or keeps it until one is ready (ui/shell/src/frame/kinMoves.ts). Here the Editor
// moves the records under `from` to the same place under `to`: one file, or every file under a renamed folder. It carries
// two paths the Editor could read in its own folder anyway, and does nothing else: no file is read, written or opened,
// and a record that was not there stays not there. Round ninety: the pins follow too (`pinsMoved`), and the shell also says
// a rename run from Mini's bar, its Undo included, and keeps what it holds for a closed Editor across a reload of Mini's window.
//
// The command is heard as soon as the document starts (main.tsx), before the view mounts, and waits here until the view
// takes it (`kinMoves.take`). Pure apart from that small queue: no DOM, no host.
import { pinnable, type ForkedFile, type MadeFile, type PinnedFile, type Places } from "./place";

/** The command the shell sends (ui/shell/src/frame/kinMoves.ts `KIN_MOVED_COMMAND`). */
export const KIN_MOVED_COMMAND = "kin.moved";
/** Moves kept here while the view has not taken them (the oldest goes first). */
export const MAX_QUEUED_MOVES = 50;

/** One rename the person made in Files: a workspace path before and after, in the workspace it was made in. */
export interface KinMove { workspace: string; from: string; to: string }

/** A workspace-relative path the shell could pass: no leading or trailing slash, no empty, `.` or `..` part, no control character. */
const relPath = (v: unknown): v is string =>
  typeof v === "string" && v.length >= 1 && v.length <= 4096 && !/\p{Cc}/u.test(v)
  && v.split("/").every((part) => part !== "" && part !== "." && part !== "..");

/** The shell's `kin.moved` args read back defensively, or null. A folder moved into itself is not a rename. */
export function readKinMove(args: unknown): KinMove | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const { workspace, from, to } = args as { workspace?: unknown; from?: unknown; to?: unknown };
  if (typeof workspace !== "string" || workspace.length > 4096 || !relPath(from) || !relPath(to) || from === to) return null;
  if (to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) return null;
  return { workspace, from, to };
}

/** Where `path` is after `from` became `to`: the file itself or anything under the folder; null for any other path. */
export function movedPath(path: string, from: string, to: string): string | null {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : null;
}

/**
 * The makers after `from` became `to`: a moved record keeps its chat and time at the new path (and wins over a record kept
 * for a file once at that path, which the rename could not have replaced); a path too long to be a row afterwards is
 * dropped. The same list (`===`) when nothing moved.
 */
export function madeMoved(made: readonly MadeFile[], from: string, to: string): readonly MadeFile[] {
  const moved = new Map<string, MadeFile>();
  for (const m of made) { const p = movedPath(m.path, from, to); if (p !== null) moved.set(m.path, { ...m, path: p }); }
  if (!moved.size) return made;
  const taken = new Set([...moved.values()].map((m) => m.path));
  const out: MadeFile[] = [];
  for (const m of made) {
    const next = moved.get(m.path);
    if (next) { if (pinnable(next.path)) out.push(next); }
    else if (!taken.has(m.path)) out.push(m);
  }
  return out;
}

/**
 * The places after `from` became `to`: a Copy link follows its copy and the file it was copied from, each where it went.
 * A link whose copy and original would be one file, or whose path is too long to be a row, is dropped. Pins follow in
 * `pinsMoved`. The same places (`===`) when no link moved.
 */
export function forksMoved(places: Places, from: string, to: string): Places {
  const forks = places.forks ?? [];
  let changed = false;
  /** Where each copy that moved went: it wins over a link kept for a file once there, which the rename could not have replaced. */
  const copiesTo = new Set<string>();
  const next: { fork: ForkedFile; copyMoved: boolean }[] = [];
  for (const f of forks) {
    const path = movedPath(f.path, from, to), orig = movedPath(f.from, from, to);
    if (path === null && orig === null) { next.push({ fork: f, copyMoved: false }); continue; }
    changed = true;
    if (path !== null) copiesTo.add(path);
    next.push({ fork: { path: path ?? f.path, from: orig ?? f.from, at: f.at }, copyMoved: path !== null });
  }
  if (!changed) return places;
  const kept = next
    .filter((n) => n.copyMoved || !copiesTo.has(n.fork.path))
    .map((n) => n.fork)
    .filter((f) => pinnable(f.path) && pinnable(f.from) && f.path !== f.from);
  const { forks: _old, ...rest } = places;
  return kept.length ? { ...rest, forks: kept } : rest;
}

/**
 * Round ninety: the pins after `from` became `to`. A pinned file (or every pin under a renamed folder) keeps its place in the
 * list, its time, its spot and its more places at the new path, and so does the pin Unpin gave up last (`given`, for Undo).
 * A moved pin wins over one kept for a file once at the new path, which the rename could not have replaced. A pin whose new
 * path is too long to be a row stays where it was. The same places (`===`) when no pin moved.
 */
export function pinsMoved(places: Places, from: string, to: string): Places {
  const movedTo = new Set<string>();
  const next = places.pins.map((pin) => {
    const path = movedPath(pin.path, from, to);
    if (path === null || !pinnable(path)) return { pin, moved: false };
    movedTo.add(path);
    return { pin: { ...pin, path }, moved: true };
  });
  const given = places.given;
  const givenTo = given ? movedPath(given.pin.path, from, to) : null;
  const givenMoves = !!given && givenTo !== null && pinnable(givenTo);
  if (!movedTo.size && !givenMoves) return places;
  const pins: PinnedFile[] = next.filter((n) => n.moved || !movedTo.has(n.pin.path)).map((n) => n.pin);
  return { ...places, pins, ...(given && givenMoves ? { given: { pin: { ...given.pin, path: givenTo as string }, at: given.at } } : {}) };
}

/** The places after `from` became `to`: the Copy links (`forksMoved`) and the pins (`pinsMoved`). `===` when nothing moved. */
export const placesMoved = (places: Places, from: string, to: string): Places => pinsMoved(forksMoved(places, from, to), from, to);

let queued: KinMove[] = [];
const subs = new Set<() => void>();

/** The moves the shell said, until the view takes them. */
export const kinMoves = {
  /** Keep a move the shell said (the oldest goes past MAX_QUEUED_MOVES). */
  push(move: KinMove): void {
    queued = [...queued, move].slice(-MAX_QUEUED_MOVES);
    for (const fn of [...subs]) fn();
  },
  /** Every move kept so far, oldest first, and forget them. */
  take(): KinMove[] { const out = queued; queued = []; return out; },
  /** Hear each move said from now on. Returns a function that stops it. */
  subscribe(fn: () => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
  /** Test hook: forget every move and listener. */
  reset(): void { queued = []; subs.clear(); },
};

/** Follow the shell's `kin.moved` command; returns a function that stops it. Safe to call before the handshake. */
export function watchKinMoves(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== KIN_MOVED_COMMAND) return;
    const move = readKinMove(cmd.args);
    if (move) kinMoves.push(move);
  });
}
