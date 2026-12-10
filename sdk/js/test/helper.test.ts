import { describe, expect, it } from "vitest";
import type { MiniEvent } from "@mini/types";
import { MiniApiError } from "../src/errors";
import { cleanLogTail, createHelper, describeStartFailure, type HelperHost, type HelperState } from "../src/helper";

const OPTIONS = { id: "dash", command: "node", args: ["server.js", "${port}"] };
const RUNNING = { service: { id: "dash", running: true, port: 4821, proxy: "/api/v1/service/dev.acme.panel/dash", logTail: "" } };

interface Call { capability: string; op: string; args: any }

function fakeHost(answer: (c: Call) => unknown | Promise<unknown>) {
  const calls: Call[] = [];
  const listeners = new Map<string, Set<(e: MiniEvent) => void>>();
  const fetched: string[] = [];
  const host: HelperHost = {
    async cap(capability: string, op: string, args?: unknown) {
      const c = { capability, op, args } as Call;
      calls.push(c);
      return answer(c) as any;
    },
    on(event, cb) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(cb);
      return () => { set!.delete(cb); };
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
    expect(f.calls[0]).toEqual({ capability: "host.service", op: "start", args: { id: "dash", command: "node", args: ["server.js", "${port}"], readyTimeoutMs: 30000 } });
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

  it("fails with a sentence when the helper runs but was started without ${port}", async () => {
    const f = fakeHost(() => ({ service: { id: "dash", running: true, logTail: "hi" } }));
    const h = createHelper(f.host, { id: "dash", command: "node" });
    await h.start();
    expect(h.state()).toMatchObject({ phase: "failed", logTail: "hi" });
    expect((h.state() as { message: string }).message).toMatch(/no port/);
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

describe("cleanLogTail", () => {
  it("strips colour codes, normalises line ends and keeps the end of a long log", () => {
    expect(cleanLogTail("a\r\nb\rc\n\n")).toBe("a\nb\nc");
    expect(cleanLogTail("x".repeat(5000))).toHaveLength(2000);
    expect(cleanLogTail(undefined)).toBe("");
  });
});
