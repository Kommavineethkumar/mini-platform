// Two or three words about a row that has no name of its own: "paid · total 41.5". Pure.
import type { DbCell, DbTable } from "@mini/types";
import { lookOf, show } from "./cells";
import { nameColumns } from "./links";

/** The first two short values that are neither its key, nor its name, nor a way to another row. `leads`: whether a column is one. */
export function aboutOf(table: DbTable | undefined, columns: readonly string[], row: readonly DbCell[], leads: (column: string) => boolean): string {
  const names = new Set(nameColumns(columns)), said: string[] = [];
  columns.forEach((name, i) => {
    const column = table?.columns.find((c) => c.name === name) ?? { name, type: "" }, cell = row[i] ?? null;
    if (said.length === 2 || cell === null || names.has(i) || ("key" in column && column.key) || leads(name)) return;
    const look = lookOf(column, [cell]), text = show(cell, look);
    // A number without its name says nothing, nor does "Yes", nor the size of a picture.
    if (look.is !== "yesno" && !text.tone && text.text.length <= 32) said.push(look.is === "number" ? `${name} ${text.text}` : text.text);
  });
  return said.join(" · ");
}
