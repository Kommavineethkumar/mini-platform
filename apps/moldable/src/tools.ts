// Saved tools in storage.kv, one key per tool: the UI and the Agent worker both write, so each writes only what it changed.
import type { Tool } from "./core/session";
import type { Store } from "./services";
import { readPrefix } from "./store";

const key = (id: string) => `tool:${id}`;

/** The tools, by title. One that cannot be read is left out and stays as it is stored: it must not cost the others. */
export async function listTools(store: Store): Promise<Tool[]> {
  const tools = (await readPrefix<Tool>(store, "tool:")).filter((t) => typeof t.id === "string" && typeof t.title === "string" && typeof t.source === "string");
  return tools.sort((a, b) => a.title.localeCompare(b.title));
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
