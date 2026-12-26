// The map of all notes: which notes and links it shows, and where each note stands. Notes that link pull together, all others
// keep their distance; notes with no link stand in rows under them. The same notes always give the same map. Pure; no view.
import type { Library, Read } from "./model";

export interface Spot { id: string; title: string; x: number; y: number; /** Its size on the map: more links, larger. */ r: number; /** Notes it is tied to. */ ties: readonly number[]; tags: readonly string[] }
export interface MapShape { spots: Spot[]; /** Pairs of places in `spots`. */ lines: [number, number][] }

/** The notes of a library and their links, each pair once, before they have a place. */
export function shapeOfMap(lib: Library): MapShape {
  // In an order of their own, not the last edited first: an edit does not turn the map around.
  const notes: Read[] = [...lib.notes].sort((a, b) => (a.id < b.id ? -1 : 1)), at = new Map(notes.map((n, i) => [n.id, i])), ties = notes.map(() => new Set<number>()), lines: [number, number][] = [];
  for (const n of notes) for (const e of lib.out.get(n.id) ?? []) {
    const a = at.get(e.from), b = at.get(e.to);
    if (a === undefined || b === undefined || ties[a]?.has(b)) continue;
    ties[a]?.add(b); ties[b]?.add(a); lines.push([a, b]);
  }
  const spots = notes.map((n, i): Spot => ({ id: n.id, title: n.title, x: 0, y: 0, r: Math.min(15, 4.5 + Math.sqrt(ties[i]?.size ?? 0) * 2.2), ties: [...(ties[i] ?? [])], tags: n.tags }));
  return { spots, lines };
}

const NEAR = 74, ROUNDS = 260, GOLDEN = Math.PI * (3 - Math.sqrt(5));
/**
 * Places the notes in rounds: call `step` until it answers false. `was`: where notes stood before, so that a map that is looked
 * at again after an edit is the one it was, with the new note in it.
 */
export function placing(map: MapShape, was?: ReadonlyMap<string, { x: number; y: number }>): { step: () => boolean } {
  const { spots, lines } = map, tied = spots.map((s, i) => ({ s, i })).filter(({ s }) => s.ties.length > 0), alone = spots.filter((s) => !s.ties.length);
  let known = 0;
  for (const [k, { s }] of tied.entries()) {
    const old = was?.get(s.id);
    if (old) { s.x = old.x; s.y = old.y; known++; continue; }
    const beside = s.ties.map((t) => was?.get(spots[t]?.id ?? "")).find(Boolean), turn = k * GOLDEN, far = beside ? NEAR : NEAR * 0.55 * Math.sqrt(k + 0.5);
    s.x = (beside?.x ?? 0) + far * Math.cos(turn); s.y = (beside?.y ?? 0) + far * Math.sin(turn);
  }
  const n = tied.length, fx = new Float64Array(spots.length), fy = new Float64Array(spots.length);
  let round = n && known === n ? ROUNDS : Math.round((known / Math.max(1, n)) * ROUNDS * 0.8);
  const rows = () => {
    // Under the linked ones, as wide as they are, each with room for its name.
    const xs = tied.map(({ s }) => s.x), low = n ? Math.max(...tied.map(({ s }) => s.y + s.r)) : 0, left = n ? Math.min(...xs) : 0, right = n ? Math.max(...xs) : 0;
    const per = Math.max(3, Math.min(alone.length, Math.max(Math.round((right - left) / 130), Math.ceil(Math.sqrt(alone.length * 0.8)))));
    const from = (left + right) / 2 - ((per - 1) * 130) / 2;
    for (const [k, s] of alone.entries()) { s.x = from + (k % per) * 130; s.y = low + (n ? 90 : 0) + Math.floor(k / per) * 46; }
  };
  return {
    step: () => {
      if (round >= ROUNDS) { rows(); return false; }
      fx.fill(0); fy.fill(0);
      for (let a = 0; a < n; a++) {
        const p = tied[a] as { s: Spot; i: number };
        for (let b = a + 1; b < n; b++) {
          const q = tied[b] as { s: Spot; i: number };
          const dx = p.s.x - q.s.x, dy = p.s.y - q.s.y, d2 = Math.max(16, dx * dx + dy * dy);
          if (d2 > 640_000) continue;
          const f = (NEAR * NEAR) / d2;
          fx[p.i] = (fx[p.i] as number) + dx * f; fy[p.i] = (fy[p.i] as number) + dy * f; fx[q.i] = (fx[q.i] as number) - dx * f; fy[q.i] = (fy[q.i] as number) - dy * f;
        }
      }
      for (const [a, b] of lines) {
        const p = spots[a] as Spot, q = spots[b] as Spot, dx = q.x - p.x, dy = q.y - p.y, d = Math.max(1, Math.hypot(dx, dy));
        // A note many link to does not drag all of them onto itself.
        const f = (d / NEAR) / Math.max(1, Math.sqrt(Math.min(p.ties.length, q.ties.length)));
        fx[a] = (fx[a] as number) + dx * f; fy[a] = (fy[a] as number) + dy * f; fx[b] = (fx[b] as number) - dx * f; fy[b] = (fy[b] as number) - dy * f;
      }
      const most = 26 * (1 - round / ROUNDS) + 0.6;
      for (const { s, i } of tied) {
        const x = (fx[i] as number) - s.x * 0.055, y = (fy[i] as number) - s.y * 0.075, d = Math.max(1e-6, Math.hypot(x, y)), go = Math.min(d, most);
        s.x += (x / d) * go; s.y += (y / d) * go;
      }
      round++;
      if (round >= ROUNDS) { rows(); return false; }
      return true;
    },
  };
}

/** What a tag leaves: the notes that carry it. All of them without one. */
export const under = (map: MapShape, tag: string): boolean[] => map.spots.map((s) => !tag || s.tags.includes(tag));

/** The tag of each note that gives it its colour: of its tags, the one most notes carry. "" for a note without tags. */
export const mainTags = (map: MapShape, tagged: ReadonlyMap<string, number>): string[] =>
  map.spots.map((s) => s.tags.reduce((best, t) => { const more = (tagged.get(t) ?? 0) - (tagged.get(best) ?? 0); return !best || more > 0 || (more === 0 && t < best) ? t : best; }, ""));

/** The note nearest to `from` in the direction an arrow key points, among those shown. */
export function towards(spots: readonly Spot[], shown: readonly boolean[], from: number, dx: number, dy: number): number | undefined {
  const a = spots[from];
  let best: number | undefined, least = Infinity;
  for (const [i, s] of spots.entries()) {
    if (i === from || !shown[i] || !a) continue;
    const along = (s.x - a.x) * dx + (s.y - a.y) * dy, aside = Math.abs((s.x - a.x) * dy) + Math.abs((s.y - a.y) * dx);
    if (along <= 0.5 || aside > along * 2.5) continue;
    const far = along + aside * 1.6;
    if (far < least) { least = far; best = i; }
  }
  return best;
}

export interface Name { i: number; x: number; y: number; words: string }
/** The names there is room for, most important first: none lies over another. `width` measures words; places are on the screen. */
export function namesFor(order: readonly number[], at: (i: number) => { x: number; y: number; r: number }, title: (i: number) => string, width: (words: string) => number, room: { w: number; h: number }): Name[] {
  const out: Name[] = [], cells = new Map<number, { l: number; r: number; t: number; b: number }[]>();
  for (const i of order) {
    const p = at(i);
    if (p.x < -80 || p.y < -20 || p.x > room.w + 80 || p.y > room.h + 20) continue;
    const full = title(i), words = full.length > 28 ? `${full.slice(0, 27).trimEnd()}…` : full, w = width(words);
    const me = { l: p.x - w / 2 - 4, r: p.x + w / 2 + 4, t: p.y + p.r + 2, b: p.y + p.r + 19 };
    const from = Math.floor(me.t / 40), to = Math.floor(me.b / 40);
    let free = true;
    for (let c = from; c <= to && free; c++) free = !(cells.get(c) ?? []).some((o) => o.l < me.r && me.l < o.r && o.t < me.b && me.t < o.b);
    if (!free) continue;
    for (let c = from; c <= to; c++) { const l = cells.get(c); if (l) l.push(me); else cells.set(c, [me]); }
    out.push({ i, x: p.x, y: me.t, words });
  }
  return out;
}
