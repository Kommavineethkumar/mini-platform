// What people in a team are called, by the portal's own list of members. An entry in a shared room carries the name its writer's Mini
// knew when it was written, so what is on screen goes by this list where it can be had. docs/design/agent-shared-chats.md
import { cleanLine, type Row } from "./shared";

export type Names = ReadonlyMap<string, string>;
const NAME_CHARS = 80, MOST = 2000;

/** Everyone the portal has a name for, or nothing when its answer is no list. */
export function namesIn(answer: unknown): Names | undefined {
  const list = (answer as { members?: unknown } | null | undefined)?.members;
  if (!Array.isArray(list)) return undefined;
  const out = new Map<string, string>();
  for (const m of list.slice(0, MOST) as (Record<string, unknown> | null)[]) {
    const name = typeof m?.name === "string" ? cleanLine(m.name, NAME_CHARS) : "";
    if (m && typeof m.userId === "string" && name) out.set(m.userId, name);
  }
  return out;
}

type Said = { by?: { id?: unknown; name?: unknown }; to?: { id?: unknown; name?: unknown } } | null;
/** The same entries with their people called what the list calls them. Someone it has no name for keeps the one in the entry. */
export function named<T>(rows: readonly Row<T>[], names: Names | undefined): readonly Row<T>[] {
  if (!names?.size) return rows;
  const right = (who: { id?: unknown; name?: unknown } | undefined) => {
    const name = typeof who?.id === "string" ? names.get(who.id) : undefined;
    return name !== undefined && name !== who?.name ? { ...who, name } : undefined;
  };
  return rows.map((row) => {
    const value = row.value as Said, by = right(value?.by), to = right(value?.to);
    return by || to ? { ...row, value: { ...value, ...(by && { by }), ...(to && { to }) } as T } : row;
  });
}

/** Every name these entries have for one person: a notice may have been named after any of them. */
export const calledIn = (rows: readonly Row[], me: string | undefined, names?: Names): string[] => {
  const own = me === undefined ? undefined : names?.get(me);
  return [...new Set([...(own === undefined ? [] : [own]), ...rows.flatMap((r) => { const { by, to } = (r.value ?? {}) as NonNullable<Said>; return [by, to].flatMap((p) => me !== undefined && p?.id === me && typeof p.name === "string" ? [p.name] : []); })])];
};
