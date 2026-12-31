// The person's views when Moldable is open in more than one place, or an agent writes one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Session, type Tool } from "../src/core/session";
import { keepTools, listTools } from "../src/tools";
import type { Services, Store } from "../src/services";

/** One storage for several windows: each hears of every change, its own as well, a moment later, as Mini tells them. */
function shared() {
  const data = new Map<string, unknown>(), hear = new Set<(key?: string) => void>();
  const say = (key: string) => setTimeout(() => { for (const f of hear) f(key); }, 0);
  const store: Store = {
    get: async <T>(k: string) => structuredClone(data.get(k)) as T | undefined,
    set: async (k, v) => { data.set(k, structuredClone(v)); say(k); },
    delete: async (k) => { data.delete(k); say(k); },
    list: async (p) => [...data.keys()].filter((k) => k.startsWith(p)),
  };
  const onStored: NonNullable<Services["onStored"]> = (f) => { hear.add(f); return () => { hear.delete(f); }; };
  return { data, store, onStored };
}
const offs: (() => void)[] = [];
afterEach(() => { for (const off of offs.splice(0)) off(); });
async function open(s: ReturnType<typeof shared>): Promise<Session> {
  const session = new Session();
  await session.loadTools(await listTools(s.store));
  offs.push(keepTools(session, s.store, s.onStored));
  return session;
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 2)); };
const view = (title: string, says: string) => `defineView({ title: ${JSON.stringify(title)}, when: (v) => Array.isArray(v), build: () => text(${JSON.stringify(says)}) })`;
const tool = (id: string, title: string, says: string): Tool => ({ id, title, source: view(title, says), enabled: true });
const stored = (s: ReturnType<typeof shared>, id: string) => s.data.get(`tool:${id}`) as Tool | undefined;
const seen = async (session: Session, title: string) => { const v = session.views.viewsFor([1]).find((x) => x.title === title); return v ? (await v.build([1]) as { text: string }).text : undefined; };

describe("views the device could not keep", () => {
  it("are said to be, stay here, and are written by themselves or on Try again, with a delete too", async () => {
    vi.useFakeTimers();
    const s = shared(), set = s.store.set, del = s.store.delete, says: string[][] = [];
    const wait = (ms = 20) => vi.advanceTimersByTimeAsync(ms);
    s.data.set("tool:old", tool("old", "Old", "o"));
    const session = new Session();
    await session.loadTools(await listTools(s.store));
    const kept = keepTools(session, s.store, s.onStored);
    offs.push(kept, () => vi.useRealTimers());
    kept.onUnsaved((l) => { says.push(l); });
    const refuse = () => { s.store.set = s.store.delete = async () => { throw new Error("The disk is full"); }; }, take = () => { s.store.set = set; s.store.delete = del; };
    refuse();
    await session.saveTool(tool("count", "Count", "mine"));
    await wait();
    expect(says.at(-1)).toEqual(["Count"]);
    // A word that storage changed does not take the unsaved one away.
    for (const id of ["count", "old"]) s.data.set(`tool:${id}`, tool(id, "Theirs", "theirs"));
    await set("tool:count", tool("count", "Count", "theirs"));
    await wait();
    expect(session.listTools().find((t) => t.id === "count")?.source).toContain('"mine"');
    take();
    await wait(5000);
    expect(stored(s, "count")?.source).toContain('"mine"');
    expect(says.at(-1)).toEqual([]);
    refuse();
    session.removeTool("old");
    await wait();
    expect(says.at(-1)).toHaveLength(1);
    take();
    kept.again();
    await wait();
    expect(s.data.has("tool:old")).toBe(false);
    expect(says.at(-1)).toEqual([]);
  });
});

describe("views in two windows", () => {
  it("a view changed in one is changed in the other, which does not write its older copy back", async () => {
    const s = shared();
    s.data.set("tool:count", tool("count", "Count", "old"));
    const a = await open(s), b = await open(s);
    await b.saveTool(tool("count", "Count", "new"));
    await settle();
    expect(await seen(a, "Count")).toBe("new");
    // Turned off and on again in the first window: before, that put the old script back.
    await a.setToolEnabled("count", false);
    await a.setToolEnabled("count", true);
    await settle();
    expect(stored(s, "count")?.source).toContain('"new"');
    expect(await seen(b, "Count")).toBe("new");
  });

  it("one made or deleted in the other window, or by an agent, comes and goes here", async () => {
    const s = shared(), a = await open(s), b = await open(s);
    await b.run(view("Rows", "from b"));
    await settle();
    expect(await seen(a, "Rows")).toBe("from b");
    b.removeTool("rows");
    await settle();
    expect(a.listTools()).toEqual([]);
    expect(stored(s, "rows")).toBeUndefined();
  });

  it("a view's own save, which Mini gives back with its fields in another order, does not start it again", async () => {
    const s = shared(), get = s.store.get, a = await open(s);
    s.store.get = async <T>(k: string) => { const v = await get<Record<string, unknown>>(k); return (v && Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))) as T | undefined; };
    let told = 0;
    await a.run(view("Rows", "mine"));
    const made = a.views.list().find((d) => d.title === "Rows");
    a.onToolsChange(() => { told++; });
    await settle();
    expect(a.views.list().find((d) => d.title === "Rows")).toBe(made);
    expect(told).toBe(0);
  });

  it("a view that is off after an error keeps saying why in both, and nothing goes back and forth", async () => {
    const s = shared(), a = await open(s), b = await open(s);
    let writes = 0;
    const set = s.store.set;
    s.store.set = async (k, v) => { writes++; return set(k, v); };
    await a.saveTool({ id: "bad", title: "Bad", source: "nope()", enabled: true });
    await settle(); await settle();
    for (const w of [a, b]) expect(w.listTools()).toEqual([expect.objectContaining({ enabled: false, error: expect.stringContaining("nope") })]);
    expect(writes).toBeLessThanOrEqual(3);
    const now = writes;
    await settle();
    expect(writes).toBe(now);
  });
});
