// Saved tools in storage.kv, one key per tool: the UI and the Agent worker both write, so each writes only what it changed.
import type { Tool } from "./core/session";
import type { Store } from "./services";

const key = (id: string) => `tool:${id}`;

export async function listTools(store: Store): Promise<Tool[]> {
  const tools = await Promise.all((await store.list("tool:")).map((k) => store.get<Tool>(k)));
  return tools.filter((t): t is Tool => !!t).sort((a, b) => a.title.localeCompare(b.title));
}

/** Writes the tools that differ between `before` and `after`, and deletes the ones that are gone. */
export async function syncTools(store: Store, before: Tool[], after: Tool[]): Promise<void> {
  const old = new Map(before.map((t) => [t.id, JSON.stringify(t)]));
  const keep = new Set(after.map((t) => t.id));
  await Promise.all([
    ...after.filter((t) => old.get(t.id) !== JSON.stringify(t)).map((t) => store.set(key(t.id), t)),
    ...before.filter((t) => !keep.has(t.id)).map((t) => store.delete(key(t.id))),
  ]);
}
