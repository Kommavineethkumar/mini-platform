import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RelayRpc } from "../src/relayRpc";
import { HostClient } from "../src/http";
import { isRecord } from "../src/protocol";

const HOST = "https://mini.example.com";
const PATH = "/api/v1/status";
const HELLO = { type: "hello", protocol: 1, maxInFlight: 16, maxBody: 1_048_576 };

class Socket {
  static all: Socket[] = [];
  readyState = 0;
  sent: string[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { Socket.all.push(this); }
  open() { this.readyState = 1; }
  send(data: string) {
    if (this.readyState !== 1) throw new Error("closed");
    this.sent.push(data);
  }
  close() { this.readyState = 3; this.onclose?.(); }
  message(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  frame(index = 0) {
    const frame: unknown = JSON.parse(this.sent[index]);
    if (!isRecord(frame) || typeof frame.id !== "string") throw new Error("Invalid request frame");
    return { id: frame.id, method: frame.method, path: frame.path, body: frame.body, instance: frame.instance };
  }
  reply(index = 0, status = 200, body: unknown = { ws: true }) { this.message({ id: this.frame(index).id, status, body }); }
}

const clients: RelayRpc[] = [];
function client(host = HOST, instance?: string) {
  const relay = new RelayRpc(host, "tok one&two", instance);
  clients.push(relay);
  const http = vi.fn(async () => new Response('{"http":true}', { status: 200 }));
  const send = (method = "GET", body?: unknown, init?: RequestInit) => relay.request(method, PATH, body, init, http);
  return { relay, http, send };
}
async function ready(hello = HELLO) {
  const c = client();
  await c.send();
  const socket = Socket.all.at(-1)!;
  socket.open(); socket.message(hello);
  c.http.mockClear();
  return { ...c, socket };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  Socket.all = [];
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", {});
  vi.stubGlobal("WebSocket", Socket);
});
afterEach(() => {
  for (const relay of clients.splice(0)) relay.dispose();
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("RelayRpc negotiation and fallback", () => {
  it.each(["/api/v1/apps/a%2Fb/settings", "/api/v1/status?filter=a=b", "/api/v1/status?fields[]=a", "/api/v1/../v1/status", "/licenses/NOTICE"])("keeps valid HTTP-only URL forms on HTTP after negotiation: %s", async (path) => {
    const c = await ready();
    expect(await (await c.relay.request("GET", path, undefined, undefined, c.http)).json()).toEqual({ http: true });
    expect(c.socket.sent).toHaveLength(0);
    expect(c.http).toHaveBeenCalledTimes(1);
  });

  it("connects lazily to the guarded endpoint and immediately uses HTTP while unavailable", async () => {
    const c = client();
    expect(Socket.all).toHaveLength(0);
    expect(await (await c.send("POST", { edit: 1 })).json()).toEqual({ http: true });
    const socket = Socket.all[0];
    const url = new URL(socket.url);
    expect(url.origin).toBe("wss://mini.example.com");
    expect(url.pathname).toBe("/_relay/rpc");
    expect(url.searchParams.get("token")).toBe("tok one&two");
    socket.close();
    await c.send("POST", { edit: 2 });
    expect(c.http).toHaveBeenCalledTimes(2);
    expect(socket.sent).toEqual([]);
  });

  it("requires a valid hello, not just an open socket", async () => {
    const c = client();
    await c.send();
    const socket = Socket.all[0]; socket.open();
    await c.send("POST", { edit: true });
    expect(socket.sent).toHaveLength(0);
    socket.message(HELLO);
    const p = c.send(); socket.reply();
    expect(await (await p).json()).toEqual({ ws: true });
    expect(c.http).toHaveBeenCalledTimes(2);
  });

  it.each([
    { ...HELLO, protocol: 2 }, { ...HELLO, maxInFlight: 0 }, { ...HELLO, maxBody: -1 },
    { ...HELLO, maxInFlight: 1.5 }, { type: "hello", protocol: 1 }, { id: "wrong", status: 200, body: {} },
  ])("opens the circuit on invalid negotiation: %j", async (hello) => {
    const c = client(); await c.send();
    const socket = Socket.all[0]; socket.open(); socket.message(hello);
    vi.advanceTimersByTime(86_400_000);
    await c.send();
    expect(Socket.all).toHaveLength(1);
    expect(socket.readyState).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("falls back when WebSocket construction is unavailable", async () => {
    vi.stubGlobal("WebSocket", class { constructor() { throw new Error("blocked by policy"); } });
    const c = client();
    expect(await (await c.send("POST")).json()).toEqual({ http: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["http://mini.example.com", "https://localhost", "https://sub.localhost", "https://localhost.", "https://127.0.0.2", "https://[::1]", "https://[::ffff:127.0.0.1]", "https://0.0.0.0"]) ("keeps local transport on HTTP: %s", async (host) => {
    const c = client(host); await c.send();
    expect(c.http).toHaveBeenCalledOnce();
    expect(Socket.all).toHaveLength(0);
  });

  it.each(["window", "document", "WebSocket"])("keeps CLI/worker contexts on HTTP without %s", async (name) => {
    vi.stubGlobal(name, undefined);
    const c = client(); await c.send();
    expect(Socket.all).toHaveLength(0);
  });
});

describe("RelayRpc dispatch", () => {
  it("matches simultaneous, out-of-order responses with unique string ids and preserves instance", async () => {
    const c = client(HOST, "view_42"); await c.send();
    const socket = Socket.all[0]; socket.open(); socket.message(HELLO); c.http.mockClear();
    const first = c.send("POST", { n: 1 });
    const second = c.send("POST", { n: 2 });
    expect(socket.frame(0)).toMatchObject({ method: "POST", path: PATH, body: { n: 1 }, instance: "view_42" });
    expect(socket.frame(0).id).not.toBe(socket.frame(1).id);
    socket.reply(1, 201, { n: 2 }); socket.reply(0, 200, { n: 1 });
    expect(await (await first).json()).toEqual({ n: 1 });
    expect(await (await second).json()).toEqual({ n: 2 });
    expect(c.http).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404, 409, 500])("returns ordinary HTTP errors unchanged: %s", async (status) => {
    const { send, socket, http } = await ready();
    const p = send("POST");
    socket.reply(0, status, { error: { code: "use_http", message: "host denied", detail: { reason: "sealed_locked" } } });
    const response = await p;
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code: "use_http", message: "host denied" } });
    expect(http).not.toHaveBeenCalled();
  });

  it("uses HTTP for an explicit pre-dispatch use_http response, including mutations", async () => {
    const { send, socket, http } = await ready();
    const p = send("POST", { edit: true });
    socket.message({ id: socket.frame().id, status: 0, code: "use_http" });
    expect(await (await p).json()).toEqual({ http: true });
    expect(http).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses HTTP immediately at capacity, without queuing mutations", async () => {
    const { send, socket, http } = await ready({ ...HELLO, maxInFlight: 99 });
    const pending = Array.from({ length: 16 }, () => send("POST"));
    const results = Promise.all(pending);
    await send("POST");
    expect(socket.sent).toHaveLength(16);
    expect(http).toHaveBeenCalledOnce();
    for (let i = 0; i < 16; i++) socket.reply(i);
    await results;
    expect(socket.sent).toHaveLength(16);
  });

  it("enforces the negotiated UTF-8 frame limit", async () => {
    const { send, socket, http } = await ready({ ...HELLO, maxBody: 180 });
    const p = send("POST", { text: "x".repeat(80) }); socket.reply(); await p;
    await send("POST", { text: "界".repeat(80) });
    expect(socket.sent).toHaveLength(1);
    expect(http).toHaveBeenCalledOnce();
  });

  it("caps the advertised body limit at 1 MiB", async () => {
    const { send, socket, http } = await ready({ ...HELLO, maxBody: 10_000_000 });
    await send("POST", { text: "x".repeat(1_048_576) });
    expect(socket.sent).toHaveLength(0); expect(http).toHaveBeenCalledOnce();
  });

  it.each<RequestInit>([
    { headers: { "X-Custom": "value" } }, { body: "override" }, { method: "DELETE" },
    { credentials: "include" }, { cache: "no-store" }, { redirect: "manual" }, { keepalive: true },
  ])("preserves arbitrary fetch overrides by using HTTP: %j", async (init) => {
    const { send, socket, http } = await ready(); await send("POST", {}, init);
    expect(socket.sent).toHaveLength(0); expect(http).toHaveBeenCalledOnce();
  });

  it("keeps raw bodies and streams on HTTP", async () => {
    const { send, socket, http } = await ready();
    for (const body of [new FormData(), new Blob(["raw"]), new Uint8Array([1]), new URLSearchParams("q=x"), new ReadableStream()]) await send("POST", body);
    expect(socket.sent).toHaveLength(0); expect(http).toHaveBeenCalledTimes(5);
  });

  it("leaves GET/HEAD bodies to fetch's validation", async () => {
    const { send, socket, http } = await ready();
    await send("GET", {}); await send("HEAD", null);
    expect(socket.sent).toHaveLength(0); expect(http).toHaveBeenCalledTimes(2);
  });

  it("preserves JSON serialization semantics", async () => {
    const { send, socket } = await ready();
    const parse = vi.spyOn(JSON, "parse");
    const p = send("POST", { absent: undefined, toJSON(key: string) { return { key, value: 1 }; } });
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    expect(socket.frame().body).toEqual({ key: "", value: 1 });
    socket.reply(0, 204, null); expect(await (await p).text()).toBe("");
  });
});

describe("RelayRpc cancellation, failures and identity", () => {
  it("aborts before send without dispatching HTTP or connecting", async () => {
    const { send, http } = client();
    const controller = new AbortController(); controller.abort();
    await expect(send("POST", {}, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(http).not.toHaveBeenCalled(); expect(Socket.all).toHaveLength(0);
  });

  it("aborts after send without replay, retaining the in-flight slot until the reply", async () => {
    const { send, socket, http } = await ready({ ...HELLO, maxInFlight: 1 });
    const controller = new AbortController();
    const p = send("POST", {}, { signal: controller.signal });
    const assertion = expect(p).rejects.toMatchObject({ name: "AbortError" }); controller.abort(); await assertion;
    await send("POST"); expect(http).toHaveBeenCalledOnce(); expect(socket.sent).toHaveLength(1);
    socket.reply();
    const next = send("POST"); socket.reply(1); await next;
    expect(http).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });

  it.each([null, "cancelled", { reason: "caller cancelled" }])("preserves the exact AbortSignal reason: %j", async (reason) => {
    const { send, socket, http } = await ready();
    const before = new AbortController(); before.abort(reason);
    await expect(send("POST", {}, { signal: before.signal })).rejects.toBe(reason);
    const after = new AbortController();
    const p = send("POST", {}, { signal: after.signal });
    const assertion = expect(p).rejects.toBe(reason); after.abort(reason); await assertion;
    socket.close(); expect(http).not.toHaveBeenCalled();
  });

  it("never replays a disconnected mutation while reads safely fall back", async () => {
    const { send, socket, http } = await ready();
    const mutation = send("POST", { edit: true }); const read = send(); const head = send("HEAD");
    const assertion = expect(mutation).rejects.toMatchObject({ code: "network_error", status: 0, message: expect.stringContaining("unknown") });
    socket.close(); await assertion;
    expect(await (await read).json()).toEqual({ http: true }); await head;
    expect(http).toHaveBeenCalledTimes(2);
    expect(socket.sent).toHaveLength(3); expect(vi.getTimerCount()).toBe(0);
  });

  it("never replays a timed-out mutation and falls back for the read", async () => {
    const { send, socket, http } = await ready();
    const mutation = send("DELETE"); const read = send();
    const assertion = expect(mutation).rejects.toMatchObject({ code: "network_error" });
    vi.advanceTimersByTime(30_000); await assertion; await read;
    expect(socket.readyState).toBe(3); expect(http).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });

  it("treats send exceptions as unknown outcomes for mutations", async () => {
    const { send, socket, http } = await ready();
    vi.spyOn(socket, "send").mockImplementation(() => { throw new Error("write failed"); });
    await expect(send("POST")).rejects.toMatchObject({ code: "network_error" });
    expect(http).not.toHaveBeenCalled();
  });

  it("rejects a synchronous HTTP fallback error without stranding other calls", async () => {
    const { relay, send, socket } = await ready();
    const failed = relay.request("GET", PATH, undefined, undefined, () => { throw new Error("HTTP failed"); });
    const other = send();
    const assertion = expect(failed).rejects.toThrow("HTTP failed");
    socket.close(); await assertion; await other;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("honors an abort that occurs during JSON serialization", async () => {
    const { send, socket, http } = await ready();
    const controller = new AbortController();
    await expect(send("POST", { toJSON() { controller.abort(); return {}; } }, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(socket.sent).toHaveLength(0); expect(http).not.toHaveBeenCalled();
  });

  it("safely uses HTTP if serialization rotates the socket identity before send", async () => {
    const { relay, send, socket, http } = await ready();
    await send("POST", { toJSON() { relay.setToken("new"); return {}; } });
    expect(socket.sent).toHaveLength(0); expect(http).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("invalidates pending work on token renewal and ignores old socket messages", async () => {
    const { relay, send, socket, http } = await ready();
    const staleMessage = socket.onmessage;
    const mutation = send("POST"); const read = send();
    const mutationCheck = expect(mutation).rejects.toMatchObject({ code: "network_error" });
    const readCheck = expect(read).rejects.toMatchObject({ code: "network_error" });
    relay.setToken("renewed token"); await mutationCheck; await readCheck;
    expect(socket.readyState).toBe(3); expect(http).not.toHaveBeenCalled();
    await send();
    const next = Socket.all[1]; next.open(); next.message(HELLO); http.mockClear();
    expect(new URL(next.url).searchParams.get("token")).toBe("renewed token");
    const p = send("POST");
    staleMessage?.({ data: JSON.stringify({ id: next.frame().id, status: 200, body: { stale: true } }) });
    next.reply(0, 200, { fresh: true });
    expect(await (await p).json()).toEqual({ fresh: true });
    expect(http).not.toHaveBeenCalled();
  });

  it("retains a healthy socket when the token is unchanged", async () => {
    const { relay, send, socket } = await ready(); relay.setToken("tok one&two");
    const p = send(); socket.reply(); await p; expect(Socket.all).toHaveLength(1);
  });

  it("reconnects on demand after jittered cooldown and stops after three failures", async () => {
    const c = client(); await c.send(); Socket.all[0].close();
    await c.send(); expect(Socket.all).toHaveLength(1);
    vi.advanceTimersByTime(999); await c.send(); expect(Socket.all).toHaveLength(1);
    vi.advanceTimersByTime(1); await c.send(); expect(Socket.all).toHaveLength(2);
    Socket.all[1].close(); vi.advanceTimersByTime(1_999); await c.send(); expect(Socket.all).toHaveLength(2);
    vi.advanceTimersByTime(1); await c.send(); expect(Socket.all).toHaveLength(3);
    Socket.all[2].close(); vi.advanceTimersByTime(86_400_000); await c.send();
    expect(Socket.all).toHaveLength(3); expect(vi.getTimerCount()).toBe(0);
  });

  it("times out a missing hello without leaving a periodic timer", async () => {
    const c = client(); await c.send();
    vi.advanceTimersByTime(5_000);
    expect(Socket.all[0].readyState).toBe(3); expect(vi.getTimerCount()).toBe(0);
    await c.send(); expect(Socket.all).toHaveLength(1);
    vi.advanceTimersByTime(1_000); await c.send(); expect(Socket.all).toHaveLength(2);
  });
});

describe("HostClient integration", () => {
  it("preserves error mapping, instance, HTTP fallback signals and renewed tokens", async () => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{"http":true}'));
    const host = new HostClient(HOST, "old", fetcher, "view_1");
    await host.request("GET", PATH);
    const socket = Socket.all[0]; socket.open(); socket.message(HELLO); fetcher.mockClear();
    const p = host.request("POST", PATH, {});
    socket.reply(0, 403, { error: { code: "forbidden", message: "Denied", detail: { why: "policy" } } });
    await expect(p).rejects.toMatchObject({ code: "forbidden", status: 403, message: "Denied", detail: { why: "policy" } });
    expect(socket.frame().instance).toBe("view_1");
    const signal = new AbortController().signal;
    const read = host.request("GET", PATH, undefined, { signal }); socket.close(); await read;
    expect(fetcher).toHaveBeenCalledWith(`${HOST}${PATH}`, expect.objectContaining({ signal }));
    host.setToken("new"); await host.request("GET", PATH);
    expect(new URL(Socket.all[1].url).searchParams.get("token")).toBe("new");
    expect(fetcher.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ Authorization: "Bearer new", "X-Mini-Instance": "view_1" });
    Socket.all[1].close();
  });

  it("leaves raw/fetch untouched even when Relay is ready", async () => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}"));
    const host = new HostClient(HOST, "token", fetcher);
    await host.raw("GET", PATH); await host.fetch(PATH);
    expect(Socket.all).toHaveLength(0);
    await host.request("GET", PATH);
    const socket = Socket.all[0]; socket.open(); socket.message(HELLO); fetcher.mockClear();
    await host.raw("POST", PATH, {}); await host.fetch(PATH);
    expect(fetcher).toHaveBeenCalledTimes(2); expect(socket.sent).toHaveLength(0);
    socket.close();
  });
});
