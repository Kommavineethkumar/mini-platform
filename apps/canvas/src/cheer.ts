// Quick reactions (Labs, `labsCheer`, off by default): press E on a shared board and pick one of six reactions with a
// number key or a click; it floats up from your pointer for everyone on the board and fades. A way to say "yes", "nice"
// or "look here" without typing or leaving a mark on the board. Nothing is stored: the reaction travels in presence
// (`live.cheer`) and the sender takes it down again a moment later.
import type { CollabPeer } from "@mini/types";

/** The Canvas app's own Labs switch (manifest setting `labsCheer`): only an explicit `true` turns it on. */
export const cheerLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsCheer === true;

/** The six reactions, in the order of their number keys, with the words a screen reader says for each. */
export const CHEERS: readonly { glyph: string; label: string }[] = [
  { glyph: "👍", label: "Agree" },
  { glyph: "❤️", label: "Love it" },
  { glyph: "🎉", label: "Celebrate" },
  { glyph: "👀", label: "Looking" },
  { glyph: "✅", label: "Done" },
  { glyph: "❓", label: "Question" },
];

/** How long a reaction stays in presence before its sender takes it down: long enough for a slow link to carry it. */
export const CHEER_HOLD_MS = 2500;
/** A burst may be sent this often at most, so a held key does not flood the board. */
export const CHEER_GAP_MS = 150;

/** What travels in presence: which reaction, where on the board, and a number that grows with each one sent. */
export interface LiveCheer { r: number; x: number; y: number; s: number }

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A person's latest reaction, when their presence carries a well-formed one. */
export function liveCheer(peer: Pick<CollabPeer, "live">): LiveCheer | null {
  const c = (peer.live as { cheer?: unknown } | null | undefined)?.cheer as Partial<LiveCheer> | null | undefined;
  if (!c || typeof c !== "object") return null;
  const { r, x, y, s } = c;
  if (!finite(r) || !Number.isInteger(r) || r < 0 || r >= CHEERS.length || !finite(x) || !finite(y) || !finite(s)) return null;
  return { r, x, y, s };
}

/** The reaction a key picks while the picker is open: 1 to 6 on the top row or the number pad. */
export function cheerKey(e: Pick<KeyboardEvent, "key" | "code">): number | null {
  const d = /^(?:Digit|Numpad)([1-6])$/.exec(e.code ?? "")?.[1] ?? (/^[1-6]$/.test(e.key) ? e.key : undefined);
  return d ? Number(d) - 1 : null;
}

/** One burst on screen: whose, which reaction, and where on the board. `key` is new for every burst. */
export interface Burst { key: string; who: string; hue: number; r: number; x: number; y: number }

/**
 * The bursts to start: each person's reaction the first time it is seen. `seen` maps a person to the last number shown
 * for them, and is updated. A reaction already up when the board opened is not played, since it is old news.
 */
export function newBursts(peers: readonly (Pick<CollabPeer, "live"> & { id?: string; session?: string; name?: string; hue?: number })[], seen: Map<string, number>, first: boolean): Burst[] {
  const out: Burst[] = [];
  peers.forEach((p, i) => {
    const c = liveCheer(p), who = p.session ?? p.id ?? `peer-${i}`;
    if (!c) return;
    const was = seen.get(who);
    seen.set(who, c.s);
    if (first || was === c.s || (was !== undefined && c.s < was)) return;
    out.push({ key: `${who}:${c.s}`, who: p.name?.trim() || "Someone", hue: finite(p.hue) ? p.hue : 0, r: c.r, x: c.x, y: c.y });
  });
  return out;
}
