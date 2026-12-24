// @vitest-environment happy-dom
// E7: the runtime inside a generated html app (build plan §1.8). Every test evaluates the boot source
// string in a fresh happy-dom window, the way the generated page runs it.
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppHost, appBootSource, FLUSH_MS } from "../src/core/app/runtime";

interface Shim {
  getItem(k: string): string | null;
  setItem(k: string, v: unknown): void;
  removeItem(k: string): void;
  clear(): void;
  key(i: number): string | null;
  readonly length: number;
}
type Start = (fn: (local: Shim, session: Shim, mini: Record<string, unknown>) => unknown, map?: { at: number; from: number }) => Promise<void>;
interface Mb {
  kv(host: AppHost, opts?: { notify?: boolean }): Shim;
  memory(seed?: Record<string, unknown>): AppHost & { dump(): Record<string, unknown> };
  start: Start;
  flush(): Promise<void>;
  errors: Array<{ message: string; line: number | null; trigger?: string }>;
}

let win: Window;
const mb = () => (win as unknown as { __mb: Mb }).__mb;

function boot() {
  new Function("window", appBootSource())(win);
  return mb();
}

/** A host that records every call and answers `getPrefix` with `saved`. */
function fakeHost(saved: Record<string, unknown> = {}) {
  const calls: Array<{ capability: string; op: string; args: Record<string, unknown> }> = [];
  const host: AppHost = {
    cap: vi.fn(async (capability: string, op: string, args: Record<string, unknown>) => {
      calls.push({ capability, op, args });
      if (op === "getPrefix") return { entries: Object.entries(saved).map(([key, value]) => ({ key, value })) };
      return { ok: true };
    }),
  };
  return { host, calls };
}

/** Runs `body` as the model's script and hands back what it was given. */
async function run(body?: (local: Shim, session: Shim, mini: Record<string, unknown>) => void) {
  let got: { local: Shim; session: Shim; mini: Record<string, unknown> } | undefined;
  await mb().start((local, session, mini) => {
    got = { local, session, mini };
    body?.(local, session, mini);
  });
  if (!got) throw new Error("start did not run the script");
  return got;
}

beforeEach(() => {
  win = new Window({ url: "http://localhost:7561/" });
});

afterEach(async () => {
  vi.useRealTimers();
  await win.happyDOM.close();
});

describe("app runtime: localStorage shim", () => {
  it("the preload makes exactly one getPrefix call with the ls: prefix and limit 2000", async () => {
    const { host, calls } = fakeHost();
    boot().kv(host);
    await run();
    expect(calls).toEqual([{ capability: "storage.kv", op: "getPrefix", args: { prefix: "ls:", limit: 2000 } }]);
  });

  it("getItem works synchronously after the preload, without the ls: prefix", async () => {
    const { host } = fakeHost({ "ls:app:items": '[{"id":1}]', "ls:app:n": 3, "other:x": "skip" });
    boot().kv(host);
    const { local } = await run((l) => {
      expect(l.getItem("app:items")).toBe('[{"id":1}]');
    });
    expect(local.getItem("app:n")).toBe("3");
    expect(local.getItem("other:x")).toBeNull();
    expect(local.length).toBe(2);
    expect(local.key(0)).toBe("app:items");
  });

  it("a first change goes out at once, and what follows within 300 ms in one setMany", async () => {
    vi.useFakeTimers();
    const { host, calls } = fakeHost();
    boot().kv(host);
    const { local } = await run();
    local.setItem("app:a", "1");
    await vi.advanceTimersByTimeAsync(100);
    local.setItem("app:b", 2);
    local.setItem("app:a", "3");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    const writes = calls.filter((c) => c.op !== "getPrefix");
    expect(writes.map((w) => [w.op, w.args])).toEqual([["setMany", { entries: { "ls:app:a": "1" } }], ["setMany", { entries: { "ls:app:a": "3", "ls:app:b": "2" } }]]);
  });

  it("removeItem calls deleteMany, and a set after a remove cancels it", async () => {
    vi.useFakeTimers();
    const { host, calls } = fakeHost({ "ls:app:a": "1", "ls:app:b": "2" });
    boot().kv(host);
    const { local } = await run();
    local.removeItem("app:a");
    local.removeItem("app:b");
    local.setItem("app:b", "again");
    local.removeItem("app:never-saved");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    expect(local.getItem("app:a")).toBeNull();
    expect(calls.filter((c) => c.op !== "getPrefix")).toEqual([
      { capability: "storage.kv", op: "setMany", args: { entries: { "ls:app:b": "again" } } },
      { capability: "storage.kv", op: "deleteMany", args: { keys: ["ls:app:a"] } },
    ]);
  });

  it("pagehide flushes without waiting for the timer", async () => {
    vi.useFakeTimers();
    const { host, calls } = fakeHost();
    boot().kv(host);
    const { local } = await run();
    local.setItem("app:a", "1");
    win.dispatchEvent(new win.Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.filter((c) => c.op === "setMany")).toHaveLength(1);
  });

  it("splits large writes into batches of 500", async () => {
    vi.useFakeTimers();
    const { host, calls } = fakeHost();
    boot().kv(host);
    const { local } = await run();
    for (let i = 0; i < 1200; i++) local.setItem(`app:${i}`, i);
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    const sizes = calls.filter((c) => c.op === "setMany").map((c) => Object.keys(c.args.entries as object).length);
    expect(sizes).toEqual([500, 500, 200]);
  });

  it("while what was saved cannot be read the app does not start, and starts with it once it can", async () => {
    vi.useFakeTimers();
    let away = true;
    const cap = vi.fn(async (_c: string, op: string) => {
      if (op !== "getPrefix") return { ok: true };
      if (away) throw new Error("offline");
      return { entries: [{ key: "ls:app:items", value: '["kept"]' }] };
    });
    boot().kv({ cap });
    const seen: Array<string | null> = [];
    const started = mb().start((local) => { seen.push(local.getItem("app:items")); });
    await vi.advanceTimersByTimeAsync(5000);
    expect(seen).toEqual([]);
    away = false;
    await vi.advanceTimersByTimeAsync(10_000);
    await started;
    expect(seen).toEqual(['["kept"]']);
    expect(cap.mock.calls.every(([, op]) => op === "getPrefix")).toBe(true);
  });

  it("never writes back when Mini refuses the preload, so saved data is not overwritten", async () => {
    vi.useFakeTimers();
    const cap = vi.fn(async (_c: string, op: string) => {
      if (op === "getPrefix") throw Object.assign(new Error("This app may not use storage."), { status: 403 });
      return { ok: true };
    });
    boot().kv({ cap });
    const { local } = await run();
    local.setItem("app:items", "[]");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    win.dispatchEvent(new win.Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(cap).toHaveBeenCalledTimes(1);
    expect(local.getItem("app:items")).toBe("[]");
  });

  it("reads every key of an app that keeps more than one read gives", async () => {
    const saved = Object.fromEntries(Array.from({ length: 2300 }, (_, i) => [`ls:app:${i}`, String(i)]));
    const cap = vi.fn(async (_c: string, op: string, args: Record<string, unknown>) => {
      if (op === "getPrefix") return { entries: Object.entries(saved).slice(0, 2000).map(([key, value]) => ({ key, value })) };
      if (op === "list") return { keys: Object.keys(saved) };
      if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).map((k) => [k, saved[k]])) };
      return {};
    });
    boot().kv({ cap });
    const { local } = await run();
    expect(local.length).toBe(2300);
    expect(local.getItem("app:2299")).toBe("2299");
  });

  it("keeps what is set as a property, as a browser's own storage does", async () => {
    vi.useFakeTimers();
    const { host, calls } = fakeHost({ "ls:old": "1" });
    boot().kv(host);
    const { local } = await run();
    const l = local as unknown as Record<string, unknown>;
    l.theme = 4;
    l["app:x"] = "y";
    delete l.old;
    expect([l.theme, l["app:x"], l.old, Object.keys(l), "theme" in l]).toEqual(["4", "y", undefined, ["theme", "app:x"], true]);
    l.getItem = "not this";
    expect(local.getItem("theme")).toBe("4");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    expect(calls.filter((c) => c.op !== "getPrefix").map((c) => c.args)).toEqual([{ entries: { "ls:theme": "4", "ls:app:x": "y" } }, { keys: ["ls:old"] }]);
  });

  it("sessionStorage never calls the host", async () => {
    vi.useFakeTimers();
    const { host, calls } = fakeHost();
    boot().kv(host);
    const { session } = await run((_l, s) => {
      s.setItem("app:tab", "2");
      s.removeItem("app:tab");
      s.setItem("app:tab", "3");
      s.clear();
      s.setItem("app:tab", "4");
    });
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    win.dispatchEvent(new win.Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getItem("app:tab")).toBe("4");
    expect(calls.map((c) => c.op)).toEqual(["getPrefix"]);
  });

  it("the memory host serves the preview with seeded data and no host calls", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(win, "fetch");
    const m = boot().memory({ "app:items": '[{"t":"Walk"}]' });
    mb().kv(m);
    const { local } = await run();
    expect(local.getItem("app:items")).toBe('[{"t":"Walk"}]');
    local.setItem("app:done", "1");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    expect(m.dump()).toEqual({ "app:items": '[{"t":"Walk"}]', "app:done": "1" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("start without kv() falls back to an empty in-frame store", async () => {
    boot();
    const { local } = await run();
    local.setItem("app:x", "1");
    expect(local.getItem("app:x")).toBe("1");
  });
});

describe("app runtime: start", () => {
  it("a DOMContentLoaded listener added late still runs", async () => {
    boot();
    expect(win.document.readyState).not.toBe("loading");
    const ran = vi.fn();
    await run(() => {
      win.document.addEventListener("DOMContentLoaded", ran);
      win.addEventListener("DOMContentLoaded", { handleEvent: ran });
    });
    await Promise.resolve();
    expect(ran).toHaveBeenCalledTimes(2);
  });

  it("gives the script a frozen mini with only notify, and only when asked", async () => {
    const { host, calls } = fakeHost();
    boot().kv(host, { notify: true });
    const { mini } = await run();
    expect(Object.keys(mini)).toEqual(["notify"]);
    expect(Object.isFrozen(mini)).toBe(true);
    await (mini.notify as (t: string) => Promise<void>)("Time to stretch");
    expect(calls.at(-1)).toEqual({ capability: "notify", op: "toast", args: { text: "Time to stretch" } });
  });

  it("gives an empty mini when notify was not derived", async () => {
    boot().kv(fakeHost().host);
    const { mini } = await run();
    expect(mini).toEqual({});
  });

  it("a thrown error posts app-error with the mapped line and the last clicked button", async () => {
    boot();
    const post = vi.spyOn(win, "postMessage");
    const button = win.document.createElement("button");
    button.textContent = "  Add   habit ";
    win.document.body.appendChild(button);
    button.click();
    await mb().start(
      () => {
        const err = new Error("items is not iterable");
        err.stack = "Error: items is not iterable\n    at render (about:srcdoc:42:7)\n    at about:srcdoc:50:3";
        throw err;
      },
      { at: 30, from: 12 },
    );
    const expected = { type: "app-error", message: "items is not iterable", line: 24, trigger: "Add habit" };
    expect(post).toHaveBeenCalledWith(expected, "*");
    expect(mb().errors).toEqual([{ message: expected.message, line: 24, trigger: "Add habit" }]);
  });

  it("an uncaught error event is mapped through the same line map", async () => {
    boot();
    const post = vi.spyOn(win, "postMessage");
    await mb().start(() => {}, { at: 30, from: 12 });
    win.dispatchEvent(new win.ErrorEvent("error", { message: "boom", lineno: 31 }));
    win.dispatchEvent(new win.ErrorEvent("error", { message: "boot", lineno: 5 }));
    expect(post).toHaveBeenCalledWith({ type: "app-error", message: "boom", line: 13 }, "*");
    expect(post).toHaveBeenCalledWith({ type: "app-error", message: "boot", line: null }, "*");
  });

  it("booting twice keeps the first runtime", () => {
    const first = boot();
    expect(boot()).toBe(first);
  });
});
