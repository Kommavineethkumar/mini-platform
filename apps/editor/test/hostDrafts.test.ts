import { expect, it, vi } from "vitest";
import { DraftSaver, DraftStore } from "../src/drafts";
import { baseRevision, HostDraftStore, fileDraftKey } from "../src/hostDrafts";
import { SessionStore } from "../src/session";

function host() {
  const data = new Map<string, unknown>();
  const problems: (string | null)[] = [];
  let ws = "one";
  const key = (k: string, expected?: string) => {
    if (expected !== ws) throw new Error("workspace changed");
    return `${ws}/${k}`;
  };
  const kv = {
    get: async (k: string, expected?: string) => data.get(key(k, expected)),
    set: async (k: string, v: unknown, expected?: string) => { data.set(key(k, expected), v); },
    delete: async (k: string, expected?: string) => { data.delete(key(k, expected)); },
    compareExchange: async (k: string, old: unknown, next: unknown, expected?: string): Promise<boolean | undefined> => {
      await Promise.resolve();
      const id = key(k, expected);
      if (JSON.stringify(data.get(id)) !== JSON.stringify(old)) return false;
      if (next === undefined) data.delete(id); else data.set(id, next);
      return true;
    },
  };
  const view = () => new HostDraftStore(kv, new DraftStore(null), (_ws, _path, problem) => problems.push(problem));
  return { view, data, problems, kv, switchTo: (name: string) => { ws = name; } };
}

it("checkpoints the last edit synchronously on hide and confirms it once durable, without localStorage", async () => {
  const h = host(), v = h.view(), saver = new DraftSaver(v);
  await v.load("one", "a");
  saver.schedule("one", "a", () => ({ text: "first", mtime: 1 }));
  saver.schedule("one", "a", () => ({ text: "latest", mtime: 1, external: true }));
  saver.flush();
  expect(await v.confirmed("one", "a", "latest")).toBe(true);
  const copy = await h.view().load("one", "a");
  expect(copy?.text).toBe("latest");
  expect(copy?.external).toBe(true);
  h.switchTo("two");
  expect(await h.view().load("two", "a")).toBe(null);
});

it("serializes writes and clears and refuses an obsolete view's discard", async () => {
  const h = host(), a = h.view(), b = h.view();
  await a.load("one", "x");
  a.save("one", "x", "1", 1);
  a.save("one", "x", "2", 1);
  await a.settled("one", "x");
  expect((await b.load("one", "x"))?.text).toBe("2");
  b.save("one", "x", "3", 1);
  await b.settled("one", "x");
  expect(await a.confirmed("one", "x", "2")).toBe(false);
  expect(await a.hasDraft("one", "x")).toBe(true);
  a.clear("one", "x");
  await a.settled("one", "x");
  expect(!!h.problems.at(-1)).toBe(true);
  expect((await h.view().load("one", "x"))?.text).toBe("3");
  b.save("one", "x", "4", 1);
  b.clear("one", "x");
  await b.settled("one", "x");
  expect(h.data.size).toBe(0);
});

it("never replaces an unreadable draft or writes across a workspace change", async () => {
  const h = host(), v = h.view();
  h.data.set(`one/${fileDraftKey("x")}`, "unknown format");
  await v.load("one", "x");
  v.save("one", "x", "edited", 1);
  expect(await v.confirmed("one", "x", "edited")).toBe(false);
  expect(await v.hasDraft("one", "x")).toBe(true);
  await v.load("one", "y");
  v.save("one", "y", "edited", 1);
  h.switchTo("two");
  expect(await v.confirmed("one", "y", "edited")).toBe(false);
  expect([...h.data.values()]).toEqual(["unknown format"]);
});

it("keeps the view if the host cannot confirm the draft or the session", async () => {
  const h = host(), v = h.view();
  await v.load("one", "x");
  h.kv.compareExchange = async () => undefined;
  v.save("one", "x", "cannot confirm", 1);
  expect(await v.confirmed("one", "x", "cannot confirm")).toBe(false);
  const tabs = new SessionStore(h.kv, null, { log: () => {} });
  tabs.save("one", { paths: ["x"], active: "x" });
  h.switchTo("two");
  expect(await tabs.confirmed("one")).toBe(false);
});

it("detects base content changes at identical timestamps and normalizes line endings", () => {
  expect(baseRevision("one\r\ntwo")).toBe(baseRevision("one\ntwo"));
  expect(baseRevision("one")).not.toBe(baseRevision("two"));
});

it("refuses eviction when another pane displaced the dirty file from the session", async () => {
  const h = host(), tabs = new SessionStore(h.kv), other = new SessionStore(h.kv);
  tabs.save("one", { paths: ["x"], active: "x" });
  expect(await tabs.confirmed("one", ["x"])).toBe(true);
  other.save("one", { paths: ["y"], active: "y" });
  expect(await other.confirmed("one", ["y"])).toBe(true);
  expect(await tabs.confirmed("one", ["x"])).toBe(false);
});

it("keeps a draft that could not reach Mini once it answers again, the newest text, and says so meanwhile", async () => {
  vi.useFakeTimers();
  try {
    const h = host(), away = Object.assign(new Error("away"), { code: "network_error" });
    let up = true;
    const { get, compareExchange } = h.kv;
    h.kv.get = async (k, ws) => { if (!up) throw away; return k === "mini.editor.reach" ? undefined : get(k, ws); };
    h.kv.compareExchange = async (...a) => { if (!up) throw away; return compareExchange(...a); };
    const v = h.view();
    await v.load("one", "a");
    up = false;
    v.save("one", "a", "typed on a train", 1);
    await vi.advanceTimersByTimeAsync(5_000);
    v.save("one", "a", "typed on a train, and more", 1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.problems.at(-1)).toContain("Could not save a recovery draft");
    up = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await h.view().load("one", "a"))?.text).toBe("typed on a train, and more");
    expect(h.problems.at(-1)).toBeNull();
    v.stop();
  } finally { vi.useRealTimers(); }
});

it("takes a draft that landed though its answer was lost as its own, and never another's", async () => {
  const h = host(), v = h.view();
  await v.load("one", "a");
  const { compareExchange } = h.kv;
  h.kv.compareExchange = async (...a) => { await compareExchange(...a); return false; };
  v.save("one", "a", "mine", 1);
  expect(await v.confirmed("one", "a", "mine")).toBe(true);
  h.kv.compareExchange = async () => false;
  v.save("one", "a", "mine again", 1);
  await v.settled("one", "a");
  expect(h.problems.at(-1)).toContain("Could not save a recovery draft");
});

it("goes on keeping a draft after another view of the file let its own go, and says nothing is wrong when both let go", async () => {
  const h = host(), a = h.view(), b = h.view();
  await a.load("one", "x");
  a.save("one", "x", "mine", 1);
  await a.settled("one", "x");
  await b.load("one", "x");
  b.clear("one", "x"); // it closed the file without saving, or saved it
  await b.settled("one", "x");
  a.save("one", "x", "mine, longer", 1);
  await a.settled("one", "x");
  expect(h.problems.at(-1)).toBe(null);
  expect((await h.view().load("one", "x"))?.text).toBe("mine, longer");
  await b.load("one", "x");
  b.clear("one", "x");
  a.clear("one", "x");
  await Promise.all([a.settled("one", "x"), b.settled("one", "x")]);
  expect(h.problems.filter(Boolean)).toEqual([]);
});

it("keeps the draft of a long file in parts, puts it together again, and leaves no part behind", async () => {
  const h = host(), { set } = h.kv, a = h.view();
  h.kv.set = async (k, v, ws) => { if (JSON.stringify(v).length > 1024 * 1024) throw new Error("value is larger than 1 MB"); return set(k, v, ws); };
  const swap = h.kv.compareExchange;
  h.kv.compareExchange = async (k, old, next, ws) => { if (next !== undefined && JSON.stringify(next).length > 1024 * 1024) throw new Error("value is larger than 1 MB"); return swap(k, old, next, ws); };
  const long = '{"a":"é\\n"}\n'.repeat(130_000), parts = () => [...h.data.keys()].filter((k) => k.includes("draftPart"));
  await a.load("one", "big.json");
  a.save("one", "big.json", long, 1, false, "b");
  expect(await a.confirmed("one", "big.json", long)).toBe(true);
  expect(h.problems.filter(Boolean)).toEqual([]);
  const many = parts().length;
  a.save("one", "big.json", `${long}!`, 1);
  await a.settled("one", "big.json");
  expect(parts().length).toBeLessThanOrEqual(many + 1);
  const b = h.view(), back = await b.load("one", "big.json");
  expect(back?.text === `${long}!`).toBe(true);
  // A view that is behind writes nothing over it, and takes its own parts away again.
  const c = h.view();
  c.created("one", "big.json");
  c.save("one", "big.json", `${long}?`, 1);
  await c.settled("one", "big.json");
  expect(h.problems.at(-1)).toContain("Could not save a recovery draft");
  expect((await h.view().load("one", "big.json"))?.text === `${long}!`).toBe(true);
  b.clear("one", "big.json");
  await b.settled("one", "big.json"); await new Promise((r) => setTimeout(r));
  expect([...h.data.keys()]).toEqual([]);
});

it("does not take a draft with a missing part for a shorter one", async () => {
  const h = host(), a = h.view(), long = "é\n".repeat(400_000);
  await a.load("one", "x");
  a.save("one", "x", long, 1);
  await a.settled("one", "x");
  h.data.delete([...h.data.keys()].find((k) => k.includes("draftPart")) ?? "");
  const b = h.view();
  expect(await b.load("one", "x")).toBe(null);
  expect(h.problems.at(-1)).toContain("Could not check for a previous draft");
  b.save("one", "x", "new", 1);
  await b.settled("one", "x");
  expect([...h.data.entries()].some(([, v]) => (v as { text?: string }).text === "new")).toBe(false);
});

it("never cuts a letter in two between the parts", async () => {
  const h = host(), a = h.view(), long = `x${"\u{1F600}".repeat(400_000)}`;
  await a.load("one", "x");
  a.save("one", "x", long, 1);
  expect(await a.confirmed("one", "x", long)).toBe(true);
  for (const [k, v] of h.data) if (k.includes("draftPart")) expect(new TextDecoder().decode(new TextEncoder().encode(v as string)) === v).toBe(true);
});

it("sends only the newest text after a slow write, and a draft let go of last stays gone", async () => {
  const h = host(), a = h.view(), swap = h.kv.compareExchange, sent: unknown[] = [];
  h.kv.compareExchange = async (k, old, next, ws) => { sent.push((next as { text?: string } | undefined)?.text); await new Promise((r) => setTimeout(r, 5)); return swap(k, old, next, ws); };
  await a.load("one", "x");
  for (const t of ["1", "2", "3", "4"]) a.save("one", "x", t, 1);
  expect(await a.confirmed("one", "x", "4")).toBe(true);
  expect(sent).toEqual(["1", "4"]);
  a.save("one", "x", "5", 1); a.save("one", "x", "6", 1); a.clear("one", "x");
  await a.settled("one", "x");
  expect(sent).toEqual(["1", "4", "5", undefined]);
  expect(h.data.size).toBe(0);
});
