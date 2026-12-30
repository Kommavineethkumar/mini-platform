// Saved tools in storage.kv, one key per tool: the UI and the Agent worker both write, so each writes only what it changed.
import { canonicalJson } from "@mini/types/layoutBundle";
import type { Session, Tool } from "./core/session";
import type { Services, Store } from "./services";
import { readPrefix } from "./store";

const key = (id: string) => `tool:${id}`;

/** The host gives a value back with its fields in an order of its own: the same view all the same. */
const same = (a: Tool | undefined, b: Tool | undefined): boolean => canonicalJson(a) === canonicalJson(b);

const usable = (t: Tool | undefined): t is Tool => typeof t?.id === "string" && typeof t.title === "string" && typeof t.source === "string";

/** The tools, by title. One that cannot be read is left out and stays as it is stored: it must not cost the others. */
export async function listTools(store: Store): Promise<Tool[]> {
  const tools = (await readPrefix<Tool>(store, "tool:")).filter(usable);
  return tools.sort((a, b) => a.title.localeCompare(b.title));
}

/** Writes the tools that differ between `before` and `after`, and deletes the ones that are gone. */
export async function syncTools(store: Store, before: Tool[], after: Tool[]): Promise<void> {
  const old = new Map(before.map((t) => [t.id, t]));
  const keep = new Set(after.map((t) => t.id));
  await Promise.all([
    ...after.filter((t) => !same(old.get(t.id), t)).map((t) => store.set(key(t.id), t)),
    ...before.filter((t) => !keep.has(t.id)).map((t) => store.delete(key(t.id))),
  ]);
}

/**
 * Keeps the session's tools and the stored ones the same: what is changed here is written, and what another window or an agent changes
 * comes in here. Without the second a window would write its older copy of a tool over the newer one, as soon as it turned it off.
 */
export function keepTools(session: Session, store: Store, onStored?: Services["onStored"]): () => void {
  let saved = session.listTools();
  /** Tools with a write of ours on its way, and those that someone else may have changed meanwhile. */
  const writing = new Map<string, number>(), late = new Set<string>(), reads = new Map<string, number>();
  const off = session.onToolsChange(() => {
    const was = saved, now = session.listTools(), old = new Map(was.map((t) => [t.id, t]));
    saved = now;
    const ids = new Set([...now.filter((t) => !same(old.get(t.id), t)), ...was.filter((t) => !now.some((n) => n.id === t.id))].map((t) => t.id));
    if (!ids.size) return;
    for (const id of ids) writing.set(id, (writing.get(id) ?? 0) + 1);
    void syncTools(store, was, now).catch(() => { /* it stays as it is here, and is written with its next change */ }).finally(() => {
      for (const id of ids) {
        const left = (writing.get(id) ?? 1) - 1;
        if (left) writing.set(id, left); else { writing.delete(id); if (late.delete(id)) void read(id); }
      }
    });
  });
  const read = async (id: string) => {
    if (writing.has(id)) { late.add(id); return; }
    const mine = (reads.get(id) ?? 0) + 1;
    reads.set(id, mine);
    let tool: Tool | undefined;
    try { tool = (await store.get<Tool>(key(id))) ?? undefined; } catch { return; }
    if (reads.get(id) !== mine || writing.has(id) || (tool && !usable(tool))) return;
    const here = saved.find((t) => t.id === id);
    if (same(here, tool)) return;
    // Known before it is taken in, so that taking it in writes nothing.
    saved = tool ? (here ? saved.map((t) => (t.id === id ? tool : t)) : [...saved, tool]) : saved.filter((t) => t.id !== id);
    await session.adoptTool(id, tool);
  };
  const all = async () => {
    try { for (const id of new Set([...(await store.list("tool:")).map((k) => k.slice(5)), ...saved.map((t) => t.id)])) await read(id); } catch { /* the next word reads again */ }
  };
  const unfollow = onStored?.((k) => { if (k === undefined) void all(); else if (k.startsWith("tool:") && k.length > 5) void read(k.slice(5)); });
  return () => { off(); unfollow?.(); };
}
