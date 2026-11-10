import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { isFileChanged, parseHosts, resetFile, revive, setFile, toggleCapability, toggleSurface } from "../src/core/edit";
import { Store, type KvLike } from "../src/core/persist";

const memoryKv = (): KvLike & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return { data, get: async (k) => data.get(k), set: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); } };
};

describe("drafts are kept", () => {
  it("opens on the first blueprint with nothing stored, with no permission needed", async () => {
    const s = new Store(null);
    const d = await s.open();
    expect(d.blueprint).toBe("focus");
    expect(s.durable).toBe(false);
  });
  it("comes back to the blueprint and the edits the person left", async () => {
    const kv = memoryKv();
    const a = new Store(kv);
    let d = await a.open();
    d = setFile(d, "view", "// mine");
    d = { ...d, name: "Mine" };
    await a.save(d);
    expect((await new Store(kv).open()).files.view).toBe("// mine");
    // another blueprint keeps its own draft
    const q = await a.load("quick");
    expect(q.name).toBe("Quick commands");
    await a.save({ ...q, name: "Snips" });
    expect((await new Store(kv).open()).blueprint).toBe("quick");
    expect((await new Store(kv).load("focus")).name).toBe("Mine");
  });
  it("falls back to memory when storage refuses", async () => {
    const bad: KvLike = { get: async () => { throw new Error("denied"); }, set: async () => { throw new Error("denied"); } };
    const s = new Store(bad);
    const d = await s.open();
    expect(d.blueprint).toBe("focus");
    expect(s.durable).toBe(false);
    await s.save({ ...d, name: "Kept in memory" });
    expect((await s.load("focus")).name).toBe("Kept in memory");
  });
  it("can discard a draft", async () => {
    const kv = memoryKv();
    const s = new Store(kv);
    await s.save({ ...draftOf("watch"), name: "Changed" });
    expect((await s.discard("watch")).name).toBe("Watchdog");
    expect((await new Store(kv).load("watch")).name).toBe("Watchdog");
  });
});

describe("a draft from storage that is old or damaged still opens", () => {
  it("fills in what is missing from the blueprint", () => {
    const d = revive({ blueprint: "watch", name: "Mine", files: { view: "x" }, surfaces: ["main", "nope", "widget"], capabilities: [{ id: "storage.kv" }, 5, null] }, "focus");
    expect(d).toMatchObject({ blueprint: "watch", name: "Mine", id: "com.acme.watchdog" });
    expect(d.files.view).toBe("x");
    expect(d.files.worker).toContain("watch.check.v1");
    expect(d.surfaces).toEqual(["main"]); // widget is not offered by this blueprint
    expect(d.capabilities).toEqual([{ id: "storage.kv", reason: "" }]);
    expect(revive("garbage", "quick").blueprint).toBe("quick");
    expect(revive(null, "nope").blueprint).toBe("focus");
  });
});

describe("edits", () => {
  it("keep surfaces in a fixed order", () => {
    let d = draftOf("focus");
    d = toggleSurface(toggleSurface(d, "skill", true), "widget", false);
    expect(d.surfaces).toEqual(["main", "skill"]);
    expect(toggleSurface(d, "main", true)).toBe(d);
  });
  it("add and remove capabilities once", () => {
    const d = toggleCapability(draftOf("focus"), "model", true);
    expect(toggleCapability(d, "model", true)).toBe(d);
    expect(toggleCapability(d, "model", false).capabilities.map((c) => c.id)).toEqual(["storage.kv", "notify"]);
  });
  it("track and reset changed files", () => {
    const d = setFile(draftOf("focus"), "styles", "a{}");
    expect(isFileChanged(d, "styles")).toBe(true);
    expect(isFileChanged(d, "view")).toBe(false);
    expect(isFileChanged(resetFile(d, "styles"), "styles")).toBe(false);
  });
  it("read a host list from free text", () => {
    expect(parseHosts("A.com, b.com  c.com\nA.com")).toEqual(["a.com", "b.com", "c.com"]);
    expect(parseHosts("")).toEqual([]);
  });
});
