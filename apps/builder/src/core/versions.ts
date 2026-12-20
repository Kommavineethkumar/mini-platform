// Versions in pictures (Labs, Builder setting `labsVersions`, off by default; design: docs/design/builder-versions.md). Above the
// chat, a row of small pictures shows every version of the app the chat made, oldest on the left. The one on show is ringed;
// versions after it (undone) are faded. Pressing a picture goes back to that version, as "Go back to this version" does, so the
// later ones stay and Redo brings them back.
//
// Lovable keeps a version history as a list of messages with timestamps; people find a version by how it looked, not by what
// they typed. Here each version is drawn from the html Builder already keeps for it, with the same safe picture App pictures uses
// (no scripts, nothing from the network, a sandbox with nothing allowed).
//
// What Mini adds: turns that left the same app (a fix that changed nothing, a step back and forward again) are one picture, so the
// row shows real differences only; the arrow keys walk the row and name each version under it, so you can look through the
// history without pressing anything. Pure: no I/O, no DOM.

import { splitPointed } from "./point";
import type { AppDraft } from "./types";

export const VERSIONS_SETTING = "labsVersions";

export const versionsOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[VERSIONS_SETTING] === true;

/** The row shows at most this many versions, newest kept; older ones are counted. */
export const MAX_VERSIONS = 12;

/** One distinct version of the app: a run of turns in a row that left the same html. */
export interface Version {
  /** The first turn's identity, stable as the last turn and visible row position change. */
  turnId: string;
  /** The turn to go back to: the last turn of the run. */
  index: number;
  /** 1 for the first version, counting every version, shown or not. */
  number: number;
  /** The person's words for the change that made this version (from the run's first turn). */
  ask: string;
  /** The html, when Builder still keeps it. */
  html?: string;
  /** How many turns in a row left this version. */
  turns: number;
  /** The version on show. */
  current: boolean;
  /** Undone: after the version on show. */
  undone: boolean;
}

export interface VersionRow {
  versions: Version[];
  /** Versions older than the row, not shown. */
  earlier: number;
}

/** The versions of `app`, oldest first, the newest `max` of them. Turns that failed left no new version and are skipped. */
export function versionsOf(app: AppDraft | undefined, max = MAX_VERSIONS): VersionRow {
  if (!app || app.turns.length === 0) return { versions: [], earlier: 0 };
  const all: Version[] = [];
  app.turns.forEach((turn, i) => {
    const prev = all[all.length - 1];
    if (prev && app.turns[prev.index]?.sha === turn.sha) {
      prev.index = i;
      prev.turns += 1;
      prev.current ||= i === app.head;
      prev.undone = prev.undone && i > app.head;
      return;
    }
    if (turn.status === "failed" && prev) return;
    const html = app.snapshots[turn.sha];
    all.push({
      turnId: turn.id, index: i, number: all.length + 1, ask: splitPointed(turn.ask).said, turns: 1,
      current: i === app.head, undone: i > app.head,
      ...(typeof html === "string" ? { html } : {}),
    });
  });
  // A version on show that falls inside a skipped (failed) turn: the version before it is the one on show.
  if (!all.some((v) => v.current)) {
    const shown = [...all].reverse().find((v) => v.index <= app.head);
    if (shown) { shown.current = true; shown.undone = false; }
  }
  const cap = Math.max(1, Math.floor(max));
  const earlier = Math.max(0, all.length - cap);
  return { versions: all.slice(earlier), earlier };
}

/** What a version is called, out loud and under the row. */
export function versionLabel(v: Pick<Version, "number" | "ask" | "current" | "undone">): string {
  const name = v.number === 1 ? "First version" : `Version ${v.number}`;
  const state = v.current ? " (on show)" : v.undone ? " (undone)" : "";
  const ask = v.ask.trim().replace(/\s+/g, " ");
  const short = ask.length > 80 ? `${ask.slice(0, 79).trimEnd()}…` : ask;
  return short ? `${name}${state}: ${short}` : `${name}${state}`;
}

/** "3 earlier versions" for the ones the row leaves out. */
export const earlierLine = (n: number): string => (n === 1 ? "1 earlier version" : `${n} earlier versions`);

/** Where focus goes in a row of `count` after `key`, from `at`; null when the key is not the row's. */
export function rowKey(at: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowLeft": case "ArrowUp": return Math.max(0, at - 1);
    case "ArrowRight": case "ArrowDown": return Math.min(count - 1, at + 1);
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}
