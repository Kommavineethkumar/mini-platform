// @vitest-environment happy-dom
// E7: the runtime inside a generated html app (build plan §1.8). Every test evaluates the boot source
// string in a fresh happy-dom window, the way the generated page runs it.
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppHost, appBootSource, FLUSH_MS, VALUE_MAX } from "../src/core/app/runtime";
import { widgetData } from "../src/core/app/surfaces";
import { SAVE_LIMITS } from "../src/core/app/saving";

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

  it("the memory host answers past one read, so 3,000 seeded records are all there", async () => {
    const seed = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`tb:items:${String(i).padStart(4, "0")}`, { n: i }]));
    const m = boot().memory(seed);
    const first = (await m.cap("storage.kv", "getPrefix", { prefix: "tb:items:", limit: 2000 })) as { entries: unknown[] };
    const { keys } = (await m.cap("storage.kv", "list", { prefix: "tb:items:" })) as { keys: string[] };
    expect([first.entries.length, keys.length, keys[0], keys.at(-1)]).toEqual([2000, 3000, "tb:items:0000", "tb:items:2999"]);
    // A key that is not there is left out, as Mini does.
    expect(await m.cap("storage.kv", "getMany", { keys: ["tb:items:2999", "tb:items:none"] })).toEqual({ values: { "tb:items:2999": { n: 2999 } } });
  });

  it("words an app keeps past one read are read back in the preview too", async () => {
    boot().kv(mb().memory(Object.fromEntries(Array.from({ length: 2100 }, (_, i) => [`k${i}`, String(i)]))));
    const { local } = await run();
    expect([local.length, local.getItem("k2099")]).toEqual([2100, "2099"]);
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

describe("app runtime: a press before the app has started", () => {
  /** A form on a page whose saved things take `readMs` to read, and the script that hears it. */
  async function slowly(readMs: number, press: (at: { add: HTMLButtonElement; form: HTMLFormElement }) => void) {
    vi.useFakeTimers();
    const doc = win.document as unknown as Document, heard: string[] = [];
    doc.body.innerHTML = '<form id="f"><input id="who"><button id="add">Add</button></form><button id="gone">Old</button>';
    const at = { add: doc.getElementById("add") as HTMLButtonElement, form: doc.getElementById("f") as HTMLFormElement };
    boot().kv({ cap: async () => { await new Promise((r) => setTimeout(r, readMs)); return { entries: [] }; } });
    const started = mb().start(() => {
      at.form.addEventListener("submit", (e) => { e.preventDefault(); heard.push((doc.getElementById("who") as HTMLInputElement).value); });
      doc.getElementById("gone")?.addEventListener("click", () => heard.push("old"));
    });
    (doc.getElementById("who") as HTMLInputElement).value = "Acme";
    press(at);
    await vi.advanceTimersByTimeAsync(readMs + 50);
    await started;
    await vi.advanceTimersByTimeAsync(50);
    return { heard, at };
  }

  it("is made once the script is there, once however often it was pressed", async () => {
    const { heard, at } = await slowly(900, ({ add }) => { add.click(); add.click(); });
    expect(heard).toEqual(["Acme"]);
    at.add.click();
    expect(heard).toEqual(["Acme", "Acme"]);
  });

  it("is only the last one, and none when that was long ago or its button is gone", async () => {
    expect((await slowly(900, ({ add }) => { (win.document.getElementById("gone") as unknown as HTMLElement).click(); add.click(); })).heard).toEqual(["Acme"]);
    win = new Window({ url: "http://localhost:7561/" });
    expect((await slowly(11_000, ({ add }) => add.click())).heard).toEqual([]);
    win = new Window({ url: "http://localhost:7561/" });
    expect((await slowly(900, ({ add }) => { add.click(); add.remove(); })).heard).toEqual([]);
  });

  it("is not made on a button that says something else by then, or that is out of sight", async () => {
    for (const started of [(b: HTMLElement) => { b.textContent = "Stop"; }, (b: HTMLElement) => { b.setAttribute("aria-label", "Stop the clock"); }, (b: HTMLElement) => { (b.parentElement as HTMLElement).hidden = true; }, () => undefined]) {
      win = new Window({ url: "http://localhost:7561/" });
      vi.useFakeTimers();
      const doc = win.document as unknown as Document, heard: string[] = [];
      doc.body.innerHTML = '<section><button id="go">Start</button></section>';
      const go = doc.getElementById("go") as HTMLButtonElement;
      boot().kv({ cap: async () => { await new Promise((r) => setTimeout(r, 900)); return { entries: [] }; } });
      const running = mb().start(() => { started(go); go.addEventListener("click", () => heard.push(go.textContent ?? "")); });
      go.click();
      await vi.advanceTimersByTimeAsync(1_000);
      await running;
      expect(heard).toEqual(started.length ? [] : ["Start"]);
    }
  });
});

describe("app runtime: a save Mini refuses", () => {
  const notice = () => win.document.querySelector("[data-mini-saves]");
  const words = () => (notice() as unknown as { shadowRoot: { textContent: string } } | null)?.shadowRoot.textContent ?? "";

  /** A host that keeps what it is given, and refuses while `down`. */
  function refusingHost() {
    const kept: Record<string, unknown> = {};
    const state = { down: false };
    const host: AppHost = {
      cap: async (_c, op, args) => {
        if (op === "getPrefix") return { entries: [] };
        if (state.down) throw new Error("Mini could not be reached.");
        if (op === "setMany") Object.assign(kept, args.entries);
        if (op === "deleteMany") for (const k of args.keys as string[]) delete kept[k];
        return { ok: true };
      },
    };
    return { host, kept, state };
  }

  it("is sent again until Mini takes it, and the person is told meanwhile", async () => {
    vi.useFakeTimers();
    const { host, kept, state } = refusingHost();
    boot().kv(host);
    const { local } = await run();
    state.down = true;
    local.setItem("app:items", "[1]");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    expect(kept).toEqual({});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(words()).toContain("Your latest change isn't saved");
    expect(words()).toContain("it saves it by itself when Mini is back");
    state.down = false;
    await vi.advanceTimersByTimeAsync(SAVE_LIMITS.retryMax);
    expect(kept).toEqual({ "ls:app:items": "[1]" });
    expect(notice()).toBeNull();
  });

  it("goes out with the next change too, removals as well", async () => {
    vi.useFakeTimers();
    const { host, kept, state } = refusingHost();
    kept["ls:app:old"] = "x";
    boot().kv(host);
    const { local } = await run();
    local.setItem("app:old", "y");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    state.down = true;
    local.setItem("app:items", "[1]");
    local.removeItem("app:old");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    state.down = false;
    local.setItem("app:other", "2");
    await vi.advanceTimersByTimeAsync(5000);
    expect(kept).toEqual({ "ls:app:items": "[1]", "ls:app:other": "2" });
  });

  it("never puts an older value over a newer one that was saved", async () => {
    vi.useFakeTimers();
    const kept: Record<string, unknown> = {};
    let refuseFirst: (() => void) | undefined;
    let writes = 0;
    boot().kv({
      cap: (_c, op, args) => {
        if (op === "getPrefix") return Promise.resolve({ entries: [] });
        writes += 1;
        if (writes === 1) return new Promise((_ok, no) => { refuseFirst = () => no(new Error("late")); });
        Object.assign(kept, args.entries);
        return Promise.resolve({ ok: true });
      },
    });
    const { local } = await run();
    local.setItem("app:n", "1");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    local.setItem("app:n", "2");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    refuseFirst?.();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(kept).toEqual({ "ls:app:n": "2" });
  });

  it("a value over the 1 MB Mini keeps under one key is refused at once, and what was kept stays", async () => {
    vi.useFakeTimers();
    const { host, kept } = refusingHost();
    boot().kv(host);
    const { local } = await run();
    local.setItem("app:items", "[1]");
    // Quotes take two characters once stored, so this is over although the text itself is shorter than the limit.
    const big = '"'.repeat(VALUE_MAX * 0.6);
    let thrown: Error | undefined;
    try { local.setItem("app:items", big); } catch (e) { thrown = e as Error; }
    expect(thrown?.name).toBe("QuotaExceededError");
    expect(thrown?.message).toContain("mini.table");
    expect(local.getItem("app:items")).toBe("[1]");
    local.setItem("app:note", "still saved");
    await vi.advanceTimersByTimeAsync(FLUSH_MS);
    expect(kept).toEqual({ "ls:app:items": "[1]", "ls:app:note": "still saved" });
    expect(words()).toContain("more than Mini can keep in one place");
    local.setItem("app:items", "[1,2]");
    expect(notice()).toBeNull();
  });
});

describe("app runtime: a value that another open copy of the app changed", () => {
  type Host = AppHost & { kv: Map<string, unknown>; tell(keys: string[] | null): void; hold(op: string): () => void };
  /** Mini's storage under two pages. `hold` keeps the next call of that kind waiting until the answer is let go. */
  function shared(seed: Record<string, unknown> = {}): Host {
    const kv = new Map<string, unknown>(Object.entries(seed));
    const watchers: Array<(keys: string[] | null) => void> = [];
    const tell = (keys: string[] | null) => { for (const w of watchers) w(keys); };
    let held: { op: string; gate: Promise<void> } | null = null;
    return {
      kv, tell,
      hold(op) { let go = () => {}; held = { op, gate: new Promise((r) => { go = r; }) }; return go; },
      watch: (fn) => void watchers.push(fn),
      cap: async (_c, op, args) => {
        const wait = held?.op === op ? held.gate : null;
        if (wait) held = null;
        const answer = op === "getMany" ? { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, kv.get(k)])) } : null;
        if (wait) await wait;
        if (answer) return answer;
        if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(args.prefix))).map(([key, value]) => ({ key, value })) };
        if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(args.prefix))) };
        if (op === "setMany") { for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, v); tell(Object.keys(args.entries as object)); }
        if (op === "deleteMany") { for (const k of args.keys as string[]) kv.delete(k); tell(args.keys as string[]); }
        return { ok: true };
      },
    };
  }
  async function copyOf(host: AppHost) {
    const w = new Window({ url: "http://localhost:7561/" });
    new Function("window", appBootSource())(w);
    const m = (w as unknown as { __mb: Mb }).__mb;
    const heard: Array<[string | null, string | null, string | null]> = [];
    let local: Shim | undefined;
    m.kv(host);
    await m.start((l) => {
      local = l;
      w.addEventListener("storage", (e) => { const s = e as unknown as StorageEvent; heard.push([s.key, s.oldValue, s.newValue]); });
    });
    return { local: local as Shim, heard, flush: () => m.flush() };
  }
  const soon = () => new Promise((r) => setTimeout(r, 80));

  it("is there, and told with a storage event, in the other copy only", async () => {
    const host = shared({ "ls:timer": "SEO" });
    const a = await copyOf(host), b = await copyOf(host);
    a.local.setItem("timer", "Brand");
    await a.flush();
    await soon();
    expect(b.local.getItem("timer")).toBe("Brand");
    expect(b.heard).toEqual([["timer", "SEO", "Brand"]]);
    b.local.removeItem("timer");
    await b.flush();
    await soon();
    expect(a.local.getItem("timer")).toBeNull();
    expect(a.heard).toEqual([["timer", "Brand", null]]);
    expect(b.heard).toHaveLength(1);
  });

  it("never goes over a write of this copy that is still on its way, whichever way the two cross", async () => {
    const host = shared({ "ls:timer": "old" });
    const a = await copyOf(host);
    // Written here and not sent yet: the change from elsewhere waits, and this one goes last.
    a.local.setItem("timer", "mine");
    host.kv.set("ls:timer", "theirs");
    host.tell(["ls:timer"]);
    await soon();
    expect(a.local.getItem("timer")).toBe("mine");
    await a.flush();
    await soon();
    expect([a.local.getItem("timer"), host.kv.get("ls:timer"), a.heard]).toEqual(["mine", "mine", []]);
    // Read just before this copy wrote: the old answer is not taken.
    const go = host.hold("getMany");
    host.kv.set("ls:timer", "theirs again");
    host.tell(["ls:timer"]);
    await soon();
    a.local.setItem("timer", "mine again");
    await a.flush();
    go();
    await soon();
    await soon();
    expect([a.local.getItem("timer"), host.kv.get("ls:timer"), a.heard]).toEqual(["mine again", "mine again", []]);
  });

  it("is looked for in every key when some changes were missed, and the widget's own value asks for no drawing", async () => {
    const host = shared({ "ls:a": "1", "ls:b": "1", "tb:leads:x": { id: "x" } });
    const a = await copyOf(host);
    host.kv.delete("ls:a");
    host.kv.set("ls:c", "3");
    host.kv.set("ls:app:widget", "{}");
    host.tell(null);
    await soon();
    expect([a.local.getItem("a"), a.local.getItem("b"), a.local.getItem("c"), a.local.getItem("app:widget"), a.local.length]).toEqual([null, "1", "3", "{}", 3]);
    expect(a.heard.map(([k]) => k).sort()).toEqual(["a", "c"]);
  });

  it("keeps of a long widget only what Home can show, and the app reads back what it wrote", async () => {
    const host = shared({}), a = await copyOf(host);
    const items = Array.from({ length: 900 }, (_, i) => ({ title: `Request ${i}`, record: `r${i}`, table: "leads" })), points = Array.from({ length: 400 }, (_, i) => [`Day ${i}`, i]);
    const list = JSON.stringify({ items, label: "Open requests" }), chart = JSON.stringify({ points, chart: "bar" });
    const shown = async (v: string) => { a.local.setItem("app:widget", v); await a.flush(); return String(host.kv.get("ls:app:widget")); };
    for (const v of [list, chart]) {
      const kept = await shown(v);
      expect(a.local.getItem("app:widget")).toBe(v);
      expect(kept.length).toBeLessThan(2000);
      expect(widgetData(kept, "Desk")).toEqual(widgetData(v, "Desk"));
    }
    // A short one, and one that is no widget, stay as the app wrote them. So does every other key.
    const words = "not JSON ".repeat(400);
    for (const v of ['{ "value": 3 }', words]) expect(await shown(v)).toBe(v);
    a.local.setItem("all", list);
    await a.flush();
    expect(host.kv.get("ls:all")).toBe(list);
  });
});

describe("copying from an app's own code", () => {
  const copy = (text: string) => (win.navigator as unknown as { clipboard: { writeText(t: string): Promise<void> } }).clipboard.writeText(text);
  /** What stood marked when the page was asked to copy, and where. */
  function marked(ok: boolean) {
    const seen: string[] = [];
    Object.assign(win.document, { execCommand: (what: string) => { const box = win.document.querySelector("textarea[aria-hidden]") as unknown as HTMLTextAreaElement | null; seen.push(`${what} ${box?.parentElement?.tagName}: ${box?.value}`); return ok; } });
    return seen;
  }
  const clipboard = (value: unknown) => Object.defineProperty(win.navigator, "clipboard", { value, configurable: true });

  it("uses the clipboard where the page has it", async () => {
    const wrote: string[] = [], seen = marked(true);
    clipboard({ writeText: async (t: string) => void wrote.push(t) });
    boot();
    await copy("Recap");
    expect([wrote, seen]).toEqual([["Recap"], []]);
  });

  it("copies a selection where the clipboard is refused or missing, inside an open dialog too, and leaves the keyboard where it was", async () => {
    const seen = marked(true);
    clipboard({ writeText: async () => { throw new Error("NotAllowedError"); } });
    boot();
    win.document.body.innerHTML = "<button>Copy</button>";
    const button = win.document.querySelector("button");
    button?.focus();
    await copy("Recap");
    expect(win.document.activeElement).toBe(button);
    win.document.body.insertAdjacentHTML("beforeend", "<dialog open></dialog>");
    await copy("Again");
    expect(seen).toEqual(["copy BODY: Recap", "copy DIALOG: Again"]);
    expect(win.document.querySelector("textarea")).toBeNull();
    win = new Window(); const bare = marked(true); clipboard(undefined); boot();
    await copy("No clipboard");
    expect(bare).toEqual(["copy BODY: No clipboard"]);
  });

  it("still tells the app when neither way works", async () => {
    marked(false);
    clipboard({ writeText: async () => { throw new Error("NotAllowedError"); } });
    boot();
    await expect(copy("Recap")).rejects.toThrow("NotAllowedError");
  });
});
