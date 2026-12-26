// Roll call (Labs): who is on this board, what each person is doing and where, in one short list. The presence stack
// shows faces; this answers the next question a teammate asks out loud ("where are you?") without anyone having to say
// it. Each row offers Go (glide to them) and, with Follow along on, Follow. Nothing is stored: every line is read from
// presence as it arrives.
import type { CollabPeer } from "@mini/types";
import { liveSay } from "./cursorSay";
import { liveLaser } from "./laser";
import { liveView } from "./follow";
import { liveSpot } from "./spotlight";
import { liveCell } from "./collab";

/** The Labs switch. Off unless the setting is exactly true. */
export const rollLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as { labsRollCall?: unknown }).labsRollCall === true;

/** After this long with no presence change, a person who is doing nothing reads as quiet. */
export const QUIET_MS = 2 * 60_000;

type Peer = { id?: string; session?: string; name?: string; hue?: number; live?: unknown; cursor?: { x?: number; y?: number }; editing?: string; selection?: string[]; at?: number };

export type RollRow = {
  key: string;
  /** The person, the same in every window of theirs; left out when nobody says who it is. */
  person?: string;
  name: string;
  hue: number;
  /** What they are doing, in a few plain words. */
  doing: string;
  /** Where they are: a frame's name, "the board", or null when nothing says yet. */
  where: string | null;
  /** The board point to glide to: their pointer, else the middle of their view. */
  at: { x: number; y: number } | null;
  /** Presenting (a spotlight or slides): sorted first. */
  leading: boolean;
};

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** The board point a person is at: their pointer when it is on the board, else the middle of the view they share. */
export function pointOf(peer: Peer): { x: number; y: number } | null {
  const x = peer.cursor?.x, y = peer.cursor?.y;
  if (finite(x) && finite(y)) return { x, y };
  const v = liveView(peer as Pick<CollabPeer, "live">);
  return v ? { x: v.cx, y: v.cy } : null;
}

/** What a person is doing, from the most telling sign down; "" when there is no sign at all. */
export function doingOf(peer: Peer, now: number): { text: string; leading: boolean } {
  const live = (peer.live && typeof peer.live === "object" ? peer.live : {}) as Record<string, unknown>;
  if (liveSpot(peer)) return { text: "Has the spotlight", leading: true };
  if (live.present && typeof live.present === "object") return { text: "Presenting slides", leading: true };
  if (liveLaser(peer as Pick<CollabPeer, "live">)) return { text: "Pointing with the laser", leading: false };
  const say = liveSay(peer as Pick<CollabPeer, "live">);
  if (say && !say.done) return { text: "Typing a note", leading: false };
  if (live.drag) return { text: "Moving shapes", leading: false };
  if (peer.editing) return { text: "Editing text", leading: false };
  if (liveCell(peer as Pick<CollabPeer, "live">)) return { text: "Working in a table", leading: false };
  const picked = peer.selection?.length ?? 0;
  if (picked === 1) return { text: "Has a shape selected", leading: false };
  if (picked > 1) return { text: `Has ${picked} shapes selected`, leading: false };
  if (finite(peer.at) && now - peer.at >= QUIET_MS) {
    const min = Math.floor((now - peer.at) / 60_000);
    return { text: min >= 60 ? "Quiet for over an hour" : `Quiet for ${min} minutes`, leading: false };
  }
  return { text: "Looking around", leading: false };
}

/**
 * The roll call: one row per person, presenters first, then by name. `placeOf` names the frame a board point sits in
 * (or returns null for open board).
 */
export function rollOf(peers: readonly Peer[], placeOf: (p: { x: number; y: number }) => string | null, now: number): RollRow[] {
  const rows = peers.map((peer, i): RollRow => {
    const at = pointOf(peer);
    const { text, leading } = doingOf(peer, now);
    return {
      key: peer.session ?? peer.id ?? `peer-${i}`,
      ...(peer.id?.trim() ? { person: peer.id } : {}),
      name: peer.name?.trim() || "Someone",
      hue: finite(peer.hue) ? peer.hue : 0,
      doing: text,
      where: at ? placeOf(at) ?? "the board" : null,
      at,
      leading,
    };
  });
  return rows.sort((a, b) => Number(b.leading) - Number(a.leading) || a.name.localeCompare(b.name));
}

/** One row a person, for the faces and the count: two windows of one teammate are still one person here. Never by name alone. */
export const peopleOf = (rows: readonly RollRow[]): RollRow[] => {
  const seen = new Set<string>();
  return rows.filter((r) => { const id = r.person ?? r.key; return !seen.has(id) && seen.add(id); });
};

/** The line under a name: "Typing a note in Q3 plan", "Looking around the board", or just what they do. */
export function lineOf(row: Pick<RollRow, "doing" | "where">): string {
  if (!row.where) return `${row.doing}, not on the board yet`;
  return row.where === "the board" ? `${row.doing} on the board` : `${row.doing} in ${row.where}`;
}
