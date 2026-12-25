// The files and pasted tables that were open in Play, by the name a script uses for each (storage.kv `play:tables`). Their rows stay
// in memory only, so a script that is run again after Mini was closed misses them: this is how Play knows what to say then.

/** `file`: its name, or "" for a pasted table. */
export interface OpenTable { name: string; file: string }
const KEPT = 30;

export const readTables = (v: unknown): OpenTable[] =>
  (Array.isArray(v) ? v : []).filter((t): t is OpenTable => typeof t?.name === "string" && !!t.name && typeof t.file === "string").map(({ name, file }) => ({ name, file })).slice(0, KEPT);

/** The newest first, each name once. */
export const withTable = (tables: readonly OpenTable[], t: OpenTable): OpenTable[] => readTables([t, ...tables.filter((x) => x.name !== t.name)]);

/** The table a script stopped for, when its message is that the name is not defined. */
export function missing(message: string, tables: readonly OpenTable[]): OpenTable | null {
  const name = /^(\S+) is not defined\b/.exec(message)?.[1];
  return (name && tables.find((t) => t.name === name)) || null;
}

/** What happened to it and what to do. */
export const missingSaid = (t: OpenTable): string => (t.file
  ? `${t.file} was open as ${t.name}, and closed with Moldable. Open it again, then run the script.`
  : `Your pasted table was open as ${t.name}, and closed with Moldable. Copy it and paste it here again, then run the script.`);
