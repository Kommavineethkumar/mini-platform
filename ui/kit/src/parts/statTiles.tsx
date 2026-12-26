// StatTiles: a few numbers side by side, each with its name, and what it is measured against. Capital drew them three times
// (`kpis`) and Agent twice (`bsx-metrics`, `crew-stats`). The kit's `Stat` stays the one bare number; this is the row of them, as a
// <dl>, so a screen reader hears each number with its name.
//
//   value   what is counted. null says that there is none yet: a dash to look at, "No value yet" to hear.
//   of      the whole it is part of, quieter, on the same line ("of 5").
//   note    a line under it: a comparison, a range. `trend` puts an arrow before it, so up and down are not told by colour, and
//           `good` says whether that way is the wanted one (a cost that goes up is not). Without `good` it stays plain.
//   points  the values that led here, oldest first, as a small line: for the shape of it only, a screen reader skips it.
//   loading the tiles in their size, with nothing in them, so the page does not move when the numbers come.
import type { ComponentChildren, JSX } from "preact";
import { Icon, Skeleton } from "../components";
import type { IconName } from "../icons";
import "./statTiles.css";

export interface StatTile {
  key: string;
  label: string;
  value: ComponentChildren | null;
  of?: string;
  note?: ComponentChildren;
  trend?: "up" | "down" | "same";
  good?: boolean;
  points?: readonly number[];
  icon?: IconName;
  /** What is said when `value` is null. */
  none?: string;
  /** The value is words, not a figure ("Evening"): it may wrap in balance. */
  words?: boolean;
  attrs?: Omit<JSX.HTMLAttributes<HTMLDivElement>, "class"> & Record<`data-${string}`, unknown> & { class?: string };
}

const W = 96, H = 24, PAD = 3;
/** The line through `points` in a box of 96 by 24, and where it ends; null with fewer than two numbers. */
export function sparkLine(points: readonly number[]): { d: string; x: number; y: number } | null {
  const all = points.filter(Number.isFinite);
  if (all.length < 2) return null;
  const low = Math.min(...all), span = Math.max(...all) - low;
  const at = all.map((v, i) => [PAD + (i * (W - 2 * PAD)) / (all.length - 1), span ? H - PAD - ((v - low) / span) * (H - 2 * PAD) : H / 2] as const);
  const [x, y] = at[at.length - 1];
  return { d: at.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)} ${b.toFixed(1)}`).join(""), x, y };
}

const WAY: Record<NonNullable<StatTile["trend"]>, IconName> = { up: "up", down: "down", same: "minus" };
const SAID: Record<NonNullable<StatTile["trend"]>, string> = { up: "Up: ", down: "Down: ", same: "" };

export function StatTiles({ label, tiles, loading, class: extra }: { label: string; tiles: readonly StatTile[]; loading?: number | boolean; class?: string }) {
  const cls = `mini-stats${extra ? ` ${extra}` : ""}`;
  if (loading && !tiles.length) return (
    <div class={cls} role="status" aria-label={`Loading ${label}`} data-count={loading === true ? 3 : loading}>
      {Array.from({ length: loading === true ? 3 : loading }, (_, i) => <div key={i} class="mini-stat" aria-hidden="true"><Skeleton width="55%" /><Skeleton width="35%" height={22} /></div>)}
    </div>
  );
  if (!tiles.length) return null;
  return (
    <dl class={cls} aria-label={label} aria-busy={loading ? "true" : undefined} data-count={tiles.length}>
      {tiles.map((t) => {
        const line = t.points && sparkLine(t.points);
        const { class: own, ...attrs } = t.attrs ?? {};
        return (
          <div key={t.key} {...attrs} class={`mini-stat${own ? ` ${own}` : ""}`}>
            <dt class="mini-stat-l">{t.icon && <Icon name={t.icon} size={13} />}<span>{t.label}</span></dt>
            <dd class="mini-stat-v" data-words={t.words ? "" : undefined}>
              {t.value === null ? <><span aria-hidden="true">–</span><span class="sr-only">{t.none ?? "No value yet"}</span></> : t.value}
              {t.of && t.value !== null && <span class="mini-stat-of"> {t.of}</span>}
            </dd>
            {t.note && (
              <dd class="mini-stat-n" data-good={t.good === undefined || t.trend === "same" ? undefined : String(t.good)}>
                {t.trend && <><Icon name={WAY[t.trend]} size={11} /><span class="sr-only">{SAID[t.trend]}</span></>}<span>{t.note}</span>
              </dd>
            )}
            {line && (
              <dd class="mini-stat-line" aria-hidden="true">
                <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMinYMid meet" focusable="false" aria-hidden="true"><path d={line.d} /><circle cx={line.x} cy={line.y} r="2.5" /></svg>
              </dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}
