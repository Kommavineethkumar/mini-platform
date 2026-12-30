// The person's snippets in storage: two Terminals on screen, a list that could not be read, a save that was refused.
import { describe, expect, it, vi } from "vitest";
import { SNIPPETS_KEY, SnippetStore } from "../src/snippetStore";
import type { Snippet } from "../src/profiles";

const s = (id: string, text = `run ${id}`): Snippet => ({ id, name: id, text, run: false });
/** One storage, as the panes and windows of one Mini share it. */
function storage(rows: unknown) {
  const kv = { rows, down: false, full: false,
    get: async (key: string) => { expect(key).toBe(SNIPPETS_KEY); if (kv.down) throw new Error("offline"); return structuredClone(kv.rows); },
    set: async (_key: string, v: unknown) => { if (kv.full) throw new Error("no room"); kv.rows = structuredClone(v); },
  };
  return kv;
}
const names = (rows: unknown) => (rows as Snippet[]).map((x) => x.id);
function view(kv: ReturnType<typeof storage>) {
  const seen: string[][] = [], failed = vi.fn();
  return { store: new SnippetStore(kv, (list) => seen.push(names(list)), failed), seen, failed };
}

describe("snippets in storage", () => {
  it("a snippet saved before the others were read does not take their place", async () => {
    const kv = storage([s("a"), s("b")]), { store, seen } = view(kv);
    kv.down = true;
    await store.read();
    kv.down = false;
    expect(await store.save([s("new")])).toBe(true);
    expect(names(kv.rows)).toEqual(["new", "a", "b"]);
    expect(seen.at(-1)).toEqual(["new", "a", "b"]);
  });

  it("what another Terminal added, changed or deleted meanwhile stays so", async () => {
    const kv = storage([s("a"), s("b"), s("c")]), one = view(kv), two = view(kv);
    await one.store.read(); await two.store.read();
    await two.store.save([s("a"), s("b", "changed there"), s("two")]); // c deleted, b changed, one added
    expect(await one.store.save([s("a", "changed here"), s("b"), s("c"), s("one")])).toBe(true);
    expect(kv.rows).toEqual([s("a", "changed here"), s("b", "changed there"), s("one"), s("two")]);
  });

  it("two quick deletes are both kept", async () => {
    const kv = storage([s("a"), s("b"), s("c")]), { store } = view(kv);
    await store.read();
    await Promise.all([store.save([s("b"), s("c")]), store.save([s("c")])]);
    expect(names(kv.rows)).toEqual(["c"]);
  });

  it("a refused save says so and shows what is really kept", async () => {
    const kv = storage([s("a")]), { store, seen, failed } = view(kv);
    await store.read();
    kv.full = true;
    expect(await store.save([s("a"), s("b")])).toBe(false);
    expect(failed).toHaveBeenCalledWith("Your snippets could not be saved. Try again.");
    expect(seen.at(-1)).toEqual(["a"]);
    kv.full = false; kv.rows = { v: 2 };
    expect(await store.save([s("a"), s("b")])).toBe(false);
    expect(failed.mock.calls.at(-1)?.[0]).toContain("Your snippets could not be read. Nothing was changed");
    expect(kv.rows).toEqual({ v: 2 });
  });
});
