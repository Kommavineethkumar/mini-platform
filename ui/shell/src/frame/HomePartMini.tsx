// A small drawing of each part of Home, for its row in "Arrange Home" (frame/HomeArrange.tsx): the shape the part has on the page, in
// the theme's colours. A part without a drawing of its own gets the plain list.
import type { ComponentChildren } from "preact";
import type { HomePartId } from "../state/homeParts";

const bar = (x: number, y: number, w: number, c = "hpm-ink", h = 2.5) => <rect x={x} y={y} width={w} height={h} rx={h / 2} class={c} />;
const plate = (x: number, y: number, w: number, h: number, r = 3) => <rect x={x} y={y} width={w} height={h} rx={r} class="hpm-plate" />;
const dot = (cx: number, cy: number, c: string, r = 2) => <circle cx={cx} cy={cy} r={r} class={c} />;
const rows = (lead: (y: number, i: number) => ComponentChildren, end?: (y: number, i: number) => ComponentChildren) => (
  <>{plate(6, 6, 44, 28)}{[12, 20, 28].map((y, i) => <g key={y}>{lead(y, i)}{bar(16, y - 1.2, [18, 13, 16][i] ?? 14)}{end?.(y, i)}</g>)}</>
);

const DRAW: Partial<Record<HomePartId, () => ComponentChildren>> = {
  ideas: () => <>{plate(6, 9, 20, 9, 4.5)}{plate(29, 9, 21, 9, 4.5)}{plate(6, 22, 26, 9, 4.5)}{bar(10, 12.4, 12)}{bar(33, 12.4, 13)}{bar(10, 25.4, 18, "hpm-agent")}</>,
  next: () => <>{plate(6, 10, 44, 20, 4)}{bar(11, 16, 17)}{bar(11, 21.5, 12, "hpm-soft")}<rect x="35" y="16" width="11" height="8" rx="2.5" class="hpm-accent" /></>,
  across: () => <>{plate(6, 6, 44, 28)}{bar(10, 11, 8, "hpm-soft")}{bar(21, 10, 12, "hpm-c1", 4.5)}{bar(10, 19, 8, "hpm-soft")}{bar(29, 18, 15, "hpm-c2", 4.5)}{bar(10, 27, 8, "hpm-soft")}{bar(24, 26, 9, "hpm-c3", 4.5)}<path d="M35 8v24" class="hpm-now" /></>,
  kept: () => rows((y) => <path d={`M11 ${y - 3}l.95 1.9 2.1.3-1.5 1.5.35 2.1L11 ${y + 0.8}l-1.9 1 .35-2.1-1.5-1.5 2.1-.3Z`} class="hpm-c4" />),
  now: () => rows((y, i) => dot(11, y, i ? "hpm-soft" : "hpm-warn", 2.2), (y, i) => (i ? null : bar(38, y - 2, 8, "hpm-warn", 4))),
  team: () => rows((y, i) => dot(11, y, ["hpm-c1", "hpm-c2", "hpm-c3"][i] ?? "hpm-c1", 2.8), (y, i) => bar(41, y - 1, [6, 4, 5][i] ?? 5, "hpm-soft", 2)),
  polls: () => <>{plate(6, 6, 44, 28)}{bar(11, 11, 22)}<rect x="11" y="18" width="34" height="4.5" rx="2.25" class="hpm-soft" /><rect x="11" y="18" width="23" height="4.5" rx="2.25" class="hpm-accent" /><rect x="11" y="25.5" width="34" height="4.5" rx="2.25" class="hpm-soft" /><rect x="11" y="25.5" width="11" height="4.5" rx="2.25" class="hpm-accent" /></>,
  looks: () => <>{plate(6, 6, 44, 28)}<path d="M12 12h13a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-8l-3.5 3v-3H12a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2Z" class="hpm-c2" /><path d="M33 17h11a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2h-1.5v3l-3.5-3H33a2 2 0 0 1-2-2V19a2 2 0 0 1 2-2Z" class="hpm-c4" /></>,
  goals: () => <>{plate(6, 6, 44, 28)}{[12, 24].map((y, i) => <g key={y}>{bar(11, y - 1.5, i ? 14 : 19)}<rect x="11" y={y + 3} width="34" height="3" rx="1.5" class="hpm-soft" /><rect x="11" y={y + 3} width={i ? 12 : 25} height="3" rx="1.5" class="hpm-ok" /></g>)}</>,
  projects: () => rows((y, i) => <rect x="8.5" y={y - 2.8} width="5.6" height="5.6" rx="1.6" class={["hpm-c1", "hpm-c3", "hpm-c4"][i]} />, (y, i) => bar(39, y - 1.2, [8, 5, 7][i] ?? 5, "hpm-c1", 2.5)),
  shelf: () => <>{[6, 21.5, 37].map((x, i) => <g key={x}><rect x={x} y={[12, 9, 14][i]} width="13" height={[17, 20, 15][i]} rx="2" class={["hpm-c1", "hpm-c4", "hpm-c2"][i]} /></g>)}<path d="M4 31.5h48" class="hpm-edge" /></>,
  today: () => rows((y) => bar(9, y - 1.2, 5, "hpm-accent"), undefined),
  recent: () => <>{[[6, 7], [29.5, 7], [6, 22], [29.5, 22]].map(([x = 0, y = 0], i) => <g key={i}>{plate(x, y, 20.5, 11.5, 3)}<rect x={x + 3} y={y + 3.5} width="4.5" height="4.5" rx="1.3" class={["hpm-c1", "hpm-c2", "hpm-c3", "hpm-c4"][i]} />{bar(x + 10, y + 4.6, 7.5)}</g>)}</>,
  apps: () => <>{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <rect key={i} x={7 + (i % 4) * 11} y={8 + Math.floor(i / 4) * 13} width="9" height="9" rx="2.8" class={["hpm-c1", "hpm-c2", "hpm-c3", "hpm-c4"][(i * 3 + Math.floor(i / 4)) % 4]} />)}</>,
};

export function PartMini({ id }: { id: HomePartId }) {
  return <svg class="hpm" viewBox="0 0 56 40" aria-hidden="true" focusable="false">{(DRAW[id] ?? (() => rows((y) => dot(11, y, "hpm-soft"))))()}</svg>;
}
