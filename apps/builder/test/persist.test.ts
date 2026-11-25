// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { isFileChanged, parseHosts, resetFile, revive, setFile, toggleCapability, toggleSurface } from "../src/core/edit";
import { Store, type KvLike } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement | undefined;
afterEach(() => {
  if (root) {
    render(null, root);
    root.remove();
    root = undefined;
  }
});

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
    expect((await new Store(kv).open()).name).toBe("Watchdog");
  });

  it("keeps dirty session edits ahead of stale KV and recovers on a later smaller save", async () => {
    const data = new Map<string, unknown>();
    const MAX_CHARS = 12_000;
    const kv: KvLike = {
      get: async (k) => data.get(k),
      set: async (k, v) => {
        const serialized = JSON.stringify(v);
        if (serialized.length > MAX_CHARS) throw new Error("value too large");
        data.set(k, JSON.parse(serialized));
      },
    };
    const s = new Store(kv);
    const base = await s.open();
    await s.save({ ...base, name: "Saved" });
    expect(s.durable).toBe(true);
    expect(s.persistenceError).toBeNull();

    const oversized = setFile({ ...base, name: "Too big" }, "view", "x".repeat(MAX_CHARS));
    await s.save(oversized);
    expect(s.durable).toBe(false);
    expect(s.persistenceError).toContain("value too large");
    // Session reads must prefer the dirty in-memory draft, not the stale KV value.
    expect((await s.open()).name).toBe("Too big");
    expect((await s.load("focus")).name).toBe("Too big");
    expect((await s.project("legacy:focus")).name).toBe("Too big");
    expect((await s.projects()).find((p) => p.id === "legacy:focus")?.name).toBe("Too big");
    // Durable KV still holds the last valid write rather than a half-updated pointer.
    expect((await new Store(kv).open()).name).toBe("Saved");

    // A later smaller save retries KV, persists, and restores durability.
    const smaller = setFile({ ...base, name: "Recovered" }, "view", "// small");
    await s.save(smaller);
    expect(s.durable).toBe(true);
    expect(s.persistenceError).toBeNull();
    expect((await new Store(kv).open()).name).toBe("Recovered");
    expect((await new Store(kv).load("focus")).files.view).toBe("// small");
  });

  it("flushes earlier dirty drafts after a transient storage outage recovers", async () => {
    const data = new Map<string, unknown>();
    let offline = false;
    const kv: KvLike = {
      get: async (k) => {
        if (offline) throw new Error("storage offline");
        return data.get(k);
      },
      set: async (k, v) => {
        if (offline) throw new Error("storage offline");
        data.set(k, JSON.parse(JSON.stringify(v)));
      },
    };
    const s = new Store(kv);
    const a = await s.create("Project A");
    const aId = a.projectId ?? "";
    expect(aId).not.toBe("");
    expect(s.durable).toBe(true);

    offline = true;
    await s.save({ ...a, description: "Edited offline" });
    const b = await s.create("Project B");
    const bId = b.projectId ?? "";
    expect(bId).not.toBe("");
    expect(s.durable).toBe(false);
    expect(s.persistenceError).toContain("storage offline");
    expect((await s.project(aId)).description).toBe("Edited offline");
    expect((await s.project(bId)).name).toBe("Project B");
    expect((await s.projects()).map((p) => p.name)).toEqual(["Project A", "Project B"]);

    offline = false;
    // Saving B once storage returns also flushes A and the full project index.
    await s.save({ ...b, description: "Saved online" });
    expect(s.durable).toBe(true);
    expect(s.persistenceError).toBeNull();

    const reloaded = new Store(kv);
    expect((await reloaded.projects()).map((p) => p.name)).toEqual(["Project A", "Project B"]);
    expect((await reloaded.project(aId)).description).toBe("Edited offline");
    expect((await reloaded.project(bId)).description).toBe("Saved online");
  });

  it("retains existing projects when the index cannot be read but drafts can be written", async () => {
    const kv = memoryKv();
    const existing = await new Store(kv).create("Existing project");
    let indexUnavailable = true;
    const store = new Store({
      ...kv,
      get: async (key) => {
        if (indexUnavailable && key === "builder:projects:v2") throw new Error("index unavailable");
        return kv.get(key);
      },
    });

    const added = await store.create("New project");
    expect(store.durable).toBe(false);
    expect((await store.projects()).map((project) => project.name)).toContain("New project");
    expect((await new Store(kv).projects()).map((project) => project.id)).toEqual([existing.projectId]);

    indexUnavailable = false;
    await store.save(added);
    expect(store.durable).toBe(true);
    expect((await new Store(kv).projects()).map((project) => project.id)).toEqual([existing.projectId, added.projectId]);
  });

  it("keeps durability false while one project stays oversized even after another project saves", async () => {
    const data = new Map<string, unknown>();
    const MAX_CHARS = 12_000;
    const kv: KvLike = {
      get: async (k) => data.get(k),
      set: async (k, v) => {
        const serialized = JSON.stringify(v);
        if (serialized.length > MAX_CHARS) throw new Error("quota exceeded");
        data.set(k, JSON.parse(serialized));
      },
    };
    const s = new Store(kv);
    const a = await s.create("Alpha");
    const aId = a.projectId ?? "";
    await s.save(setFile({ ...a, description: "Huge" }, "view", "x".repeat(MAX_CHARS)));
    expect(s.durable).toBe(false);

    const b = await s.create("Beta");
    const bId = b.projectId ?? "";
    // Beta persisted cleanly to KV, but Alpha still has unpersisted session edits.
    expect(s.durable).toBe(false);
    expect(s.persistenceError).toContain("quota exceeded");
    expect((await s.project(aId)).description).toBe("Huge");
    expect((await new Store(kv).open()).name).toBe("Beta");
    expect((await new Store(kv).project(bId)).name).toBe("Beta");

    // Shrinking Alpha finishes flushing everything and restores durability.
    await s.save(setFile({ ...a, description: "Trimmed" }, "view", "// ok"));
    expect(s.durable).toBe(true);
    expect(s.persistenceError).toBeNull();
    expect((await new Store(kv).project(aId)).description).toBe("Trimmed");
  });

  it("serializes out-of-order saves, reads, and discard", async () => {
    const data = new Map<string, unknown>();
    let releaseFirst!: () => void;
    let blockFirst = true;
    const kv: KvLike = {
      get: async (k) => data.get(k),
      set: async (k, v) => {
        if (blockFirst && k.startsWith("project:")) {
          blockFirst = false;
          await new Promise<void>((r) => { releaseFirst = r; });
        }
        data.set(k, JSON.parse(JSON.stringify(v)));
      },
    };
    const s = new Store(kv);
    const base = draftOf("focus");
    const first = s.save({ ...base, name: "First" });
    const second = s.save({ ...base, name: "Second" });
    const readWhilePending = s.open();
    await new Promise((r) => setTimeout(r, 10));
    releaseFirst();
    await Promise.all([first, second]);
    expect((await readWhilePending).name).toBe("Second");
    expect((await new Store(kv).open()).name).toBe("Second");
  });
});

describe("App surfaces storage failure reactively and clears it on recovery", () => {
  it("shows the persistence warning after a failed autosave and hides it after a smaller save succeeds", async () => {
    const data = new Map<string, unknown>();
    const MAX_CHARS = 12_000;
    const kv: KvLike = {
      get: async (k) => data.get(k),
      set: async (k, v) => {
        const serialized = JSON.stringify(v);
        if (serialized.length > MAX_CHARS) throw new Error("draft exceeds storage limit");
        data.set(k, JSON.parse(serialized));
      },
    };
    const store = new Store(kv);
    const container = document.createElement("div");
    root = container;
    document.body.append(container);
    const host: Host = {
      store,
      fs: null,
      fsState: Promise.resolve("standalone"),
      theme: () => "light",
      onTheme: () => {},
      setTitle: () => {},
    };
    await act(async () => { render(h(App, { initial: draftOf("focus"), host }), container); });
    expect(container.querySelector(".strip")).toBeNull();

    const codeBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Code / Advanced");
    if (!(codeBtn instanceof HTMLButtonElement)) throw new Error("missing code button");
    await act(async () => { codeBtn.click(); });
    const editor = container.querySelector("textarea.code");
    expect(editor).toBeInstanceOf(HTMLTextAreaElement);
    if (!(editor instanceof HTMLTextAreaElement)) throw new Error("missing code editor");

    await act(async () => {
      editor.value = "x".repeat(MAX_CHARS);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
    expect(store.durable).toBe(false);
    expect(container.querySelector(".strip")?.textContent).toContain("draft exceeds storage limit");

    await act(async () => {
      editor.value = "// fits again";
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
    expect(store.durable).toBe(true);
    expect(container.querySelector(".strip")).toBeNull();
    expect((await new Store(kv).open()).files.view).toBe("// fits again");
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
