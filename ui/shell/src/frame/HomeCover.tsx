// The covers of Home (state/homeCovers.ts), drawn in the theme's own colours by homeCover.css, so each has a light and a dark face
// and follows the accent and the theme pack. One drawing serves the page and the thumbnails in "Arrange Home". Nothing moves.
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import type { HomeCoverId } from "../state/homeCovers";
import "./homeCover.css";

const W = 1200, H = 300;
const n = (v: number) => Math.round(v * 10) / 10;
/** The same numbers every time: a drawing is a drawing, not a surprise. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
/** A ridge of two waves from edge to edge, filled to the bottom. */
function ridge(y: number, a: number, b: number, turn: number, long: number): string {
  let d = `M0 ${H}`;
  for (let x = 0; x <= W; x += 24) d += `L${x} ${n(y + a * Math.sin(x / long + turn) + b * Math.sin(x / (long * 0.43) + turn * 2.1))}`;
  return `${d}L${W} ${H}Z`;
}
/** A closed line around a point, never quite round. */
function ring(cx: number, cy: number, r: number, turn: number): string {
  const at = (i: number) => {
    const t = (i / 48) * Math.PI * 2, k = r * (1 + 0.16 * Math.sin(3 * t + turn) + 0.09 * Math.sin(5 * t - turn * 1.7));
    return `${n(cx + 1.5 * k * Math.cos(t))} ${n(cy + k * Math.sin(t))}`;
  };
  return `M${Array.from({ length: 48 }, (_, i) => at(i)).join("L")}Z`;
}

const WAVES = [ridge(96, 20, 7, 0.2, 170), ridge(136, 22, 8, 1.7, 190), ridge(176, 18, 9, 3.1, 160), ridge(216, 18, 6, 4.4, 200), ridge(254, 12, 5, 5.9, 150)];
const HILLS = [ridge(142, 30, 9, 2.4, 210), ridge(182, 28, 8, 0.6, 180), ridge(222, 22, 7, 3.7, 150), ridge(262, 14, 5, 1.2, 130)];
const DUNES = [ridge(216, 18, 5, 1.1, 230), ridge(252, 14, 4, 3.9, 190)];
const NIGHT_HILLS = [ridge(238, 20, 7, 0.9, 170), ridge(268, 12, 5, 2.8, 140)];
const STARS = (() => { const r = seeded(77); return Array.from({ length: 90 }, () => ({ x: n(r() * W), y: n(r() ** 1.4 * 230), s: n(0.8 + r() * 1.7), o: n(0.35 + r() * 0.65) })); })();
const LINES = [
  ...[26, 50, 76, 104, 134, 166, 200, 238, 280].map((r) => ring(430, 150, r, 0.7)),
  ...[18, 38, 60, 84, 110].map((r) => ring(1010, 96, r, 2.6)),
];
const TILE = 60;
const TILES = (() => {
  const r = seeded(4242), out: { d: string; c: number }[] = [];
  for (let y = 0; y < H; y += TILE) for (let x = 0; x < W; x += TILE) {
    const kind = Math.floor(r() * 7), c = Math.floor(r() * 5), T = TILE;
    if (kind === 0) out.push({ d: `M${x} ${y}h${T}v${T}h${-T}Z`, c });
    else if (kind === 1) out.push({ d: `M${x} ${y}h${T}a${T} ${T} 0 0 1 ${-T} ${T}Z`, c });
    else if (kind === 2) out.push({ d: `M${x + T} ${y}v${T}a${T} ${T} 0 0 1 ${-T} ${-T}Z`, c });
    else if (kind === 3) out.push({ d: `M${x + T} ${y + T}h${-T}a${T} ${T} 0 0 1 ${T} ${-T}Z`, c });
    else if (kind === 4) out.push({ d: `M${x} ${y + T}v${-T}a${T} ${T} 0 0 1 ${T} ${T}Z`, c });
    else if (kind === 5) out.push({ d: `M${x + T / 2} ${y + 12}a18 18 0 1 0 .01 0Z`, c });
  }
  return out;
})();
const FOLDS = (() => {
  const r = seeded(913), cols = 10, rows = 3, at: { x: number; y: number }[][] = [];
  for (let j = 0; j <= rows; j++) at.push(Array.from({ length: cols + 1 }, (_, i) => ({ x: n((i / cols) * W + (i > 0 && i < cols ? (r() - 0.5) * 84 : 0)), y: n((j / rows) * H + (j > 0 && j < rows ? (r() - 0.5) * 60 : 0)) })));
  const out: { d: string; c: number }[] = [];
  const face = (...p: ({ x: number; y: number } | undefined)[]) => { out.push({ d: `M${p.map((q) => `${q?.x} ${q?.y}`).join("L")}Z`, c: Math.floor(r() * 6) }); };
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = at[j]?.[i], b = at[j]?.[i + 1], c = at[j + 1]?.[i + 1], d = at[j + 1]?.[i];
    if ((i + j) % 2) { face(a, b, d); face(b, c, d); } else { face(a, b, c); face(a, c, d); }
  }
  return out;
})();

/** A round light: `c` is its colour in homeCover.css. */
const Light = ({ id, c }: { id: string; c: number }) => <radialGradient id={id}><stop offset="0" class={`hcv-s${c}`} stop-opacity="1" /><stop offset="1" class={`hcv-s${c}`} stop-opacity="0" /></radialGradient>;
const Sky = ({ id }: { id: string }) => <linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hcv-s0" /><stop offset=".55" class="hcv-s1" /><stop offset="1" class="hcv-s2" /></linearGradient>;

const ART: Record<HomeCoverId, (id: string) => ComponentChildren> = {
  glow: (id) => (
    <>
      <defs><Light id={`${id}a`} c={0} /><Light id={`${id}b`} c={1} /><Light id={`${id}c`} c={2} /></defs>
      <ellipse cx="330" cy="20" rx="520" ry="260" fill={`url(#${id}a)`} />
      <ellipse cx="900" cy="280" rx="500" ry="260" fill={`url(#${id}b)`} />
      <ellipse cx="1120" cy="20" rx="360" ry="220" fill={`url(#${id}c)`} />
      <ellipse cx="620" cy="170" rx="260" ry="150" fill={`url(#${id}c)`} opacity=".6" />
    </>
  ),
  sunrise: (id) => (
    <>
      <defs><Sky id={`${id}a`} /></defs>
      <rect width={W} height={H} fill={`url(#${id}a)`} />
      {[190, 142, 98].map((r) => <circle key={r} cx="690" cy="196" r={r} class="hcv-halo" />)}
      <circle cx="690" cy="196" r="58" class="hcv-sun" />
      {DUNES.map((d, i) => <path key={d} d={d} class={`hcv-l${i + 3}`} />)}
    </>
  ),
  waves: () => WAVES.map((d, i) => <path key={d} d={d} class={`hcv-l${i}`} />),
  hills: () => (
    <>
      <circle cx="760" cy="96" r="46" class="hcv-sun" />
      {HILLS.map((d, i) => <path key={d} d={d} class={`hcv-l${i}`} />)}
    </>
  ),
  night: (id) => (
    <>
      <defs><Sky id={`${id}a`} /><Light id={`${id}b`} c={3} /></defs>
      <rect width={W} height={H} fill={`url(#${id}a)`} />
      <circle cx="730" cy="106" r="150" fill={`url(#${id}b)`} />
      {STARS.map((s) => <circle key={`${s.x} ${s.y}`} cx={s.x} cy={s.y} r={s.s} opacity={s.o} class="hcv-star" />)}
      <path d="M748 62a46 46 0 1 0 22 84a40 40 0 0 1 -22 -84Z" class="hcv-sun" />
      {NIGHT_HILLS.map((d, i) => <path key={d} d={d} class={`hcv-l${i + 3}`} />)}
    </>
  ),
  lines: () => LINES.map((d, i) => <path key={d} d={d} class={i % 3 ? "hcv-line" : "hcv-line hcv-line-on"} />),
  tiles: () => TILES.map((t) => <path key={t.d} d={t.d} class={`hcv-l${t.c}`} />),
  paper: () => FOLDS.map((t) => <path key={t.d} d={t.d} class={`hcv-f${t.c}`} />),
};

export function CoverArt({ id }: { id: HomeCoverId }) {
  const uid = `hcv${useId().replace(/\W/g, "")}`;
  return (
    <svg class="hcv" data-art={id} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect width={W} height={H} class="hcv-ground" />
      {ART[id](uid)}
    </svg>
  );
}
