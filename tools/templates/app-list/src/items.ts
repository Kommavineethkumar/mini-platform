// What an item is, and every rule about it. No imports, so the worker, the view and the tests share one copy.
// Start here to make the app yours: add a field to `Item`, read it in `cleanItem`, then show it in src/main.tsx.

export interface Item {
  id: string;
  title: string;
  note: string;
  done: boolean;
  createdAt: number;
}

export const MAX_TITLE = 200;
export const MAX_NOTE = 4000;

/** Reads stored or received data as an item, or returns null. Data from an older version of the app comes through here too. */
export function cleanItem(raw: unknown): Item | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !/^[a-z0-9]{1,40}$/.test(r.id) || typeof r.title !== "string") return null;
  const title = r.title.trim().slice(0, MAX_TITLE);
  if (!title) return null;
  return {
    id: r.id,
    title,
    note: typeof r.note === "string" ? r.note.trim().slice(0, MAX_NOTE) : "",
    done: r.done === true,
    createdAt: typeof r.createdAt === "number" && Number.isFinite(r.createdAt) ? r.createdAt : 0,
  };
}

/** The words a person, or an agent, sees when a title does not fit. */
export function titleProblem(title: unknown): string | null {
  const t = typeof title === "string" ? title.trim() : "";
  if (!t) return "Give the item a title.";
  if (t.length > MAX_TITLE) return `A title can have up to ${MAX_TITLE} characters.`;
  return null;
}

/** Open items first, then the newest. */
export function inOrder(items: Item[]): Item[] {
  return [...items].sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

/** The items that hold every word of `query`, in the title or the note. */
export function matching(items: Item[], query: string): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((it) => {
    const text = `${it.title} ${it.note}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
