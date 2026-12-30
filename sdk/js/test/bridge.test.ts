import { afterEach, describe, expect, it, vi } from "vitest";
import { Bridge, HELLO_RETRY_GAPS_MS } from "../src/bridge";
import { createMini } from "../src/mini";
import { INIT, fakeRoot, makeFetch, makeShell, tick } from "./harness";

const shells: ReturnType<typeof makeShell>[] = [];
afterEach(() => { shells.splice(0).forEach((s) => s.close()); });
const shellOf = (o?: Parameters<typeof makeShell>[0]) => { const s = makeShell(o); shells.push(s); return s; };

describe("bridge handshake", () => {
  it("posts hello, resolves with the validated init", async () => {
    const s = shellOf();
    const init = await new Bridge(s.bridge).handshake(500);
    // No completion capability unless the caller says so (`mini.ready` does, when the app has a consumer).
    expect(s.fromApp[0]).toEqual({ mini: 1, type: "hello", doc: expect.stringMatching(/^[A-Za-z0-9]{8,64}$/) });
    expect(init.app).toEqual(INIT.app);
    expect(init.view.params).toEqual({ a: 1 });
  });

  it("ignores init from anything that is not the parent window, and non-bridge noise", async () => {
    const s = shellOf({ autoInit: false });
    const p = new Bridge(s.bridge).handshake(300);
    s.stranger({ mini: 1, type: "init", ...INIT });
    s.send({ hello: "world" } as never);
    s.send({ type: "init", ...INIT, mini: 7 });
    await expect(p).rejects.toMatchObject({ code: "not_in_mini", message: expect.stringContaining("did not answer") });
  });

  it("times out with a helpful message when the shell never answers", async () => {
    const s = shellOf({ autoInit: false });
    await expect(new Bridge(s.bridge).handshake(30)).rejects.toThrow(/Is this page loaded by the Mini shell/);
  });

  it("sends hello again when the shell was not listening for the first one", async () => {
    // The shell registers a pop-out's frame after the frame's page loaded: the first hello falls on deaf ears.
    const s = shellOf({ dropHellos: 2 });
    const init = await new Bridge(s.bridge).handshake(4000);
    expect(init.app).toEqual(INIT.app);
    expect(s.fromApp.filter((m) => m.type === "hello").length).toBe(3);
  });

  it("stops repeating hello once init arrived, and on failure", async () => {
    const s = shellOf();
    await new Bridge(s.bridge).handshake(4000);
    await tick(HELLO_RETRY_GAPS_MS[0]! + 100);
    expect(s.fromApp.filter((m) => m.type === "hello").length).toBe(1);
    const dead = shellOf({ autoInit: false });
    await expect(new Bridge(dead.bridge).handshake(600)).rejects.toMatchObject({ code: "not_in_mini" });
    const n = dead.fromApp.length;
    await tick(HELLO_RETRY_GAPS_MS[0]! + 200);
    expect(dead.fromApp.length).toBe(n);
  });

  it("does not repeat hello beyond the timeout", async () => {
    const s = shellOf({ autoInit: false });
    await expect(new Bridge(s.bridge).handshake(300)).rejects.toThrow();
    expect(s.fromApp.filter((m) => m.type === "hello").length).toBe(2); // t=0 and t=250
  });

  it("waits on once the shell said that init is on its way", async () => {
    const s = shellOf({ autoInit: false });
    const init = new Bridge(s.bridge).handshake(100);
    s.send({ mini: 1, type: "hello.wait" });
    await tick(250); // past the limit for a shell that is not there
    s.send({ mini: 1, type: "init", ...INIT });
    expect((await init).app).toEqual(INIT.app);
  });

  it("fails fast when the page is not framed", async () => {
    await expect(new Bridge({ parent: null, isTop: true, listen: () => () => {} }).handshake(5000)).rejects.toMatchObject({ code: "not_in_mini" });
  });

  it("rejects an invalid init", async () => {
    const s = shellOf({ init: { theme: "neon" } });
    await expect(new Bridge(s.bridge).handshake(500)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("init.theme") });
  });

  it("correlates request/reply by id and times out", async () => {
    const s = shellOf();
    const b = new Bridge(s.bridge);
    await b.handshake(500);
    const p = b.request("requestRect", {}, 500);
    await tick();
    const req = s.fromApp.find((m) => m.type === "requestRect");
    expect(req.id).toMatch(/^a\d+$/);
    s.send({ type: "rect", x: 1, y: 2, w: 3, h: 4, re: req.id });
    expect(await p).toMatchObject({ x: 1, y: 2, w: 3, h: 4 });
    await expect(b.request("requestRect", {}, 20)).rejects.toMatchObject({ code: "timeout" });
  });
});

describe("mini.ready and the shell messages", () => {
  async function ready() {
    const s = shellOf();
    const root = fakeRoot();
    const f = makeFetch(() => ({ json: {} }));
    const mini = createMini({ bridge: s.bridge, fetch: f.fetch, root });
    return { s, root, mini, ...f };
  }

  it("exposes init info and applies the dark class", async () => {
    const { mini, root } = await ready();
    expect(() => mini.context).toThrow(/await mini.ready/);
    const init = await mini.ready();
    expect(init.theme).toBe("dark");
    expect(mini.app).toEqual({ id: "dev.test.app", version: "1.2.3" });
    expect(mini.view.id).toBe("main");
    expect(mini.context.workspace).toBe("local:ws_1");
    expect(mini.settings).toEqual({ sort: "recent" });
    expect(root.classes.has("dark")).toBe(true);
  });

  it("marks the root data-material=liquid under Liquid Glass and clears it under Classic", async () => {
    const s = shellOf({ init: { material: "liquid" } });
    const root = fakeRoot();
    const mini = createMini({ bridge: s.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root });
    expect((await mini.ready()).material).toBe("liquid");
    expect(root.dataset.material).toBe("liquid");
    const seen: string[] = [];
    mini.on("theme", (t) => seen.push(t));
    s.send({ type: "theme", theme: "dark" });
    await tick();
    expect("material" in root.dataset).toBe(false);
    s.send({ type: "theme", theme: "light", material: "liquid" });
    await tick();
    expect(root.dataset.material).toBe("liquid");
    expect(root.classes.has("dark")).toBe(false);
    expect(seen).toEqual(["dark", "light"]);
  });

  it("leaves a root without a dataset alone (a custom root)", async () => {
    const s = shellOf({ init: { material: "liquid" } });
    const classes = new Set<string>();
    const root = { classList: { toggle: (c: string, on?: boolean) => { if (on) classes.add(c); else classes.delete(c); } } };
    await createMini({ bridge: s.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root }).ready();
    expect(classes.has("dark")).toBe(true);
  });

  it("ready() is idempotent", async () => {
    const { mini, s } = await ready();
    const [a, b] = await Promise.all([mini.ready(), mini.ready()]);
    expect(a).toBe(b);
    expect(s.fromApp.filter((m) => m.type === "hello")).toHaveLength(1);
  });

  it("dispatches theme, context, visibility, rect, settings events and keeps state in sync", async () => {
    const { mini, s, root } = await ready();
    await mini.ready();
    const seen: Record<string, unknown[]> = { theme: [], context: [], visibility: [], rect: [], settings: [] };
    for (const k of Object.keys(seen)) mini.on(k as never, (v: unknown) => seen[k]!.push(v));
    s.send({ type: "theme", theme: "light" });
    s.send({ type: "context", context: { workspace: "local:ws_2", project: "p" } });
    s.send({ type: "visibility", visible: false });
    s.send({ type: "rect", x: 10, y: 20, w: 300, h: 400 });
    s.send({ type: "settings", settings: { sort: "title" } });
    await tick();
    expect(seen.theme).toEqual(["light"]);
    expect(root.classes.has("dark")).toBe(false);
    expect(mini.theme).toBe("light");
    expect(mini.context.workspace).toBe("local:ws_2");
    expect(seen.visibility).toEqual([false]);
    expect(seen.rect).toEqual([{ x: 10, y: 20, w: 300, h: 400 }]);
    expect(mini.settings).toEqual({ sort: "title" });
  });

  it.each(["event before commit", "event after commit"])("reconciles a settings %s with a successful PUT", async (order) => {
    const s = shellOf();
    let finish!: (value: Response) => void;
    let stored = { sort: "recent", other: "initial" };
    const f = makeFetch((c) => {
      if (c.method === "GET") return { json: stored };
      expect(c.body).toEqual({ sort: "name" });
      return new Promise<Response>((resolve) => { finish = resolve; });
    });
    const mini = createMini({ bridge: s.bridge, fetch: f.fetch, root: fakeRoot() });
    await mini.ready();
    const seen: Record<string, unknown>[] = [];
    mini.on("settings", (value) => seen.push(value));
    const save = mini.updateSettings({ sort: "name" });
    if (order === "event before commit") {
      stored = { sort: "external", other: "changed" };
      s.send({ type: "settings", settings: stored }); await tick();
      stored = { ...stored, sort: "name" };
    } else {
      stored = { ...stored, sort: "name" };
      const response = { ...stored };
      stored = { sort: "external", other: "changed" };
      s.send({ type: "settings", settings: stored }); await tick();
      finish(new Response(JSON.stringify(response)));
    }
    if (order === "event before commit") finish(new Response(JSON.stringify(stored)));
    expect(await save).toEqual(stored);
    expect(mini.settings).toEqual(stored);
    expect(seen.at(-1)).toEqual(stored);
    expect(f.calls.map((c) => c.method)).toEqual(["PUT", "GET"]);
  });

  it("retries reconciliation when an event arrives during its GET", async () => {
    const s = shellOf();
    let finishPut!: (value: Response) => void;
    let finishGet!: (value: Response) => void;
    let gets = 0;
    const f = makeFetch((c) => c.method === "PUT"
      ? new Promise<Response>((resolve) => { finishPut = resolve; })
      : ++gets === 1 ? new Promise<Response>((resolve) => { finishGet = resolve; }) : { json: { sort: "latest" } });
    const mini = createMini({ bridge: s.bridge, fetch: f.fetch, root: fakeRoot() });
    await mini.ready();
    const save = mini.updateSettings({ sort: "name" });
    s.send({ type: "settings", settings: { sort: "earlier" } }); await tick();
    finishPut(new Response(JSON.stringify({ sort: "name" })));
    await tick();
    s.send({ type: "settings", settings: { sort: "latest" } }); await tick();
    finishGet(new Response(JSON.stringify({ sort: "name" })));
    expect(await save).toEqual({ sort: "latest" });
    expect(gets).toBe(2);
  });

  it("reports a successful PUT even when reconciliation fails", async () => {
    const s = shellOf();
    let finish!: (value: Response) => void;
    const f = makeFetch((c) => c.method === "PUT"
      ? new Promise<Response>((resolve) => { finish = resolve; })
      : Promise.reject(new Error("read failed")));
    const mini = createMini({ bridge: s.bridge, fetch: f.fetch, root: fakeRoot() });
    await mini.ready();
    const seen: Record<string, unknown>[] = [];
    mini.on("settings", (value) => seen.push(value));
    const save = mini.updateSettings({ sort: "name" });
    s.send({ type: "settings", settings: { sort: "old" } }); await tick();
    finish(new Response(JSON.stringify({ sort: "name", other: "saved" })));
    expect(await save).toEqual({ sort: "name", other: "saved" });
    expect(mini.settings).toEqual({ sort: "name", other: "saved" });
    expect(seen.at(-1)).toEqual(mini.settings);
  });

  it("still reports a PUT failure", async () => {
    const s = shellOf();
    const f = makeFetch(() => Promise.reject(new Error("write failed")));
    const mini = createMini({ bridge: s.bridge, fetch: f.fetch, root: fakeRoot() });
    await mini.ready();
    await expect(mini.updateSettings({ sort: "name" })).rejects.toMatchObject({ code: "network_error", detail: { cause: "write failed" } });
    expect(mini.settings).toEqual({ sort: "recent" });
  });

  it("ui helpers post the documented messages", async () => {
    const { mini, s } = await ready();
    await mini.ready();
    mini.ui.setTitle("Notes", "3 notes");
    mini.ui.island("working", "Syncing", 0.5);
    mini.ui.toast("Saved", "Undo");
    mini.ui.openView({ app: "dev.mini.agent", view: "main", params: { text: "x" } });
    mini.ui.focus();
    await tick();
    const types = s.fromApp.map((m) => m.type);
    expect(types).toEqual(["hello", "setTitle", "island", "toast", "openView", "focus"]);
    expect(s.fromApp[1]).toMatchObject({ mini: 1, title: "Notes", subtitle: "3 notes" });
    expect(s.fromApp[2]).toMatchObject({ state: "working", text: "Syncing", progress: 0.5 });
    expect(s.fromApp[4]).toMatchObject({ app: "dev.mini.agent", view: "main", params: { text: "x" } });
  });

  it("ui.openView carries a cross-context target only when it names a workspace", async () => {
    const { mini, s } = await ready();
    await mini.ready();
    const context = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" };
    mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { project: "prj_1" }, context });
    mini.ui.openView({ view: "main", context: { workspace: "" } });
    await tick();
    const opens = s.fromApp.filter((m) => m.type === "openView");
    expect(opens[0]).toMatchObject({ app: "dev.mini.teamboard", view: "main", context });
    expect(opens[1]).not.toHaveProperty("context");
  });

  it("ui.openView says beside only with a place to open in", async () => {
    const { mini, s } = await ready();
    await mini.ready();
    const context = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b" };
    mini.ui.openView({ view: "main", params: { task: "t" }, context, beside: true });
    mini.ui.openView({ view: "main", context, beside: false });
    mini.ui.openView({ view: "main", beside: true });
    await tick();
    const opens = s.fromApp.filter((m) => m.type === "openView");
    expect(opens[0]).toMatchObject({ view: "main", params: { task: "t" }, context, beside: true });
    expect(opens[1]).toMatchObject({ context });
    expect(opens[1]).not.toHaveProperty("beside");
    expect(opens[2]).not.toHaveProperty("beside");
  });

  it("ui.openView says ifOpen only when asked, and ui.close() asks the shell to close this view", async () => {
    const { mini, s } = await ready();
    await mini.ready();
    mini.ui.openView({ app: "dev.mini.notes", view: "about", slot: "sidebar-panel", params: { url: "https://a.example/" }, ifOpen: true });
    mini.ui.openView({ app: "dev.mini.notes", view: "about", ifOpen: false });
    mini.ui.close();
    await tick();
    const opens = s.fromApp.filter((m) => m.type === "openView");
    expect(opens[0]).toMatchObject({ app: "dev.mini.notes", view: "about", slot: "sidebar-panel", ifOpen: true });
    expect(opens[1]).not.toHaveProperty("ifOpen");
    expect(s.fromApp.filter((m) => m.type === "closeView")).toEqual([expect.objectContaining({ mini: 1, type: "closeView" })]);
  });

  it("ui.openView passes on how the pane should arrive, and says nothing of it otherwise", async () => {
    const { mini, s } = await ready();
    await mini.ready();
    mini.ui.openView({ app: "dev.mini.canvas", view: "main", slot: "pane", arrive: "glow" });
    mini.ui.openView({ app: "dev.mini.canvas", view: "main", slot: "pane" });
    await tick();
    const opens = s.fromApp.filter((m) => m.type === "openView");
    expect(opens[0]).toMatchObject({ app: "dev.mini.canvas", view: "main", arrive: "glow" });
    expect(opens[1]).not.toHaveProperty("arrive");
  });

  it("ui.rect() and ui.contextMenu() round-trip", async () => {
    const { mini, s } = await ready();
    await mini.ready();
    const rectP = mini.ui.rect();
    await tick();
    const rq = s.fromApp.find((m) => m.type === "requestRect");
    s.send({ type: "rect", x: 5, y: 6, w: 7, h: 8, re: rq.id });
    expect(await rectP).toEqual({ x: 5, y: 6, w: 7, h: 8 });
    const menuP = mini.ui.contextMenu([{ id: "copy", label: "Copy" }], { x: 1, y: 2 });
    await tick();
    const mq = s.fromApp.find((m) => m.type === "contextMenu");
    expect(mq.items).toEqual([{ id: "copy", label: "Copy" }]);
    s.send({ type: "contextMenuResult", item: "copy", re: mq.id });
    expect(await menuP).toBe("copy");
  });

  async function coldCommand() {
    const { mini, s } = await ready();
    const posts = vi.spyOn(s.bridge.parent!, "postMessage");
    await mini.ready();
    const received = new Promise<void>((resolve) => mini.on("command", () => resolve()));
    s.send({ type: "command", name: "editor.open.v1", args: { review: "change" }, id: "first" });
    await received;
    return { mini, posts };
  }

  it("answers the first cold Editor command when its handler registers a tick later", async () => {
    vi.useFakeTimers();
    try {
      const { mini, posts } = await coldCommand();
      setTimeout(() => mini.handle("editor.open.v1", ({ review }) => ({ opened: review })), 1);
      await vi.advanceTimersByTimeAsync(100);
      expect(posts).toHaveBeenCalledWith(expect.objectContaining({ re: "first", output: { opened: "change" } }), "*");
    } finally { vi.useRealTimers(); }
  });

  it("answers not_found within 100 ms when the cold view never registers the handler", async () => {
    vi.useFakeTimers();
    try {
      const { posts } = await coldCommand();
      await vi.advanceTimersByTimeAsync(100);
      expect(posts).toHaveBeenCalledWith(expect.objectContaining({ re: "first", error: expect.objectContaining({ code: "not_found" }) }), "*");
    } finally { vi.useRealTimers(); }
  });

  it("mini.handle answers `command` messages (and reports errors)", async () => {
    const { mini, s, calls } = await ready();
    await mini.ready();
    mini.handle("terminal.start.v1", async (input: { cwd: string }) => ({ ok: true, cwd: input.cwd }));
    mini.handle("boom.v1", () => { throw new Error("nope"); });
    const seenCmd: string[] = [];
    mini.on("command", (c) => seenCmd.push(c.name));
    s.send({ type: "command", name: "terminal.start.v1", args: { cwd: "/tmp" }, id: "c1" });
    s.send({ type: "command", name: "boom.v1", id: "c2", invocation: "inv_9" });
    s.send({ type: "command", name: "unknown.v1", id: "c3" });
    await tick(120);
    const results = s.fromApp.filter((m) => m.type === "commandResult");
    expect(results).toHaveLength(3);
    expect(results.find((r) => r.re === "c1")).toMatchObject({ output: { ok: true, cwd: "/tmp" } });
    // No handler for an action the shell asked about: answer `not_found` so it can try the app's next frame.
    expect(results.find((r) => r.re === "c3").error).toMatchObject({ code: "not_found" });
    expect(results.find((r) => r.re === "c2").error).toMatchObject({ code: "internal", message: "nope" });
    expect(seenCmd).toEqual(["terminal.start.v1", "boom.v1", "unknown.v1"]);
    expect(calls.find((c) => c.url.endsWith("/actions/ui-result"))?.body).toMatchObject({ invocation: "inv_9", error: { message: "nope" } });
  });

  it("mini.handle passes the run context: actor, task, context and (when asked for) the org policy", async () => {
    const { mini, s, calls } = await ready();
    await mini.ready();
    const seen: any[] = [];
    mini.handle("ctx.one.v1", (_input: unknown, ctx) => { seen.push(ctx); return 1; });
    mini.handle("ctx.two.v1", (_input: unknown) => 2);
    s.send({ type: "command", name: "ctx.one.v1", args: {}, id: "k1", task: "run_7" });
    s.send({ type: "command", name: "ctx.one.v1", args: {}, id: "k2", actor: { kind: "agent", runId: "run_9", appId: "dev.mini.agent" }, context: { workspace: "w2" } });
    s.send({ type: "command", name: "ctx.one.v1", args: {}, id: "k3" });
    s.send({ type: "command", name: "ctx.two.v1", args: {}, id: "k4" });
    await tick(30);
    expect(seen[0]).toMatchObject({ actor: { kind: "agent", runId: "run_7" }, task: "run_7" });
    expect(seen[1]).toMatchObject({ actor: { kind: "agent", runId: "run_9", appId: "dev.mini.agent" }, context: { workspace: "w2" } });
    expect(seen[2].actor).toEqual({ kind: "user" });
    expect(seen[2].task).toBeUndefined();
    expect(Object.isFrozen(seen[2].policy)).toBe(true);
    // the policy is fetched only for handlers that declare the ctx parameter
    expect(calls.filter((c) => c.url.includes("/api/v1/policy")).length).toBe(3);
    expect(calls.some((c) => new URL(c.url).searchParams.get("workspace") === "w2")).toBe(true);
    expect(s.fromApp.filter((m) => m.type === "commandResult").map((m) => m.output).sort()).toEqual([1, 1, 1, 2]);
  });

  it("standalone mode skips the handshake", async () => {
    const f = makeFetch(() => ({ json: { value: 5 } }));
    const mini = createMini({ bridge: { parent: null, isTop: true, listen: () => () => {} }, fetch: f.fetch, root: fakeRoot() });
    await mini.ready({ standalone: { hostUrl: "http://127.0.0.1:1/", token: "tok_standalone_1" } });
    expect(await mini.kv.get("x")).toBe(5);
    expect(f.calls[0]!.url).toBe("http://127.0.0.1:1/api/v1/cap/storage.kv/get");
    expect(f.calls[0]!.headers.Authorization).toBe("Bearer tok_standalone_1");
  });
});
