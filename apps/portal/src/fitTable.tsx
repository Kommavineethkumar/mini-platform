// Tables that fit a narrow pane. A kit table of five columns scrolls sideways under about 600 px and hides its last ones, which
// are the state and the button. `useNarrow` says when a page is that narrow, for a page that words its own narrow rows, and
// `FitTable` does it for a plain table: the name and the columns marked "keep" stay, the rest go under the name with their titles.
import type { ComponentChildren } from "preact";
import { Table } from "@mini/kit";
import { useWidth } from "./kitx";

/** Below this many pixels the columns of a usual table no longer fit side by side. */
export const NARROW_PX = 600;

/** The box to measure, whether it is narrow, and its width (0 until it has been measured, which is not narrow). */
export function useNarrow(at = NARROW_PX): [(el: HTMLDivElement | null) => void, boolean, number] {
  const [box, width] = useWidth<HTMLDivElement>();
  return [box, width > 0 && width < at, width];
}

export interface FitColumn<T> {
  key: string; title: ComponentChildren; width?: number; align?: "left" | "right" | "center"; render: (row: T) => ComponentChildren;
  /** In a narrow pane: "keep" stays a column (the state, the one button), "bare" goes under the name without its title. The rest goes under it with one. */
  narrow?: "keep" | "bare";
  /** This row has nothing here (the wide table draws a dash), so no line is spent on it under the name. */
  blank?: (row: T) => boolean;
}

const empty = (v: ComponentChildren): boolean => v === null || v === undefined || v === "" || v === false;

/** The first column names the row and always stays, with all the width the kept ones leave. A value that is empty takes no line under it. */
export function FitTable<T>({ label, columns, rows, at, compact }: { label: string; columns: FitColumn<T>[]; rows: T[]; /** Narrower than this many pixels, when three short columns still fit under the usual 600. */ at?: number; compact?: boolean }) {
  const [box, narrow] = useNarrow(at);
  const [first, ...others] = columns;
  const under = others.filter((c) => c.narrow !== "keep");
  const shown = narrow && first ? [{ ...first, width: undefined, render: (row: T) => <div class="portal-cell">{first.render(row)}
    <dl class="portal-fit">{under.map((c) => {
      const value = c.blank?.(row) ? null : c.render(row);
      return empty(value) ? null : <div key={c.key}><dt class={c.narrow === "bare" ? "sr-only" : "muted"}>{c.title}</dt><dd>{value}</dd></div>;
    })}</dl></div> }, ...others.filter((c) => c.narrow === "keep")] : columns;
  return <div ref={box} style={{ minWidth: 0 }}><Table label={label} rows={rows} columns={shown} compact={compact} /></div>;
}
