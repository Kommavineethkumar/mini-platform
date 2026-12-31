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

/** How long until a view that could not be written is written again. */
const AGAIN_MS = 5000;
/** Called, it stops. `onUnsaved` says the names of the views whose last change is not on this device, now and when that changes; `again` tries at once. */
export type KeptTools = (() => void) & { again(): void; onUnsaved(f: (titles: string[]) => void): () => void };

/**
 * Keeps the session's tools and the stored ones the same: what is changed here is written, and what another window or an agent changes
 * comes in here. Without the second a window would write its older copy of a tool over the newer one, as soon as it turned it off.
 */
export function keepTools(session: Session, store: Store, onStored?: Services["onStored"]): KeptTools {
  let saved = session.listTools();
  /** Tools with a write of ours on its way, and those that someone else may have changed meanwhile. */
  const writing = new Map<string, number>(), late = new Set<string>(), reads = new Map<string, number>();
  /** Views whose last change could not be written or deleted, by id, with the name to say. They stay as they are here. */
  const failed = new Map<string, string>(), told = new Set<(titles: string[]) => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tell = () => { for (const f of told) f([...failed.values()]); };
  /** One view as it is here now: written, or deleted when it is gone. */
  const write = async (id: string, title: string) => {
    writing.set(id, (writing.get(id) ?? 0) + 1);
    const now = saved.find((t) => t.id === id);
    let ok = true;
    try { await (now ? store.set(key(id), now) : store.delete(key(id))); } catch { ok = false; }
    const left = (writing.get(id) ?? 1) - 1;
    if (left) { writing.set(id, left); return; } // the later write says how it went
    writing.delete(id);
    if (ok) { if (failed.delete(id)) tell(); }
    else {
      if (failed.get(id) !== title) { failed.set(id, title); tell(); }
      clearTimeout(timer);
      if (!ended) timer = setTimeout(again, AGAIN_MS);
    }
    if (late.delete(id)) void read(id);
  };
  let ended = false;
  const again = () => { clearTimeout(timer); for (const [id, title] of [...failed]) void write(id, title); };
  const off = session.onToolsChange(() => {
    const was = saved, now = session.listTools(), old = new Map(was.map((t) => [t.id, t]));
    saved = now;
    for (const t of [...now.filter((x) => !same(old.get(x.id), x)), ...was.filter((x) => !now.some((n) => n.id === x.id))]) void write(t.id, t.title);
  });
  const read = async (id: string) => {
    if (failed.has(id)) return; // what is here is newer, and not written yet
    if (writing.has(id)) { late.add(id); return; }
    const mine = (reads.get(id) ?? 0) + 1;
    reads.set(id, mine);
    let tool: Tool | undefined;
    try { tool = (await store.get<Tool>(key(id))) ?? undefined; } catch { return; }
    if (reads.get(id) !== mine || writing.has(id) || failed.has(id) || (tool && !usable(tool))) return;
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
  return Object.assign(() => { ended = true; clearTimeout(timer); off(); unfollow?.(); }, {
    again, onUnsaved: (f: (titles: string[]) => void) => { told.add(f); f([...failed.values()]); return () => { told.delete(f); }; },
  });
}
