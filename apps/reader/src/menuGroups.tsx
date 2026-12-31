// The Labs rows of Reader's More menu. A few stand in it as they always did; with many switched on the menu was over twenty rows, so then
// they wait under names (the kit's MenuGroup: one open at a time, the last one open again next time; a group of one row is that row).
import type { ComponentChildren } from "preact";
import { MenuGroup, useMenuGroups } from "@mini/kit";

/** More of these rows than this wait in their groups. */
export const ROWS_FLAT = 5;
export interface RowGroup { id: string; label: string; icon: string; /** Rows, or what stands for none (`null`, `false`). */ rows: readonly ComponentChildren[] }

const real = (g: RowGroup) => g.rows.filter((r) => r !== null && r !== undefined && r !== false && r !== "");
/** Whether so many rows are here that they stand in their groups. */
export const inGroups = (groups: readonly RowGroup[]): boolean => groups.reduce((n, g) => n + real(g).length, 0) > ROWS_FLAT;

export function RowGroups({ groups }: { groups: readonly RowGroup[] }) {
  const open = useMenuGroups("reader-more"), grouped = inGroups(groups);
  return <>{groups.map((g) => { const rows = real(g); return rows.length > 0 && <MenuGroup key={g.id} id={g.id} label={g.label} icon={g.icon} groups={open} flat={!grouped || rows.length === 1}>{rows}</MenuGroup>; })}</>;
}
