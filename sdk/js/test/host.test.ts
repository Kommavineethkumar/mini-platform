import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { MiniApiError } from "../src";
import { FakeWS, readyMini, tick } from "./harness";

const sse = (...events: string[]) => new Response(new ReadableStream({ start(c) { events.forEach((e) => c.enqueue(new TextEncoder().encode(e))); c.close(); } }), { headers: { "content-type": "text/event-stream" } });

describe("capabilities: request shapes", () => {
  it("kv.get/set/delete/list call storage.kv with the app token", async () => {
    const { mini, calls } = await readyMini((c) => {
      if (c.url.endsWith("/storage.kv/get")) return { json: c.body.key === "missing" ? { value: null } : { value: { n: 1 } } };
      if (c.url.endsWith("/storage.kv/list")) return { json: { keys: ["a", "b"] } };
      return { json: {} };
    });
    expect(await mini.kv.get("k")).toEqual({ n: 1 });
    expect(await mini.kv.get("missing")).toBeUndefined();
    await mini.kv.set("k", [1, 2]);
    await mini.kv.delete("k");
    expect(await mini.kv.list("note:")).toEqual(["a", "b"]);
    expect(await mini.kv.list()).toEqual(["a", "b"]);
    expect(calls.map((c) => [c.method, c.url.replace("http://127.0.0.1:7410", ""), c.body])).toEqual([
      ["POST", "/api/v1/cap/storage.kv/get", { key: "k" }],
      ["POST", "/api/v1/cap/storage.kv/get", { key: "missing" }],
      ["POST", "/api/v1/cap/storage.kv/set", { key: "k", value: [1, 2] }],
      ["POST", "/api/v1/cap/storage.kv/delete", { key: "k" }],
      ["POST", "/api/v1/cap/storage.kv/list", { prefix: "note:" }],
      ["POST", "/api/v1/cap/storage.kv/list", { prefix: "" }],
    ]);
    expect(calls.every((c) => c.headers.Authorization === "Bearer tok_0123456789abcdef" && c.headers["Content-Type"] === "application/json")).toBe(true);
  });

  it("fs helpers use host.fs ops and normalise entries", async () => {
    const { mini, calls } = await readyMini((c) => {
      if (c.url.endsWith("/read")) return { json: { content: "hello" } };
      if (c.url.endsWith("/list")) return { json: { entries: [{ name: "src", kind: "directory", size: 0, mtime: 5 }, { name: "a.txt", kind: "file", size: 3, mtime: 6 }] } };
      if (c.url.endsWith("/stat")) return { json: { kind: "file", size: 9, mtime: 1 } };
      return { json: {} };
    });
    expect(await mini.fs.read("/w/a.txt")).toBe("hello");
    await mini.fs.write("/w/a.txt", "x");
    expect((await mini.fs.list("/w")).map((e) => e.kind)).toEqual(["dir", "file"]);
    expect(await mini.fs.stat("/w/a.txt")).toMatchObject({ kind: "file", size: 9 });
    await mini.fs.mkdir("/w/d");
    await mini.fs.remove("/w/d", { recursive: true });
    expect(calls.map((c) => c.url.split("/cap/")[1])).toEqual(["host.fs/read", "host.fs/write", "host.fs/list", "host.fs/stat", "host.fs/mkdir", "host.fs/remove"]);
    expect(calls[5]!.body).toEqual({ path: "/w/d", recursive: true });
  });

  it("reads bounded fs ranges and fetches authenticated blob ranges", async () => {
    const { mini, calls } = await readyMini((c) => {
      if (c.url.endsWith("/host.fs/read")) return { json: { size: 100, offset: 20, length: 4, eof: false, content: "YWJjZA==", encoding: "base64" } };
      return new Response("data", { status: 206, headers: { "content-range": "bytes 20-23/100" } });
    });
    expect(await mini.fs.read("report.pdf", { offset: 20, length: 4, encoding: "base64" })).toEqual({ size: 100, offset: 20, length: 4, eof: false, content: "YWJjZA==", data: "YWJjZA==", encoding: "base64" });
    const response = await mini.fs.fetchBlobRange("report.pdf", { start: 20, end: 23 });
    expect(response.status).toBe(206);
    expect(calls[0]!.body).toEqual({ path: "report.pdf", encoding: "base64", offset: 20, length: 4 });
    expect(calls[1]).toMatchObject({ method: "GET", url: "http://127.0.0.1:7410/api/v1/fs/blob?path=report.pdf", headers: { Authorization: "Bearer tok_0123456789abcdef", Range: "bytes=20-23" } });
  });

  it("maps host errors to MiniApiError with the contract code", async () => {
    const { mini } = await readyMini(() => ({ status: 403, json: { error: { code: "capability_not_granted", message: "host.fs is not granted", detail: { capability: "host.fs" } } } }));
    const e = await mini.cap("host.fs", "read", { path: "/x" }).catch((x) => x);
    expect(e).toBeInstanceOf(MiniApiError);
    expect(e).toMatchObject({ code: "capability_not_granted", status: 403, message: "host.fs is not granted", detail: { capability: "host.fs" } });
  });

  it("network failures become network_error", async () => {
    const { mini } = await readyMini(() => { throw new TypeError("fetch failed"); });
    await expect(mini.kv.get("x")).rejects.toMatchObject({ code: "network_error" });
  });

  it("portal.request proxies through /api/v1/portal/{account}/{path}", async () => {
    const { mini, calls } = await readyMini(() => ({ json: { ok: 1 } }));
    expect(await mini.portal.request("acct_1", "POST", "/orgs", { name: "x" })).toEqual({ ok: 1 });
    expect(calls[0]).toMatchObject({ method: "POST", url: "http://127.0.0.1:7410/api/v1/portal/acct_1/orgs", body: { name: "x" } });
  });
});

describe("invoke", () => {
  it("returns ok / pending / denied bodies without throwing", async () => {
    const replies = [
      { status: 200, json: { status: "ok", output: { id: "n1" }, invocation: "inv_1" } },
      { status: 202, json: { status: "pending", request: "req_1", expiresAt: 5, invocation: "inv_2" } },
      { status: 403, json: { status: "denied", error: { code: "denied_by_rule", message: "no" }, invocation: "inv_3" } },
    ];
    const { mini, calls } = await readyMini(() => replies.shift()!);
    expect(await mini.invoke("notes.create.v1", { text: "hi" }, { task: "run_1", waitMs: 500 })).toMatchObject({ status: "ok", output: { id: "n1" } });
    expect(calls[0]!.body).toEqual({ action: "notes.create.v1", input: { text: "hi" }, task: "run_1", waitMs: 500 });
    expect((await mini.invoke("x.y.v1")).status).toBe("pending");
    expect((await mini.invoke("x.y.v1")).status).toBe("denied");
  });

  it("sends a stain only when given, on every invoke of invokeOrWait (TRUST-HOST.md Part 2)", async () => {
    let invokes = 0;
    const { mini, calls } = await readyMini((c) => {
      if (c.url.endsWith("/actions/invoke")) return ++invokes === 1 ? { status: 202, json: { status: "pending", request: "req_s", expiresAt: 9, invocation: "i" } } : { json: { status: "ok", output: {}, invocation: "j" } };
      return { json: { status: "allowed" } };
    });
    const stain = { from: ["docs.example"], to: "mail.example" };
    await mini.invokeOrWait("mail.send.v1", { to: ["a@b.example"] }, { stain });
    await mini.invoke("notes.list.v1", {});
    const bodies = calls.filter((c) => c.url.endsWith("/actions/invoke")).map((c) => c.body as Record<string, unknown>);
    expect(bodies.map((b) => b.stain)).toEqual([stain, stain, undefined]);
    expect(bodies[2]).not.toHaveProperty("stain");
  });

  it("says that a call only reads on every invoke of invokeOrWait, and only when asked to", async () => {
    let invokes = 0;
    const { mini, calls } = await readyMini((c) => {
      if (c.url.endsWith("/actions/invoke")) return ++invokes === 1 ? { status: 202, json: { status: "pending", request: "req_r", expiresAt: 9, invocation: "i" } } : { json: { status: "ok", output: {}, invocation: "j" } };
      return { json: { status: "allowed" } };
    });
    await mini.invokeOrWait("notes.list.v1", {}, { onlyReads: true });
    await mini.invoke("notes.list.v1", {}, { onlyReads: false });
    expect(calls.filter((c) => c.url.endsWith("/actions/invoke")).map((c) => (c.body as Record<string, unknown>).onlyReads)).toEqual([true, true, undefined]);
  });

  it("throws for real failures (unknown action)", async () => {
    const { mini } = await readyMini(() => ({ status: 404, json: { error: { code: "not_found", message: "no such action" } } }));
    await expect(mini.invoke("nope.v1")).rejects.toMatchObject({ code: "not_found" });
  });

  it("invokeOrWait long-polls and retries in the context recorded on the approval", async () => {
    let invokes = 0, waits = 0;
    const context = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "proj_1" };
    const { mini, calls } = await readyMini((c) => {
      if (c.url.endsWith("/actions/invoke")) return ++invokes === 1 ? { status: 202, json: { status: "pending", request: "req_7", expiresAt: 9, invocation: "inv_a" } } : { json: { status: "ok", output: { done: true }, invocation: "inv_b" } };
      if (c.url.includes("/requests/req_7/wait")) return { json: { status: ++waits === 1 ? "pending" : "allowed", detail: { context } } };
      return { status: 500, json: {} };
    });
    const told: string[] = [];
    const r = await mini.invokeOrWait("notes.delete.v1", { id: "n1" }, { onPending: (q) => told.push(`pending ${q}`), onAllowed: () => told.push("allowed") });
    expect(r).toMatchObject({ status: "ok", output: { done: true } });
    expect(waits).toBe(2);
    // told once that it waits (not per long-poll), then that it goes ahead
    expect(told).toEqual(["pending req_7", "allowed"]);
    const [initial, retry] = calls.filter((c) => c.url.endsWith("/actions/invoke"));
    expect(initial?.body).not.toHaveProperty("context");
    expect(retry?.body).toMatchObject({ context });
    expect(calls.some((c) => c.method === "GET" && c.url.includes("/api/v1/requests/req_7/wait?timeoutMs="))).toBe(true);
  });

  it("invokeOrWait: a Stop (the signal) ends a long-poll at once, not when the host's wait times out; onPending says it waits", async () => {
    const pending: string[] = [];
    const { mini, calls } = await readyMini((c, init) => {
      if (c.url.endsWith("/actions/invoke")) return { status: 202, json: { status: "pending", request: "req_9", expiresAt: 9, invocation: "i" } };
      // The host's wait answers only when its 25 s are up: here never, unless the caller's signal ends the request.
      return new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    });
    const abort = new AbortController();
    const p = mini.invokeOrWait("recipes.note.run.v1", {}, { signal: abort.signal, onPending: (r) => pending.push(r) }).catch((e: unknown) => e);
    await tick(20);
    expect(pending).toEqual(["req_9"]);
    expect(calls.filter((c) => c.url.includes("/requests/req_9/wait"))).toHaveLength(1);
    const started = Date.now();
    abort.abort();
    const e = await p;
    expect(Date.now() - started).toBeLessThan(500);
    expect(e).toBeInstanceOf(MiniApiError);
    expect(e).toMatchObject({ code: "timeout", message: "Cancelled while waiting for a decision." });
  });

  it("invokeOrWait without a signal still long-polls, and a failed wait that was not a Stop is the host's error", async () => {
    const { mini } = await readyMini((c) => c.url.endsWith("/actions/invoke")
      ? { status: 202, json: { status: "pending", request: "req_10", expiresAt: 9, invocation: "i" } }
      : { status: 404, json: { error: { code: "not_found", message: "no such request" } } });
    await expect(mini.invokeOrWait("a.b.v1")).rejects.toMatchObject({ code: "not_found" });
  });

  it("invokeOrWait reports denied/expired requests, and call() throws on them", async () => {
    const { mini } = await readyMini((c) => c.url.endsWith("/actions/invoke") ? { status: 202, json: { status: "pending", request: "req_8", expiresAt: 9, invocation: "i" } } : { json: { status: "denied" } });
    expect(await mini.invokeOrWait("a.b.v1")).toMatchObject({ status: "denied", error: { code: "request_denied" } });
    await expect(mini.call("a.b.v1")).rejects.toMatchObject({ code: "request_denied" });
  });

  it("call() unwraps the output", async () => {
    const { mini } = await readyMini(() => ({ json: { status: "ok", output: [1, 2], invocation: "i" } }));
    expect(await mini.call("notes.list.v1")).toEqual([1, 2]);
  });
});

describe("capStream", () => {
  it("aborts a pending SSE read and closes the connection to the host", async () => {
    let closeResponse: (() => void) | undefined;
    const responseClosed = new Promise<void>((resolve) => { closeResponse = resolve; });
    const server = createServer((_request, response) => {
      response.on("close", () => closeResponse?.());
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write('data: {"type":"text","text":"first"}\n\n');
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const abort = new AbortController();
    const address = server.address();
    let forwarded: AbortSignal | null | undefined;
    try {
      if (!address || typeof address === "string") throw new Error("Expected a loopback port");
      const { mini, shell } = await readyMini(undefined, {
        fetch: (url, init) => {
          forwarded = init?.signal;
          const target = new URL(url);
          target.port = String(address.port);
          return fetch(target, init);
        },
      });
      try {
        const stream = mini.model.complete({ messages: [] }, { signal: abort.signal })[Symbol.asyncIterator]();
        expect(await stream.next()).toMatchObject({ value: { text: "first" }, done: false });
        expect(forwarded).toBe(abort.signal);
        const pending = stream.next();
        abort.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
        await responseClosed;
      } finally {
        shell.close();
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("rejects with the signal's own reason when it was aborted with one, not with a network error", async () => {
    // `fetch` rejects with `signal.reason`: an `AbortError` only when `abort()` was called without a reason.
    const { mini, shell } = await readyMini(undefined, {
      fetch: (_url, init) => (init?.signal?.aborted ? Promise.reject(init.signal.reason) : new Promise<Response>(() => {})),
    });
    try {
      for (const reason of [new Error("left the board"), new DOMException("too slow", "TimeoutError")]) {
        const abort = new AbortController();
        abort.abort(reason);
        const stream = mini.model.complete({ messages: [] }, { signal: abort.signal })[Symbol.asyncIterator]();
        await expect(stream.next()).rejects.toBe(reason);
      }
    } finally {
      shell.close();
    }
  });

  it("yields parsed SSE chunks, merges event names, stops at [DONE]", async () => {
    const { mini, calls } = await readyMini(() => sse('data: {"type":"text","text":"Hel"}\n\n', 'data: {"type":"text","te', 'xt":"lo"}\n\nevent: done\ndata: {"usage":1}\n\ndata: [DONE]\n\ndata: {"type":"text","text":"never"}\n\n'));
    const got: unknown[] = [];
    for await (const c of mini.model.complete({ messages: [{ role: "user", content: "hi" }] })) got.push(c);
    expect(got).toEqual([{ type: "text", text: "Hel" }, { type: "text", text: "lo" }, { type: "done", usage: 1 }]);
    expect(calls[0]!.url).toContain("/api/v1/cap/model/complete");
    expect(calls[0]!.headers.Accept).toBe("text/event-stream");
    expect(calls[0]!.body).toMatchObject({ stream: true, messages: [{ role: "user", content: "hi" }] });
  });

  it("completeText collects text and surfaces stream errors", async () => {
    const ok = await readyMini(() => sse('data: {"type":"text","text":"a"}\n\n', 'data: {"type":"text","text":"b"}\n\n'));
    expect(await ok.mini.model.completeText({ messages: [] })).toBe("ab");
    const bad = await readyMini(() => sse('data: {"type":"error","error":{"message":"rate limited"}}\n\n'));
    await expect(bad.mini.model.completeText({ messages: [] })).rejects.toMatchObject({ code: "upstream_error", message: "rate limited" });
  });

  it("throws the host error when the stream could not start", async () => {
    const { mini } = await readyMini(() => ({ status: 403, json: { error: { code: "capability_not_declared", message: "model not declared" } } }));
    await expect((async () => { for await (const _ of mini.capStream("model", "complete", {})) { /* */ } })()).rejects.toMatchObject({ code: "capability_not_declared" });
  });

  it("an `event: error` frame throws", async () => {
    const { mini } = await readyMini(() => sse('event: error\ndata: {"error":{"code":"upstream_error","message":"boom"}}\n\n'));
    await expect((async () => { for await (const _ of mini.capStream("model", "complete", {})) { /* */ } })()).rejects.toMatchObject({ code: "upstream_error", message: "boom" });
  });

  it("a JSON answer becomes a single chunk", async () => {
    const { mini } = await readyMini(() => ({ json: { hello: 1 } }));
    const got: unknown[] = [];
    for await (const c of mini.capStream("x", "y")) got.push(c);
    expect(got).toEqual([{ hello: 1 }]);
  });
});

describe("pty", () => {
  it("transcript calls host.pty and passes a missing conversation through as null", async () => {
    const found = { agent: "claude", path: "abc.jsonl", lines: "{}\n" };
    const a = await readyMini(() => ({ json: found }));
    expect(await a.mini.pty.transcript("pty_1")).toEqual(found);
    expect(a.calls.map((c) => [c.url.split("/cap/")[1], c.body])).toEqual([["host.pty/transcript", { id: "pty_1" }]]);
    const b = await readyMini(() => ({ json: null }));
    expect(await b.mini.pty.transcript("pty_1")).toBeNull();
  });

  it("keep and setKeep call host.pty", async () => {
    const { mini, calls } = await readyMini(() => ({ json: { mode: "ask", available: true, forcedByEnvironment: false } }));
    expect(await mini.pty.keep()).toMatchObject({ mode: "ask" });
    await mini.pty.setKeep("on");
    expect(calls.map((c) => [c.url.split("/cap/")[1], c.body])).toEqual([["host.pty/keep", {}], ["host.pty/setKeep", { mode: "on" }]]);
  });

  it("spawn/list/kill/resize call host.pty and connect opens the token websocket", async () => {
    FakeWS.instances.length = 0;
    const { mini, calls } = await readyMini((c) => c.url.endsWith("/spawn") ? { json: { id: "pty_1", pid: 42 } } : c.url.endsWith("/list") ? { json: { sessions: [{ id: "pty_1" }] } } : { json: {} }, { WebSocket: FakeWS as never });
    expect(await mini.pty.spawn({ cwd: "/w", cols: 100, rows: 30 })).toMatchObject({ id: "pty_1", pid: 42 });
    expect(calls[0]!.body).toEqual({ cols: 100, rows: 30, cwd: "/w" });
    expect(await mini.pty.list()).toEqual([{ id: "pty_1" }]);
    await mini.pty.resize("pty_1", 90, 20);
    await mini.pty.kill("pty_1");
    expect(calls.slice(2).map((c) => [c.url.split("/cap/")[1], c.body])).toEqual([["host.pty/resize", { id: "pty_1", cols: 90, rows: 20 }], ["host.pty/kill", { id: "pty_1" }]]);

    const conn = mini.pty.connect("pty_1");
    const ws = FakeWS.instances[0]!;
    expect(ws.url).toBe("ws://127.0.0.1:7410/api/v1/ws/pty/pty_1?token=tok_0123456789abcdef");
    expect(ws.binaryType).toBe("arraybuffer");
    // scrollback arriving before anyone listens is replayed
    ws.serverSend(new TextEncoder().encode("old output\r\n").buffer);
    await conn.ready;
    const got: string[] = [];
    conn.onData((d) => got.push(new TextDecoder().decode(d)));
    ws.serverSend(new TextEncoder().encode("new").buffer);
    expect(got).toEqual(["old output\r\n", "new"]);
    // input is a binary frame, resize is a JSON text frame
    conn.send("ls\r");
    conn.resize(120, 40);
    expect(ws.sent[0]).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(ws.sent[0] as Uint8Array)).toBe("ls\r");
    expect(JSON.parse(ws.sent[1] as string)).toEqual({ type: "resize", cols: 120, rows: 40 });
    // exit control frame
    const exits: (number | null)[] = [];
    conn.onExit((c) => exits.push(c));
    ws.serverSend(JSON.stringify({ type: "exit", code: 3 }));
    expect(exits).toEqual([3]);
    conn.onExit((c) => exits.push(c)); // late subscribers still hear about it
    expect(exits).toEqual([3, 3]);
  });
});

describe("host events", () => {
  it("opens the events socket lazily, filters by type, and closes after the last unsubscribe", async () => {
    FakeWS.instances.length = 0;
    const { mini } = await readyMini(() => ({ json: {} }), { WebSocket: FakeWS as never });
    expect(FakeWS.instances).toHaveLength(0);
    mini.on("theme", () => {}); // local events never open a socket
    expect(FakeWS.instances).toHaveLength(0);
    const seen: unknown[] = [];
    const off = mini.on("pty.exit", (e) => seen.push(e));
    expect(FakeWS.instances).toHaveLength(1);
    const ws = FakeWS.instances[0]!;
    expect(ws.url).toBe("ws://127.0.0.1:7410/api/v1/events?token=tok_0123456789abcdef&frames=binary");
    expect(ws.binaryType).toBe("arraybuffer");
    await tick();
    ws.serverSend(JSON.stringify({ type: "pty.exit", at: 1, id: "p" }));
    ws.serverSend(JSON.stringify({ type: "toast", at: 1 }));
    ws.serverSend("not json");
    expect(seen).toEqual([{ type: "pty.exit", at: 1, id: "p" }]);
    off();
    expect(ws.readyState).toBe(3);
  });
});

describe("typed actions", () => {
  it("mini.typed() forwards to invoke/call with the same wire format", async () => {
    type Acts = { "notes.create.v1": { input: { text: string }; output: { id: string } } };
    const { mini, calls } = await readyMini(() => ({ json: { status: "ok", output: { id: "n1" }, invocation: "i" } }));
    const notes = mini.typed<Acts>();
    expect(await notes.call("notes.create.v1", { text: "hi" })).toEqual({ id: "n1" });
    expect((await notes.invoke("notes.create.v1", { text: "x" })).status).toBe("ok");
    expect(calls[0]!.body).toEqual({ action: "notes.create.v1", input: { text: "hi" }, waitMs: 0 });
  });
});

describe("webview", () => {
  const fakeDoc = () => {
    const kids: any[] = [];
    const mk = () => { const el: any = { style: {}, attrs: {} as Record<string, string>, listeners: {} as Record<string, () => void>, setAttribute(k: string, v: string) { el.attrs[k] = v; }, addEventListener(k: string, f: () => void) { el.listeners[k] = f; }, remove() { kids.splice(kids.indexOf(el), 1); } }; return el; };
    const container: any = { appendChild: (e: unknown) => kids.push(e), getBoundingClientRect: () => ({ left: 10, top: 20, width: 300, height: 200 }) };
    return { container, kids, doc: { createElement: mk } as never };
  };

  it("uses the native webview when the host supports it, placing it in window coordinates", async () => {
    const f = fakeDoc();
    const { mini, calls, shell } = await readyMini((c) => c.url.endsWith("/host.webview/create") ? { json: { id: "wv_1" } } : { json: {} }, { document: undefined });
    const p = mini.webview.create({ url: "https://example.com", container: f.container });
    await tick();
    const rq = shell.fromApp.find((m: any) => m.type === "requestRect");
    shell.send({ type: "rect", x: 100, y: 50, w: 900, h: 600, re: rq.id });
    const wv = await p;
    expect(wv.native).toBe(true);
    expect(calls[0]!.body).toEqual({ url: "https://example.com", bounds: { x: 110, y: 70, w: 300, h: 200 }, viewInstance: "i1" });
    await wv.navigate("https://example.org/");
    await wv.setBounds({ x: 1, y: 2, w: 3, h: 4 });
    await wv.close();
    expect(calls.slice(1).map((c) => [c.url.split("/cap/")[1], c.body])).toEqual([
      ["host.webview/navigate", { id: "wv_1", url: "https://example.org/" }],
      ["host.webview/setBounds", { id: "wv_1", bounds: { x: 1, y: 2, w: 3, h: 4 } }],
      ["host.webview/close", { id: "wv_1" }],
    ]);
  });

  it("sends every page op with the view's instance header, never an identity in the body (SDK→HTTP boundary)", async () => {
    // The host takes the caller's identity from this header (api.rs `WEBVIEW_INSTANCE_OPS`); both engines check it
    // against the view the page is bound to, so an op that went without it would be refused after an adoption.
    const { mini, calls } = await readyMini((c) => c.url.endsWith("/host.webview/create") ? { json: { id: "wv_1" } } : { json: {} }, { document: undefined });
    const wv = await mini.webview.create({ url: "https://example.com", bounds: { x: 0, y: 0, w: 1, h: 1 } });
    await wv.navigate("https://example.org/");
    await wv.back(); await wv.forward(); await wv.reload(); await wv.stop();
    await wv.show(); await wv.hide(); await wv.setBounds({ x: 1, y: 2, w: 3, h: 4 });
    await wv.close();
    const ops = calls.slice(1);
    expect(ops.map((c) => c.url.split("/host.webview/")[1])).toEqual(["navigate", "back", "forward", "reload", "stop", "show", "hide", "setBounds", "close"]);
    for (const c of ops) {
      expect(c.headers["X-Mini-Instance"], c.url).toBe("i1");
      expect(c.headers.Authorization, c.url).toBe(`Bearer ${"tok_0123456789abcdef"}`);
      expect(c.body).not.toHaveProperty("viewInstance");
      expect(c.body).not.toHaveProperty("instance");
    }
  });

  it("falls back to an <iframe> in the container on unsupported_role", async () => {
    const f = fakeDoc();
    const { mini } = await readyMini(() => ({ status: 400, json: { error: { code: "unsupported_role", message: "no desktop" } } }), { document: f.doc });
    const p = mini.webview.create({ url: "https://example.com", bounds: { x: 0, y: 0, w: 1, h: 1 }, container: f.container });
    const wv = await p;
    expect(wv.native).toBe(false);
    expect(f.kids).toHaveLength(1);
    expect(f.kids[0].src).toBe("https://example.com");
    expect(f.kids[0].attrs.sandbox).toContain("allow-scripts");
    const events: string[] = [];
    wv.on((e) => events.push(e.kind));
    await wv.navigate("https://example.org/");
    expect(f.kids[0].src).toBe("https://example.org/");
    expect(events).toContain("navigated");
    await expect(wv.back()).rejects.toMatchObject({ code: "unsupported_role" });
    await wv.close();
    expect(f.kids).toHaveLength(0);
  });

  it("rethrows unsupported_role when there is nowhere to put a fallback iframe", async () => {
    const { mini } = await readyMini(() => ({ status: 400, json: { error: { code: "unsupported_role", message: "no desktop" } } }));
    await expect(mini.webview.create({ url: "https://x", bounds: { x: 0, y: 0, w: 1, h: 1 } })).rejects.toMatchObject({ code: "unsupported_role" });
  });
});
