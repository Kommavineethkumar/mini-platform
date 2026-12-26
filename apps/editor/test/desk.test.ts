import { describe, expect, it, vi } from "vitest";
import { parseProjectDesk } from "@mini/kit";
import { Aside, ASKED_MS, type Asked, carried, countFiles, type Desk, deskOf, joined, startWith } from "../src/desk/model";
import { SessionStore, sessionKey, SESSION_WRITE_DELAY_MS, toSession } from "../src/session";

interface T { path: string; dirty?: boolean; draft?: boolean }
const tabs = (...paths: string[]): T[] => paths.map((path) => ({ path }));
const desk = (front: string | null, ...paths: string[]): Desk<T> => ({ tabs: tabs(...paths), front, owed: false });
const paths = (d?: Desk<T>) => d?.tabs.map((t) => t.path);

describe("which desk shows", () => {
  const word = (here: string | null, workspace = "w") => parseProjectDesk({ workspace, here, projects: [{ id: "p", name: "Shop", color: "#0a84ff", ids: ["a.txt"] }] });
  it("is the project's, the one outside projects, or not said for this workspace", () => {
    expect(deskOf(word("p"), "w")).toBe("p");
    expect(deskOf(word(null), "w")).toBeNull();
    expect(deskOf(word("gone"), "w")).toBeNull();
    expect(deskOf(null, "w")).toBeNull();
    expect(deskOf(word("p", "other"), "w")).toBeUndefined();
  });
  it("a project never opened here starts with the open files that are in it", () => {
    const open = toSession(["a.txt", "b.txt", "c.txt"], "b.txt", { line: 4, column: 2 });
    expect(startWith(open, new Set(["c.txt", "b.txt"]))).toEqual({ paths: ["b.txt", "c.txt"], active: "b.txt", line: 4, column: 2 });
    expect(startWith(open, new Set(["a.txt"]))).toEqual({ paths: ["a.txt"], active: null });
    expect(startWith(open, new Set(["z.txt"]))).toBeNull();
    expect(startWith(null, new Set(["a.txt"]))).toBeNull();
  });
  it("counts in words", () => expect([0, 1, 3].map(countFiles)).toEqual(["", "1 file", "3 files"]));
});

describe("the desks put aside", () => {
  it("come back in their order with the same one in front, and one not seen before is owed its files", () => {
    const aside = new Aside<T>();
    aside.put(null, desk("b", "a", "b", "c"));
    aside.put("p", { tabs: [], front: null, owed: true });
    expect(aside.get("p")).toBeUndefined();
    expect(aside.take(null)).toEqual(desk("b", "a", "b", "c"));
    expect(aside.take(null)).toEqual({ tabs: [], front: null, owed: true });
  });
  it("follow a rename in every desk, the one in front too", () => {
    const aside = new Aside<T>();
    aside.put(null, desk("src/a", "src/a", "b")); aside.put("p", desk("b", "b")); aside.put("q", desk("b", "src/a", "b"));
    expect(aside.map((t) => (t.path === "src/a" ? { ...t, path: "lib/a" } : t))).toEqual([null, "q"]);
    expect(aside.get(null)).toEqual(desk("lib/a", "lib/a", "b"));
    expect(aside.get("q")).toEqual(desk("b", "lib/a", "b"));
    expect(aside.tabs().map((t) => t.path)).toEqual(["lib/a", "b"]);
  });
  it("give up what is unsaved when their project is gone, and never the files outside projects", () => {
    const aside = new Aside<T>();
    aside.put(null, desk("a", "a")); aside.put("q", desk("c", "c"));
    aside.put("p", { tabs: [{ path: "b" }, { path: "x", dirty: true }, { path: "draft:1", draft: true }], front: "b", owed: false });
    const { kept, rest } = aside.release((id) => id === "p", (t) => !!t.dirty || !!t.draft);
    expect([kept, rest].map((l) => l.map((t) => t.path))).toEqual([["x", "draft:1"], ["b"]]);
    expect(aside.entries().map(([id]) => id)).toEqual([null, "q"]);
    aside.release(() => true, () => false);
    expect(aside.entries().map(([id]) => id)).toEqual([null]);
    expect(joined(tabs("a", "x"), kept).map((t) => t.path)).toEqual(["a", "x", "draft:1"]);
  });
});

describe("a file asked for as the project changes", () => {
  const asked = (o: Partial<Asked> = {}): Asked => ({ path: "f", at: 1_000, was: false, front: "a", ...o });
  it("goes along, in front, and the desk left is as it was before", () => {
    const { from, to } = carried(desk("f", "a", "b", "f"), desk("c", "c"), asked(), 1_200);
    expect([paths(from), from.front, paths(to), to.front]).toEqual([["a", "b"], "a", ["c", "f"], "f"]);
  });
  it("stays open where it already was, and is not opened twice", () => {
    const { from, to } = carried(desk("f", "a", "f"), desk("c", "f", "c"), asked({ was: true }), 1_200);
    expect([paths(from), from.front, paths(to), to.front]).toEqual([["a", "f"], "a", ["f", "c"], "f"]);
  });
  it("stays when it was asked for a while ago, or was closed again", () => {
    const a = desk("f", "a", "f"), b = desk("c", "c");
    expect(carried(a, b, asked(), 1_001 + ASKED_MS)).toEqual({ from: a, to: b });
    expect(carried(desk("a", "a"), b, asked(), 1_100).to).toEqual(b);
    expect(carried(a, b, null, 1_100)).toEqual({ from: a, to: b });
  });
});

describe("what is stored for each desk", () => {
  const host = { now: "w" };
  const kvOf = () => {
    const data = new Map<string, unknown>();
    const check = (ws?: string) => { if (ws !== host.now) throw new Error("workspace changed"); };
    return { data, get: vi.fn(async (k: string, ws?: string) => { check(ws); return data.get(k); }), set: vi.fn(async (k: string, v: unknown, ws?: string) => { check(ws); data.set(k, v); }), delete: vi.fn(async (k: string, ws?: string) => { check(ws); data.delete(k); }) };
  };
  const one = { paths: ["a.txt"], active: "a.txt" }, two = { paths: ["b.txt"], active: "b.txt" };
  const quiet = { log: () => {} };

  it("outside projects: the key, the shape and the calls are the ones there always were", async () => {
    host.now = "w";
    const kv = kvOf(), store = new SessionStore(kv, null, quiet);
    expect(sessionKey("a b:c")).toBe("mini.editor.open.v1:a%20b%3Ac");
    store.save("w", one); store.flush(); await store.confirmed("w");
    store.save("w", null); store.flush(); await store.confirmed("w");
    expect(await store.load("w")).toBeNull();
    expect(kv.set.mock.calls).toEqual([[sessionKey("w"), { paths: ["a.txt"], active: "a.txt" }, "w"]]);
    expect(kv.delete.mock.calls).toEqual([[sessionKey("w"), "w"]]);
    expect(kv.get.mock.calls).toEqual([[sessionKey("w"), "w"]]);
  });
  it("two desks saved in one breath each land under their own key", async () => {
    vi.useFakeTimers();
    try {
      host.now = "w";
      const kv = kvOf(), store = new SessionStore(kv, null, quiet);
      store.save("w", one); store.save("w", two, "p"); store.save("w", one, "w:p");
      await vi.advanceTimersByTimeAsync(SESSION_WRITE_DELAY_MS);
      expect([...kv.data]).toEqual([["mini.editor.open.v1:w", one], ["mini.editor.open.v1:w:p", two], ["mini.editor.open.v1:w:w%3Ap", one]]);
      expect(await store.load("w", true, "p")).toEqual(two);
      expect(await store.confirmed("w", ["b.txt"], "p")).toBe(true);
      expect(await store.confirmed("w", ["b.txt"])).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("a project whose files were all closed is told from one never opened", async () => {
    host.now = "w";
    const kv = kvOf(), store = new SessionStore(kv, null, quiet);
    expect(await store.load("w", true, "p")).toBeNull();
    store.save("w", null, "p"); store.flush();
    expect(await store.load("w", true, "p")).toEqual({ paths: [], active: null });
    expect(kv.delete).not.toHaveBeenCalled();
  });
  it("is refused after a workspace switch, and one desk's failure is not the other's", async () => {
    host.now = "w";
    const kv = kvOf(), store = new SessionStore(kv, null, quiet);
    store.save("w", two, "p");
    host.now = "x";
    store.flush();
    expect(await store.confirmed("w", [], "p")).toBe(false);
    expect(kv.data.size).toBe(0);
    host.now = "w";
    store.save("w", one);
    expect(await store.confirmed("w", ["a.txt"])).toBe(true);
  });
});
