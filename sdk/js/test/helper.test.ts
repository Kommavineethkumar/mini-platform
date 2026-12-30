import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import { MiniApiError } from "../src/errors";
import { cleanLogTail, createHelper, createStdioHelper, describeStartFailure, type HelperHost, type HelperState, type StdioHelperState, type StdioSocket } from "../src/helper";

const OPTIONS = { id: "dash", command: "node", args: ["server.js", `\${port}`] };
const RUNNING = { service: { id: "dash", running: true, port: 4821, proxy: "/api/v1/service/dev.acme.panel/dash", logTail: "" } };

interface Call { capability: string; op: string; args: unknown }

function fakeHost(answer: (c: Call) => unknown | Promise<unknown>) {
  const calls: Call[] = [];
  const listeners = new Map<string, Set<(e: MiniEvent) => void>>();
  const fetched: string[] = [];
  const host: HelperHost = {
    async cap(capability: string, op: string, args?: unknown) {
      const c = { capability, op, args } as Call;
      calls.push(c);
      return answer(c) as never;
    },
    on(event, cb) {
      const set = listeners.get(event) ?? new Set<(e: MiniEvent) => void>();
      listeners.set(event, set);
      set.add(cb);
      return () => { set.delete(cb); };
    },
    async hostFetch(path) { fetched.push(path); return new Response("ok"); },
    wsUrl: (path, query) => `ws://host${path}?token=t${query?.k ? `&k=${query.k}` : ""}`,
  };
  const emit = (type: string, payload: Record<string, unknown>) => {
    for (const cb of listeners.get(type) ?? []) cb({ type, at: 1, ...payload });
  };
  return { host, calls, fetched, emit, listenerCount: () => [...listeners.values()].reduce((n, s) => n + s.size, 0) };
}

const startFailure = (detail: unknown, code: ConstructorParameters<typeof MiniApiError>[0] = "upstream_error") => new MiniApiError(code, "x", 502, detail);

describe("createHelper", () => {
  it("goes idle → starting → ready with the proxy path and passes the options to host.service", async () => {
    const f = fakeHost(() => RUNNING);
    const h = createHelper(f.host, { ...OPTIONS, readyTimeoutMs: 30000 });
    const seen: string[] = [];
    h.subscribe((s) => seen.push(s.phase));
    await h.start();
    expect(seen).toEqual(["idle", "starting", "ready"]);
    expect(h.state()).toEqual({ phase: "ready", proxy: "/api/v1/service/dev.acme.panel/dash", port: 4821 });
    expect(f.calls[0]).toEqual({ capability: "host.service", op: "start", args: { id: "dash", command: "node", args: ["server.js", `\${port}`], readyTimeoutMs: 30000 } });
  });

  it("turns a helper that exits at once into a failed state that carries what it printed", async () => {
    const f = fakeHost(() => { throw startFailure({ reason: "exited", logTail: "\u001b[31mError:\u001b[0m port in use\r\n" }); });
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    expect(h.state()).toEqual({ phase: "failed", message: "node stopped as soon as it started.", logTail: "Error: port in use" });
  });

  it("says plainly when the port never opened and when the app may not run helpers", async () => {
    expect(describeStartFailure("node", startFailure({ reason: "not_ready", logTail: "booting" }, "timeout"))).toEqual({
      message: "node started but did not open its port in time. It may still be busy starting, or it may have stopped.",
      logTail: "booting",
    });
    expect(describeStartFailure("node", startFailure(undefined, "capability_not_granted")).message).toMatch(/did not let this app run node/);
    expect(describeStartFailure("node", new Error("boom"))).toEqual({ message: "node could not be started.", logTail: "" });
  });

  it(`fails with a sentence when the helper runs but was started without \${port}`, async () => {
    const f = fakeHost(() => ({ service: { id: "dash", running: true, logTail: "hi" } }));
    const h = createHelper(f.host, { id: "dash", command: "node" });
    await h.start();
    expect(h.state()).toMatchObject({ phase: "failed", logTail: "hi" });
    expect((h.state() as { message: string }).message).toMatch(/no port/);
  });

  it("starts a helper that Mini stopped in the meantime again, once for all requests, and sends them again", async () => {
    const f = fakeHost(() => RUNNING);
    let up = false;
    const gone = () => new Response(JSON.stringify({ error: { code: "not_found", message: "That service is not running.", detail: { reason: "not_running" } } }), { status: 404 });
    f.host.hostFetch = async (path) => { f.fetched.push(path); return up ? new Response("ok") : gone(); };
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    const seen: string[] = [];
    h.subscribe((s) => seen.push(s.phase));
    f.host.cap = (async (_c: string, op: string) => { f.calls.push({ capability: "host.service", op, args: undefined }); up = true; return RUNNING; }) as HelperHost["cap"];
    const both = await Promise.all([h.fetch("/items", { method: "POST", body: "{}" }), h.fetch("/count")]);
    expect(await Promise.all(both.map((r) => r.text()))).toEqual(["ok", "ok"]);
    expect(f.calls.map((c) => c.op)).toEqual(["start", "start"]);
    expect(seen, "the view never leaves what it shows").not.toContain("starting");
  });

  it("says why when it cannot be started again, and leaves the program's own 404 alone", async () => {
    let answer = new Response(JSON.stringify({ error: { detail: { reason: "not_running" } } }), { status: 404 });
    let refuse = false;
    const f = fakeHost(() => { if (refuse) throw new MiniApiError("conflict", "Background work is paused.", 409, { reason: "background_paused" }); return RUNNING; });
    f.host.hostFetch = async () => answer;
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    refuse = true;
    await expect(h.fetch("/items")).rejects.toThrow("Background work is paused.");
    expect(h.state()).toMatchObject({ phase: "failed", message: "Background work is paused." });
    refuse = false;
    await h.start();
    answer = new Response(JSON.stringify({ error: "There is no such page." }), { status: 404 });
    expect(await (await h.fetch("/nowhere")).json()).toEqual({ error: "There is no such page." });
    expect(f.calls.map((c) => c.op)).toEqual(["start", "start", "start"]);
  });

  it("restart stops then starts, and two clicks queue instead of racing", async () => {
    const f = fakeHost(() => RUNNING);
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    f.calls.length = 0;
    await Promise.all([h.restart(), h.restart()]);
    expect(f.calls.map((c) => c.op)).toEqual(["stop", "start", "stop", "start"]);
    expect(h.state().phase).toBe("ready");
  });

  it("start on a running helper does not call the host again, and a failed one can be started again", async () => {
    let fail = true;
    const f = fakeHost(() => { if (fail) throw startFailure({ reason: "exited", logTail: "" }); return RUNNING; });
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    expect(h.state().phase).toBe("failed");
    fail = false;
    await h.start();
    expect(h.state().phase).toBe("ready");
    await h.start();
    expect(f.calls.filter((c) => c.op === "start")).toHaveLength(2);
  });

  it("restart works when nothing is running to stop", async () => {
    const f = fakeHost((c) => { if (c.op === "stop") throw startFailure(undefined, "not_found"); return RUNNING; });
    const h = createHelper(f.host, OPTIONS);
    await h.restart();
    expect(h.state().phase).toBe("ready");
  });

  it("an unexpected exit becomes failed with the output from status; one the app asked for does not", async () => {
    const f = fakeHost((c) => (c.op === "status" ? { service: { logTail: "segfault" } } : RUNNING));
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    f.emit("service.exited", { id: "dash", code: 0, expected: true });
    f.emit("service.exited", { id: "other", code: 1, expected: false });
    expect(h.state().phase).toBe("ready");
    f.emit("service.exited", { id: "dash", code: 139, expected: false });
    expect(h.state()).toMatchObject({ phase: "failed", message: "node stopped unexpectedly (exit code 139)." });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.state()).toMatchObject({ phase: "failed", logTail: "segfault" });
  });

  it("fetch and wsUrl go through the proxy and refuse before the helper is ready", async () => {
    const f = fakeHost(() => RUNNING);
    const h = createHelper(f.host, OPTIONS);
    await expect(h.fetch("/stats")).rejects.toThrow("node is not running yet.");
    expect(() => h.wsUrl("/live")).toThrow("node is not running yet.");
    await h.start();
    await h.fetch("/stats");
    expect(f.fetched).toEqual(["/api/v1/service/dev.acme.panel/dash/stats"]);
    expect(h.wsUrl("/live", { k: 1 })).toBe("ws://host/api/v1/service/dev.acme.panel/dash/live?token=t&k=1");
  });

  it("refuses a path that would leave the helper's proxy", async () => {
    const f = fakeHost(() => RUNNING);
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    for (const bad of ["stats", "//other/x", "/../other", "/a/../../b", "/a/%2e%2e/b", "/a/%2E%2E", "/a\\b"]) {
      await expect(h.fetch(bad)).rejects.toMatchObject({ code: "invalid_input" });
      expect(() => h.wsUrl(bad)).toThrow(/helper path/);
    }
    expect(() => h.wsUrl("/live?x=1")).toThrow(/query/);
    expect(f.fetched).toEqual([]);
    await h.fetch("/stats?full=1");
    await h.fetch("/a..b/c.d");
    expect(f.fetched).toEqual(["/api/v1/service/dev.acme.panel/dash/stats?full=1", "/api/v1/service/dev.acme.panel/dash/a..b/c.d"]);
  });

  it("asks for the helper's root without the empty path the host does not route", async () => {
    const f = fakeHost(() => RUNNING);
    const h = createHelper(f.host, OPTIONS);
    await h.start();
    await h.fetch("/");
    await h.fetch("/?full=1");
    expect(f.fetched).toEqual(["/api/v1/service/dev.acme.panel/dash", "/api/v1/service/dev.acme.panel/dash?full=1"]);
    expect(h.wsUrl("/")).toBe("ws://host/api/v1/service/dev.acme.panel/dash?token=t");
  });

  it("stop goes back to idle, and dispose removes the exit listener and silences updates", async () => {
    const f = fakeHost(() => RUNNING);
    const h = createHelper(f.host, OPTIONS);
    const seen: HelperState["phase"][] = [];
    h.subscribe((s) => seen.push(s.phase));
    await h.start();
    await h.stop();
    expect(h.state().phase).toBe("idle");
    h.dispose();
    expect(f.listenerCount()).toBe(0);
    await h.start();
    expect(seen.at(-1)).toBe("idle");
  });
});

describe("createStdioHelper", () => {
  const LS = { id: "ts", command: "typescript-language-server", args: ["--stdio"], workspace: true, unusedStopMs: 60000 };
  const VIEW = { id: "ts", running: true, port: null, proxy: "/api/v1/service/dev.acme.code/ts", workspace: "/home/me/code", logTail: "" };

  class FakeSocket {
    sent: string[] = [];
    closed = false;
    onopen: StdioSocket["onopen"] = null;
    onmessage: StdioSocket["onmessage"] = null;
    onclose: StdioSocket["onclose"] = null;
    constructor(readonly url: string) {}
    send(text: unknown) { this.sent.push(String(text)); }
    close() { this.closed = true; }
    open() { this.onopen?.call(this as never, {} as never); }
    drop() { this.onclose?.call(this as never, {} as never); }
    say(data: unknown) { this.onmessage?.call(this as never, { data } as never); }
  }

  /** A host whose sockets open by themselves unless `refuse` is above zero, which refuses that many. */
  function stdioHost(answer: (c: Call) => unknown = () => ({ service: VIEW })) {
    const f = fakeHost(answer);
    const sockets: FakeSocket[] = [];
    const ctl = { refuse: 0 };
    const host = {
      ...f.host,
      openSocket(url: string) {
        const s = new FakeSocket(url);
        sockets.push(s);
        const refused = ctl.refuse > 0 && ctl.refuse-- > 0;
        queueMicrotask(() => (refused ? s.drop() : s.open()));
        return s;
      },
    };
    return { ...f, host, sockets, ctl };
  }

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const tick = () => vi.advanceTimersByTimeAsync(300);

  it("starts over stdio, connects through the proxy and carries whole messages both ways", async () => {
    const f = stdioHost();
    const h = createStdioHelper(f.host, LS);
    const seen: string[] = [];
    const got: string[] = [];
    h.onState((s) => seen.push(s.phase));
    h.onMessage((m) => got.push(m));
    expect(() => h.send("{}")).toThrow("typescript-language-server is not running yet.");
    await h.start();
    expect(seen).toEqual(["idle", "starting", "ready"]);
    expect(h.state()).toEqual({ phase: "ready", workspace: "/home/me/code" });
    expect(f.calls).toEqual([{ capability: "host.service", op: "start", args: { id: "ts", command: "typescript-language-server", transport: "stdio", args: ["--stdio"], workspace: true, unusedStopMs: 60000 } }]);
    expect(f.sockets[0].url).toBe("ws://host/api/v1/service/dev.acme.code/ts?token=t");
    h.send("{}");
    f.sockets[0].say('{"id":1}');
    f.sockets[0].say(new ArrayBuffer(2));
    expect(f.sockets[0].sent).toEqual(["{}"]);
    expect(got).toEqual(['{"id":1}']);
    await h.start();
    expect(f.calls).toHaveLength(1);
  });

  it("asks for a workspace only when told to", async () => {
    const f = stdioHost();
    await createStdioHelper(f.host, { id: "ts", command: "tsc" }).start();
    expect(f.calls[0].args).toEqual({ id: "ts", command: "tsc", transport: "stdio" });
  });

  it("waits while Mini gets the program's language, saying how far it is", async () => {
    const wait = new MiniApiError("conflict", "Mini is getting Node.js ready for this app: 40% so far.", 409, { reason: "getting_ready" });
    let asked = 0;
    const f = stdioHost(() => { if (asked++ === 0) throw wait; return { service: VIEW }; });
    const h = createStdioHelper(f.host, LS);
    const started = h.start();
    await tick();
    expect(h.state()).toEqual({ phase: "starting", note: wait.message });
    await vi.advanceTimersByTimeAsync(1000);
    await started;
    expect(h.state().phase).toBe("ready");
  });

  it("says plainly why it did not start, with the host's reason", async () => {
    const cases: [string, ConstructorParameters<typeof MiniApiError>[0], RegExp][] = [
      ["command_missing", "not_found", /typescript-language-server is not installed on this computer/],
      ["no_workspace_folder", "forbidden", /This workspace has no folder/],
      ["workspace_not_granted", "forbidden", /access to files/],
      ["other_workspace", "conflict", /another workspace/],
    ];
    for (const [reason, code, message] of cases) {
      const h = createStdioHelper(stdioHost(() => { throw startFailure({ reason }, code); }).host, LS);
      await h.start();
      expect(h.state()).toMatchObject({ phase: "failed", reason, message: expect.stringMatching(message) });
    }
  });

  it("reconnects once when the socket drops and the program still runs, and sends what waited", async () => {
    const f = stdioHost();
    const h = createStdioHelper(f.host, LS);
    const got: string[] = [];
    h.onMessage((m) => got.push(m));
    await h.start();
    f.sockets[0].drop();
    expect(h.state()).toEqual({ phase: "reconnecting", workspace: "/home/me/code" });
    h.send("late");
    await tick();
    expect(h.state()).toEqual({ phase: "ready", workspace: "/home/me/code" });
    expect(f.sockets[1].sent).toEqual(["late"]);
    expect(f.calls.map((c) => c.op)).toEqual(["start", "status"]);
    // It works again, so a later drop gets its own try; one that never worked does not loop.
    f.sockets[1].say("ok");
    f.sockets[1].drop();
    await tick();
    expect(h.state().phase).toBe("ready");
    f.sockets[2].drop();
    await tick();
    expect(f.sockets).toHaveLength(3);
    expect(h.state()).toMatchObject({ phase: "failed", message: expect.stringMatching(/could not connect/) });
    expect(got).toEqual(["ok"]);
  });

  it("tries a refused first connection once more, then fails", async () => {
    const f = stdioHost();
    f.ctl.refuse = 1;
    const h = createStdioHelper(f.host, LS);
    const started = h.start();
    await tick();
    await started;
    expect(h.state().phase).toBe("ready");
    f.ctl.refuse = 2;
    const other = createStdioHelper(f.host, LS);
    const second = other.start();
    await tick();
    await second;
    expect(other.state()).toMatchObject({ phase: "failed", message: expect.stringMatching(/in use in another view/) });
  });

  it("a crash becomes failed with the output, a stop on purpose becomes idle", async () => {
    let service: unknown = VIEW;
    const f = stdioHost(() => ({ service }));
    const h = createStdioHelper(f.host, LS);
    const drop = async (then: unknown): Promise<StdioHelperState> => {
      service = VIEW;
      await h.start();
      service = then;
      f.sockets.at(-1)?.drop();
      await tick();
      return h.state();
    };
    expect(await drop({ ...VIEW, running: false, logTail: "boom\n", exit: { code: 3, expected: false } }))
      .toEqual({ phase: "failed", message: "typescript-language-server stopped unexpectedly (exit code 3).", logTail: "boom" });
    expect(await drop({ ...VIEW, running: false, exit: { code: null, expected: true } })).toEqual({ phase: "idle" });
    expect(await drop(null)).toEqual({ phase: "idle" });
  });

  it("stop ends the program and dispose only the connection", async () => {
    const f = stdioHost();
    const h = createStdioHelper(f.host, LS);
    await h.start();
    await h.stop();
    expect(h.state()).toEqual({ phase: "idle" });
    expect(f.sockets[0].closed).toBe(true);
    expect(f.calls.at(-1)).toMatchObject({ op: "stop", args: { id: "ts" } });
    await h.start();
    const calls = f.calls.length;
    h.dispose();
    f.sockets[1].drop();
    await tick();
    expect(f.sockets[1].closed).toBe(true);
    expect(f.calls).toHaveLength(calls);
    await h.start();
    expect(f.calls).toHaveLength(calls);
  });
});

describe("cleanLogTail", () => {
  it("strips colour codes, normalises line ends and keeps the end of a long log", () => {
    expect(cleanLogTail("a\r\nb\rc\n\n")).toBe("a\nb\nc");
    expect(cleanLogTail("x".repeat(5000))).toHaveLength(2000);
    expect(cleanLogTail(undefined)).toBe("");
  });
});
