// "Change it by pointing" (docs/design/mini-vision/settings.html#point): "instead of the whole Settings window, only that part's
// settings open". A part's panel (frame/layoutEdit/PointOverlay.tsx) opens Settings on one row and names the part in the route
// (`part`, `partName`, `partAt`, frame/layoutEdit/point.ts `openSetting`). Settings then lists only the rows the part registry gives
// that part, across sections, until the person asks for all of them. Pure: it reads the route and the registry, and opens nothing.
import { partFor } from "../../frame/layoutEdit/partRegistry";
import { rowResolves } from "../../frame/layoutEdit/partRows";

/** One row of a part, as the filter lists it. */
export interface PartFilterRow { section: string; row: string; title: string }

/** The part Settings was opened from, and its rows. */
export interface PartFilter {
  /** The part's region id (`data-mini-region`). */
  region: string;
  /** The part's name as its panel showed it ("Pane header · Notes"). */
  name: string;
  rows: PartFilterRow[];
  /** When the panel opened it, so the same part opened again shows its rows again. */
  at: number;
}

/** The longest name the filter shows; a longer one is cut, as the panel's tag would be. */
export const PART_NAME_MAX = 60;

/**
 * The filter a Settings route asks for, or null. Only a part the registry knows, with at least one row Settings can open, gives
 * one; a name that is missing, blank or not text falls back to the registry's own name for the part.
 */
export function partFilterFrom(params: Record<string, unknown> | undefined): PartFilter | null {
  const region = params?.part;
  if (typeof region !== "string" || !region) return null;
  const part = partFor(region);
  if (!part) return null;
  const rows = part.settings.filter((s) => rowResolves(s.section, s.row)).map(({ section, row, title }) => ({ section, row, title }));
  if (!rows.length) return null;
  const raw = typeof params?.partName === "string" ? params.partName.replace(/\s+/g, " ").trim() : "";
  const name = raw ? (raw.length > PART_NAME_MAX ? `${raw.slice(0, PART_NAME_MAX - 1)}…` : raw) : part.name;
  const at = typeof params?.partAt === "number" && Number.isFinite(params.partAt) ? params.partAt : 0;
  return { region, name, rows, at };
}

/** The row the filter marks as open: the one the route names in this section, else the first row in this section, else none. */
export function currentPartRow(f: PartFilter, section: string, row: string | undefined): string | undefined {
  const here = f.rows.filter((r) => r.section === section);
  return (here.find((r) => r.row === row) ?? here[0])?.row;
}

/** What the filter says, once, as it appears. */
export function partFilterSays(f: PartFilter): string {
  return `Showing only the ${f.rows.length === 1 ? "setting" : `${f.rows.length} settings`} for ${f.name}.`;
}
