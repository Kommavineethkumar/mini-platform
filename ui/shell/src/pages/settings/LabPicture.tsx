// A lab's picture (labPicture.ts): a small Mini, drawn plainly, with the part that the lab changes lit. It says where to look, not what
// the screen looks like to the letter, so it holds no words and is hidden from a screen reader, which hears "Where" in the text instead.
import type { VNode } from "preact";
import type { LabScene, LabSpot } from "./labPicture";

type Box = readonly [x: number, y: number, w: number, h: number, r?: number];
const box = (b: Box, c: string, k?: number) => <rect key={k} class={c} x={b[0]} y={b[1]} width={b[2]} height={b[3]} rx={b[4] ?? 3} />;
/** Lines of text: a start, a width for each. */
const lines = (x: number, y: number, widths: readonly number[], step = 11, c = "lp-l") => widths.map((w, i) => box([x, y + i * step, w, 4, 2], c, i));
const boxes = (list: readonly Box[], c: string) => list.map((b, i) => box(b, c, i));

/** The main part is 84 to 304 across and 44 to 164 down. */
const SCENES: Record<LabScene, () => VNode> = {
  mini: () => <><g>{boxes([[92, 52, 100, 104, 6], [200, 52, 96, 104, 6]], "lp-c")}</g><g>{lines(102, 64, [60, 78, 50, 70])}</g><g>{lines(210, 64, [44, 70, 58])}</g></>,
  home: () => <><g>{box([94, 54, 84, 9, 3], "lp-t")}{box([94, 72, 202, 20, 7], "lp-c")}</g><g>{boxes([[94, 102, 44, 44, 9], [147, 102, 44, 44, 9], [200, 102, 44, 44, 9], [253, 102, 44, 44, 9]], "lp-c")}</g></>,
  list: () => <>{[0, 1, 2, 3, 4].map((i) => <g key={i}>{box([94, 54 + i * 21, 13, 13, 4], "lp-c2")}{box([114, 56 + i * 21, [92, 70, 104, 60, 84][i] ?? 80, 4, 2], "lp-l")}{box([114, 63 + i * 21, 48, 3, 1.5], "lp-s")}{box([274, 58 + i * 21, 22, 4, 2], "lp-s")}</g>)}</>,
  grid: () => <>{[0, 1, 2, 3, 4, 5].map((i) => <g key={i}>{box([94 + (i % 3) * 70, 54 + Math.floor(i / 3) * 53, 62, 45, 7], "lp-c")}{box([101 + (i % 3) * 70, 61 + Math.floor(i / 3) * 53, 14, 14, 4], "lp-c2")}{box([101 + (i % 3) * 70, 83 + Math.floor(i / 3) * 53, 36, 4, 2], "lp-l")}</g>)}</>,
  chat: () => <><g>{box([196, 52, 100, 20, 8], "lp-c2")}{lines(206, 60, [74])}</g><g>{lines(94, 84, [150, 132, 160, 88])}</g><g>{box([94, 136, 202, 22, 8], "lp-c")}{box([102, 145, 62, 4, 2], "lp-s")}</g></>,
  page: () => <><g>{box([92, 50, 206, 14, 7], "lp-c")}{box([116, 55, 80, 4, 2], "lp-s")}</g><g>{box([92, 72, 206, 34, 5], "lp-c2")}</g><g>{lines(92, 116, [120, 188, 170, 142])}</g></>,
  board: () => <>{[0, 1, 2].map((c) => <g key={c}>{box([92 + c * 70, 52, 64, 106, 6], "lp-c")}{box([99 + c * 70, 58, 26, 4, 2], "lp-l")}{Array.from({ length: 3 - c }, (_, i) => box([98 + c * 70, 68 + i * 28, 52, 23, 5], "lp-c3", i))}</g>)}</>,
  canvas: () => <><path class="lp-w" d="M146 84 C176 84 172 126 204 126 M146 84 C190 84 200 70 224 70" /><g>{boxes([[98, 66, 50, 36, 6], [222, 56, 56, 30, 6], [202, 110, 64, 36, 6]], "lp-c")}</g><g>{lines(105, 76, [32, 24])}{lines(230, 66, [36])}{lines(210, 121, [44, 30])}</g><circle class="lp-c2" cx="126" cy="136" r="15" /></>,
  code: () => <><g>{[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => box([92, 54 + i * 12, 6, 3, 1.5], "lp-s", i))}</g><g>{[[108, 60], [118, 92], [118, 74], [128, 110], [128, 66], [118, 40], [108, 22], [108, 84], [118, 120]].map(([x = 0, w = 0], i) => box([x, 54 + i * 12, w, 4, 2], i % 3 === 1 ? "lp-l2" : "lp-l", i))}</g></>,
  terminal: () => <><rect class="lp-dark" x="90" y="50" width="210" height="110" rx="6" />{[96, 130, 74, 150, 40].map((w, i) => <g key={i}>{box([100, 62 + i * 18, 5, 5, 1], "lp-d2")}{box([112, 62 + i * 18, w, 4, 2], "lp-d1")}</g>)}</>,
  week: () => <><g>{[0, 1, 2, 3, 4].map((c) => box([92 + c * 41.5, 52, 38, 106, 4], "lp-c", c))}</g><g>{boxes([[95, 68, 32, 26, 4], [136.5, 92, 32, 18, 4], [178, 62, 32, 38, 4], [219.5, 104, 32, 30, 4], [261, 76, 32, 16, 4]], "lp-c3")}</g></>,
  paper: () => <><rect class="lp-c" x="116" y="48" width="158" height="116" rx="5" /><g>{box([132, 60, 84, 8, 3], "lp-t")}{lines(132, 78, [122, 108, 126, 92, 118, 70], 12)}</g></>,
  cards: () => <><g>{boxes([[92, 52, 98, 48, 7], [198, 52, 98, 48, 7], [92, 108, 62, 50, 7], [162, 108, 62, 50, 7], [232, 108, 64, 50, 7]], "lp-c")}</g><g>{box([102, 62, 34, 9, 3], "lp-t")}{box([102, 80, 60, 4, 2], "lp-s")}{lines(208, 64, [60, 72, 48])}{box([101, 118, 24, 8, 3], "lp-t")}{box([171, 118, 24, 8, 3], "lp-t")}{box([241, 118, 24, 8, 3], "lp-t")}</g></>,
  chart: () => <><path class="lp-w" d="M94 152 H298 M94 122 H298 M94 92 H298 M94 62 H298" /><path class="lp-line" d="M94 138 L122 126 L150 130 L178 98 L206 108 L234 78 L262 86 L298 60" /></>,
  sound: () => <>{[10, 22, 40, 28, 58, 74, 48, 66, 36, 52, 26, 40, 18, 30, 12].map((h, i) => box([100 + i * 13.2, 105 - h / 2, 6, h, 3], i % 4 === 1 ? "lp-c3" : "lp-l", i))}</>,
  dial: () => <><circle class="lp-ring" cx="195" cy="104" r="42" /><path class="lp-line" d="M195 62 A42 42 0 0 1 231 125" /><g>{box([179, 98, 32, 8, 3], "lp-t")}{box([185, 112, 20, 4, 2], "lp-s")}</g></>,
};

/** Each spot has a few ways to be lit, so labs that stand side by side do not all look the same. */
const RINGS: Partial<Record<LabSpot, readonly Box[]>> = {
  sidebar: [[13, 40, 58, 46, 8], [13, 67, 58, 32, 8], [13, 40, 58, 92, 8], [13, 92, 58, 34, 8]],
  bar: [[86, 41, 216, 24, 8], [196, 41, 106, 24, 8], [86, 41, 104, 24, 8]],
  side: [[226, 44, 78, 120, 8], [212, 44, 92, 84, 8]],
  foot: [[86, 134, 216, 28, 8], [86, 128, 128, 36, 8]],
  main: [[118, 68, 152, 72, 10], [88, 47, 112, 74, 10], [190, 82, 112, 80, 10], [88, 76, 214, 48, 10]],
  all: [[5, 5, 310, 170, 13]],
};

function Spot({ spot, way }: { spot: LabSpot; way: number }) {
  const rings = RINGS[spot], ring = rings?.[way % rings.length];
  if (ring) return <g class="lp-spot">{box(ring, "lp-ringed")}</g>;
  if (spot === "palette") return <g class="lp-spot"><rect class="lp-pop" x="82" y="38" width="172" height="88" rx="10" /><rect class="lp-on" x="90" y="66" width="156" height="17" rx="5" />{box([94, 49, 70, 5, 2.5], "lp-l")}{box([98, 72, 78, 5, 2.5], "lp-at")}{lines(98, 93, [96, 62], 15)}</g>;
  if (spot === "menu") return <g class="lp-spot"><rect class="lp-pop" x="206" y="58" width="90" height="84" rx="8" /><rect class="lp-on" x="212" y="82" width="78" height="17" rx="5" />{box([220, 69, 46, 4, 2], "lp-l")}{box([220, 88, 54, 5, 2.5], "lp-at")}{lines(220, 108, [38, 50], 15)}<circle class="lp-dot" cx="280" cy="50" r="4" /></g>;
  return <g class="lp-spot"><rect class="lp-pop" x="196" y="122" width="108" height="42" rx="9" /><circle class="lp-dot" cx="212" cy="143" r="6" />{lines(226, 135, [58, 42])}</g>;
}

export function LabPicture({ scene, spot, way }: { scene: LabScene; spot: LabSpot; way: number }) {
  return (
    <svg class="lab-pic" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect class="lp-win" x="8" y="8" width="304" height="164" rx="11" />
      <path class="lp-side" d="M19 8 H76 V172 H19 A11 11 0 0 1 8 161 V19 A11 11 0 0 1 19 8 Z" />
      <g>{boxes([[18, 18, 7, 7, 3.5], [29, 18, 7, 7, 3.5], [40, 18, 7, 7, 3.5]], "lp-s")}</g>
      <g>{lines(20, 48, [38, 46, 30, 42, 34, 44], 13, "lp-s")}</g>
      <g>{box([88, 20, 46, 6, 3], "lp-l")}{boxes([[276, 19, 8, 8, 3], [290, 19, 8, 8, 3]], "lp-s")}</g>
      {SCENES[scene]()}
      <Spot spot={spot} way={way} />
    </svg>
  );
}
