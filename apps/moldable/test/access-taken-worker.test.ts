import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { FOLDER_CAP, heardIn, WORD_KEY } from "../src/accessTaken";
import { FolderGate, passWord, workerWorkspace } from "../src/folderGate";
import type { Store, Workspace } from "../src/services";
import { listFiles } from "../src/workspace";
import worker from "../src/worker";

const refusal = () => Object.assign(new Error("Moldable has not been allowed to use host.fs."), { code: "capability_not_granted" });
const at = (h: number, m: number) => new Date(2026, 11, 13, h, m).getTime();
const FILES: Record<string, string> = { "README.md": "# Title\n", "src/a.ts": "export const a = 1;\n" };

/** An in-memory storage.kv, the store the page and the worker share, counting each write. */
function memoryStore() {
  const kv = new Map<string, unknown>();
  const writes: string[] = [];
  const store: Store = {
    get: async <T>(key: string) => kv.get(key) as T | undefined,
    set: async (key, value) => { writes.push(`set:${key}`); kv.set(key, value); },
    delete: async (key) => { writes.push(`delete:${key}`); kv.delete(key); },
    list: async (prefix) => [...kv.keys()].filter((k) => k.startsWith(prefix)),
  };
  return { kv, store, writes };
}

/** A workspace that counts every call reaching the host; `refuse` makes the host refuse for want of a grant. */
function hostWorkspace() {
  const calls: string[] = [];
  const answer = { refuse: false };
  const ws: Workspace = {
    available: true,
    list: async (dir) => {
      calls.push(`list:${dir}`);
      if (answer.refuse) throw refusal();
      return dir ? [] : Object.keys(FILES).filter((p) => !p.includes("/")).map((name) => ({ name, kind: "file" as const, size: 1 }));
    },
    read: async (path) => {
      calls.push(`read:${path}`);
      if (answer.refuse) throw refusal();
      const text = FILES[path];
      if (text === undefined) throw new Error(`no such file: ${path}`);
      return text;
    },
    git: async () => { calls.push("git"); return { code: 0, stdout: "", stderr: "" }; },
  };
  return { ws, calls, answer };
}

/** The page: its gate, passing the word on into `store`, as host.ts builds it. */
function page(store: Store, now = () => at(15, 32)) {
  const where = { workspace: "local:one" };
  const word = passWord(store, () => !gate.closed);
  let told: Promise<unknown> = Promise.resolve();
  const gate: FolderGate<unknown> = new FolderGate<unknown>({ context: () => where.workspace, same: (a, b) => a === b, now, tell: (w) => { told = word.tell(w); } });
  /** Waits for what the page passed on to be written. */
  const settle = () => told;
  return { gate, word, where, settle };
}

/** A worker call's ctx over the same storage.kv and a host.fs that counts what it is asked. */
function workerCtx(kv: Map<string, unknown>, workspace = "local:one", answer = { refuse: false }) {
  const calls: string[] = [];
  const ctx = {
    log: () => {}, settings: {}, actor: { kind: "agent" }, context: { workspace },
    async cap(c: string, op: string, a: { key?: string; prefix?: string; path?: string; value?: unknown }) {
      if (c === "storage.kv") {
        if (op === "get") return { value: kv.get(String(a.key)) ?? null };
        if (op === "set") { kv.set(String(a.key), a.value); return {}; }
        if (op === "delete") { kv.delete(String(a.key)); return {}; }
        return { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
      }
      calls.push(`${c}.${op}`);
      if (c === "host.fs" && answer.refuse) throw refusal();
      if (c === "host.fs" && op === "list") return { entries: Object.keys(FILES).filter((p) => !p.includes("/")).map((name) => ({ name, kind: "file", size: 1 })) };
      if (c === "host.fs" && op === "read") return { content: FILES[String(a.path).split("/").slice(1).join("/")] };
      throw new Error(`unexpected ${c}.${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}

describe("the page passes the word on to the worker", () => {
  it("keeps the word only while the folder is taken: when and where, nothing more", async () => {
    const { kv, store, writes } = memoryStore();
    const { gate, settle } = page(store);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    await settle();
    expect(kv.get(WORD_KEY)).toEqual({ at: at(15, 32), workspace: "local:one" });
    gate.access({ lost: [], back: [FOLDER_CAP] });
    await settle();
    expect(kv.has(WORD_KEY)).toBe(false);
    expect([...kv.keys()]).toEqual([]);
    expect(writes).toEqual([`set:${WORD_KEY}`, `delete:${WORD_KEY}`]);
  });

  it("passes on nothing for another area or for a refusal with no word", async () => {
    const { kv, store, writes } = memoryStore();
    const { gate, settle } = page(store);
    gate.access({ lost: ["storage.kv"], back: [] });
    const host = hostWorkspace();
    host.answer.refuse = true;
    await expect(gate.guard(host.ws).read("README.md")).rejects.toThrow("Moldable is not allowed to read your workspace folder.");
    expect(gate.taken?.by).toBe("refusal");
    await settle();
    expect(kv.size).toBe(0);
    expect(writes).toEqual([]);
  });

  it("ends the word when a look the person caused finds the folder allowed again", async () => {
    const { kv, store } = memoryStore();
    const { gate, settle } = page(store);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    expect(await gate.lookAgain(async () => [])).toBe("open");
    await settle();
    expect(kv.has(WORD_KEY)).toBe(false);
  });

  it("forgets a word left from a page closed while taken, once the folder reads in that workspace", async () => {
    const { kv, store } = memoryStore();
    kv.set(WORD_KEY, { at: at(9, 5), workspace: "local:two" });
    const { gate, word } = page(store);
    await word.forget("local:one");
    expect(kv.has(WORD_KEY)).toBe(true);
    await word.forget("local:two");
    expect(kv.has(WORD_KEY)).toBe(false);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    await word.forget("local:one");
    expect(heardIn(kv.get(WORD_KEY), "local:one")).toBe(true);
  });
});

describe("the worker hears the word", () => {
  it("taken in its workspace and still refused, every read fails at once in the page's words, the host asked once", async () => {
    const { store } = memoryStore();
    await store.set(WORD_KEY, { at: at(15, 32), workspace: "local:one" });
    const host = hostWorkspace();
    host.answer.refuse = true;
    const ws = await workerWorkspace(host.ws, store, "local:one");
    await expect(ws.read("README.md")).rejects.toThrow("README.md was not read: Moldable can no longer read your workspace folder. It can be read once access comes back.");
    await expect(ws.list("src")).rejects.toThrow("The folder src was not listed: Moldable can no longer read your workspace folder.");
    await expect(listFiles(ws)).rejects.toThrow("The workspace folder was not listed: Moldable can no longer read your workspace folder.");
    expect((await ws.git(["log"])).code).toBe(0);
    expect(host.calls).toEqual(["list:", "git"]);
  });

  it("asks as before with no word, a word from another workspace, or a word it cannot read", async () => {
    const { store } = memoryStore();
    const host = hostWorkspace();
    expect(await (await workerWorkspace(host.ws, store, "local:one")).read("README.md")).toBe("# Title\n");
    await store.set(WORD_KEY, { at: at(15, 32), workspace: "local:two" });
    expect(await (await workerWorkspace(host.ws, store, "local:one")).read("README.md")).toBe("# Title\n");
    await store.set(WORD_KEY, "taken");
    expect(await (await workerWorkspace(host.ws, store, "local:two")).read("README.md")).toBe("# Title\n");
    const broken: Store = { ...store, get: async () => { throw new Error("busy"); } };
    const ws = await workerWorkspace(host.ws, broken, "local:one");
    host.answer.refuse = true;
    await expect(ws.read("a.ts")).rejects.toThrow("Moldable is not allowed to read the workspace folder, so a.ts was not read.");
    expect(host.calls).toEqual(["read:README.md", "read:README.md", "read:README.md", "read:a.ts"]);
  });

  it("an agent's action started while taken learns it at start, and reads again once it is put back", async () => {
    const { kv, store } = memoryStore();
    const { gate, settle } = page(store);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    await settle();

    const taken = workerCtx(kv, "local:one", { refuse: true });
    const r = await worker["moldable.eval.v1"]({ source: "await fs.read('README.md')" }, taken.ctx);
    expect(r.ok).toBe(false);
    expect(r.error?.message).toBe("README.md was not read: Moldable can no longer read your workspace folder. It can be read once access comes back.");
    const files = await worker["moldable.eval.v1"]({ source: "await fs.files()" }, taken.ctx);
    expect(files.error?.message).toContain("The workspace folder was not listed");
    // Each action asks the host once whether it is still taken, and nothing more.
    expect(taken.calls).toEqual(["host.fs.list", "host.fs.list"]);
    expect(kv.has(WORD_KEY)).toBe(true);

    gate.access({ lost: [], back: [FOLDER_CAP] });
    await settle();
    const back = workerCtx(kv);
    expect((await worker["moldable.eval.v1"]({ source: "await fs.read('README.md')" }, back.ctx)).value).toBe('"# Title\\n"');
    expect(back.calls).toEqual(["host.fs.read"]);
  });

  it("a worker in another workspace is not held by the word", async () => {
    const { kv, store } = memoryStore();
    const { gate, settle } = page(store);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    await settle();
    const other = workerCtx(kv, "local:two");
    expect((await worker["moldable.eval.v1"]({ source: "(await fs.files()).length" }, other.ctx)).value).toBe("1");
    expect(other.calls).toEqual(["host.fs.list"]);
  });
});

describe("the worker sees the word end mid-action, and checks a stale word once", () => {
  const taken = async (store: Store) => { await store.set(WORD_KEY, { at: at(15, 32), workspace: "local:one" }); };

  it("refused, it stops asking for the rest of the action; put back mid-action, the next read goes to the host", async () => {
    const { kv, store } = memoryStore();
    const { gate, settle } = page(store);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    await settle();
    const host = hostWorkspace();
    host.answer.refuse = true;
    const ws = await workerWorkspace(host.ws, store, "local:one");
    const line = "README.md was not read: Moldable can no longer read your workspace folder. It can be read once access comes back.";
    await expect(ws.read("README.md")).rejects.toThrow(line);
    await expect(ws.read("README.md")).rejects.toThrow(line);
    await expect(listFiles(ws)).rejects.toThrow("The workspace folder was not listed: Moldable can no longer read your workspace folder.");
    expect(host.calls).toEqual(["list:"]);
    expect(kv.has(WORD_KEY)).toBe(true);

    gate.access({ lost: [], back: [FOLDER_CAP] });
    await settle();
    host.answer.refuse = false;
    expect(await ws.read("README.md")).toBe("# Title\n");
    expect(host.calls).toEqual(["list:", "read:README.md"]);
  });

  it("a key that cannot be read mid-action changes nothing and asks nothing more", async () => {
    const { store } = memoryStore();
    await taken(store);
    const host = hostWorkspace();
    host.answer.refuse = true;
    let broken = false;
    const flaky: Store = { ...store, get: async <T>(key: string) => { if (broken) throw new Error("busy"); return store.get<T>(key); } };
    const ws = await workerWorkspace(host.ws, flaky, "local:one");
    await expect(ws.read("README.md")).rejects.toThrow("README.md was not read");
    broken = true;
    await expect(ws.read("src/a.ts")).rejects.toThrow("src/a.ts was not read");
    expect(host.calls).toEqual(["list:"]);
  });

  it("a word left with no window open: the host allows it, so the word is removed and reads go on", async () => {
    const { kv, store, writes } = memoryStore();
    await taken(store);
    const host = hostWorkspace();
    const ws = await workerWorkspace(host.ws, store, "local:one");
    expect(await ws.read("README.md")).toBe("# Title\n");
    expect(kv.has(WORD_KEY)).toBe(false);
    expect(writes).toEqual([`set:${WORD_KEY}`, `delete:${WORD_KEY}`]);
    expect((await listFiles(ws)).files.map((f) => f.path)).toEqual(["README.md"]);
    expect(host.calls).toEqual(["list:", "read:README.md", "list:"]);
  });

  it("reads at once ask the host only once, and a refusal from the host later still reads in plain words", async () => {
    const { kv, store } = memoryStore();
    await taken(store);
    const host = hostWorkspace();
    host.answer.refuse = true;
    const ws = await workerWorkspace(host.ws, store, "local:one");
    const all = await Promise.allSettled([ws.read("README.md"), ws.read("src/a.ts"), ws.list("src")]);
    expect(all.map((r) => r.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(host.calls).toEqual(["list:"]);
    expect(kv.has(WORD_KEY)).toBe(true);

    // A word moved to another workspace mid-action: this action asks as before, and a refusal reads in plain words.
    await store.set(WORD_KEY, { at: at(16, 0), workspace: "local:two" });
    await expect(ws.read("a.ts")).rejects.toThrow("Moldable is not allowed to read the workspace folder, so a.ts was not read.");
    expect(host.calls).toEqual(["list:", "read:a.ts"]);
  });

  it("does not remove a newer word the page kept while it asked", async () => {
    const { kv, store } = memoryStore();
    await taken(store);
    const host = hostWorkspace();
    const ws = await workerWorkspace({ ...host.ws, list: async (dir) => {
      await store.set(WORD_KEY, { at: at(15, 50), workspace: "local:one" });
      return host.ws.list(dir);
    } }, store, "local:one");
    await ws.read("README.md");
    expect(kv.get(WORD_KEY)).toEqual({ at: at(15, 50), workspace: "local:one" });
  });

  it("an agent's action with a stale word reads the folder and removes the word; the next action asks nothing extra", async () => {
    const { kv, store } = memoryStore();
    await taken(store);
    const first = workerCtx(kv);
    expect((await worker["moldable.eval.v1"]({ source: "await fs.read('README.md')" }, first.ctx)).value).toBe('"# Title\\n"');
    expect(first.calls).toEqual(["host.fs.list", "host.fs.read"]);
    expect(kv.has(WORD_KEY)).toBe(false);
    const next = workerCtx(kv);
    expect((await worker["moldable.eval.v1"]({ source: "await fs.read('README.md')" }, next.ctx)).value).toBe('"# Title\\n"');
    expect(next.calls).toEqual(["host.fs.read"]);
  });
});
