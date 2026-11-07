import { describe, expect, it } from "vitest";
import { proxiedWsUrl, type SocketLike } from "../src/cdp";
import { ChromiumEngine, EngineError, chromeArgs } from "../src/engine";

/** A fake browser endpoint: answers the CDP commands the engine sends, records them. */
class FakeSocket implements SocketLike {
  readyState = 1;
  onopen: ((ev: any) => void) | null = null;
  onmessage: ((ev: { data: any }) => void) | null = null;
  onclose: ((ev: any) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  sent: any[] = [];
  history = { currentIndex: 1, entries: [{ id: 1 }, { id: 2 }, { id: 3 }] };
  constructor(readonly url: string) { setTimeout(() => this.onopen?.({}), 0); }
  push(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  send(data: string) {
    const m = JSON.parse(data);
    this.sent.push(m);
    const reply = (result: unknown) => queueMicrotask(() => this.push({ id: m.id, result, sessionId: m.sessionId }));
    switch (m.method) {
      case "Target.createTarget": return reply({ targetId: "T1" });
      case "Target.attachToTarget": return reply({ sessionId: "S1" });
      case "Page.getFrameTree": return reply({ frameTree: { frame: { id: "F1" } } });
      case "Page.getNavigationHistory": return reply(this.history);
      case "Runtime.evaluate": return reply({ result: { value: 42 } });
      default: return reply({});
    }
  }
  close() { this.onclose?.({}); }
}

function setup() {
  const calls: any[] = [];
  let sock: FakeSocket | null = null;
  const cap = async (c: string, op: string, args?: any): Promise<any> => {
    calls.push({ c, op, args });
    if (op === "probe") return { commands: [{ command: "${dataDir}/engine/chrome-linux64/chrome", path: null }, { command: "google-chrome", path: "/usr/bin/google-chrome" }] };
    if (op === "start") return { service: { id: "chromium", port: 9333, proxy: "/api/v1/service/dev.mini.browser-chromium/chromium", pid: 7, running: true, command: args.command, path: "/usr/bin/google-chrome" } };
    if (op === "status") return { service: { stats: { memoryBytes: 1, cpuMs: 2, processes: 3 } } };
    return {};
  };
  const f = (async (url: string, init: any) => {
    calls.push({ fetch: url, auth: init?.headers?.Authorization });
    return { ok: true, status: 200, json: async () => ({ Browser: "Chrome/153.0", webSocketDebuggerUrl: "ws://127.0.0.1:9333/devtools/browser/B1" }) } as any;
  }) as unknown as typeof fetch;
  const start = () => ChromiumEngine.start({ cap: cap as any, hostUrl: "http://127.0.0.1:7410", token: () => "tok", fetch: f, socket: (u) => (sock = new FakeSocket(u)) });
  return { calls, start, sock: () => sock! };
}

describe("ChromiumEngine", () => {
  it("starts the declared engine through host.service and connects through the proxy", async () => {
    const t = setup();
    const e = await t.start();
    const start = t.calls.find((c) => c.op === "start");
    expect(start.args.command).toBe("google-chrome");
    expect(start.args.args).toContain("--remote-debugging-port=${port}");
    expect(t.calls.find((c) => c.fetch)).toEqual({ fetch: "http://127.0.0.1:7410/api/v1/service/dev.mini.browser-chromium/chromium/json/version", auth: "Bearer tok" });
    expect(t.sock().url).toBe("ws://127.0.0.1:7410/api/v1/service/dev.mini.browser-chromium/chromium/devtools/browser/B1?token=tok");
    expect(e.product).toBe("Chrome/153.0");
  });

  it("implements the host.webview op set over CDP", async () => {
    const t = setup();
    const e = await t.start();
    const events: any[] = [];
    e.on((ev) => events.push(ev));
    const { id } = await e.create({ url: "http://127.0.0.1:1/x", bounds: { x: 0, y: 0, w: 640, h: 480 } });
    expect(id).toBe("T1");
    const methods = t.sock().sent.map((m) => m.method);
    expect(methods).toEqual(expect.arrayContaining(["Target.createTarget", "Target.attachToTarget", "Page.enable", "Emulation.setDeviceMetricsOverride", "Page.navigate"]));
    expect(t.sock().sent.find((m) => m.method === "Page.navigate").sessionId).toBe("S1");
    await e.show({ id });
    expect(t.sock().sent.some((m) => m.method === "Page.startScreencast" && m.params.maxWidth === 640)).toBe(true);
    await e.back({ id });
    expect(t.sock().sent.find((m) => m.method === "Page.navigateToHistoryEntry").params.entryId).toBe(1);
    expect(await e.eval({ id, script: "6*7" })).toEqual({ result: 42 });

    // Events from the browser become host.webview events; frames are acked and delivered.
    const frames: any[] = [];
    e.onFrame((f) => frames.push(f));
    const s = t.sock();
    s.push({ method: "Page.frameNavigated", sessionId: "S1", params: { frame: { id: "F1", url: "http://127.0.0.1:1/y" } } });
    s.push({ method: "Target.targetInfoChanged", params: { targetInfo: { targetId: "T1", title: "Y", url: "http://127.0.0.1:1/y" } } });
    s.push({ method: "Page.screencastFrame", sessionId: "S1", params: { data: "AAAA", sessionId: 5, metadata: { deviceWidth: 640, deviceHeight: 480 } } });
    expect(events.map((x) => x.event)).toEqual(expect.arrayContaining(["loading", "navigated", "title"]));
    expect(frames).toHaveLength(1);
    expect(s.sent.find((m) => m.method === "Page.screencastFrameAck").params.sessionId).toBe(5);
    expect(e.list().webviews).toEqual([{ id: "T1", url: "http://127.0.0.1:1/y", title: "Y", loading: true }]);

    s.push({ method: "Target.targetDestroyed", params: { targetId: "T1" } });
    expect(events.at(-1)).toEqual({ event: "closed", id: "T1" });
    expect(e.list().webviews).toEqual([]);
  });

  it("explains a missing engine", async () => {
    const cap = async () => ({ commands: [{ command: "chromium", path: null }] });
    await expect(ChromiumEngine.start({ cap: cap as any, hostUrl: "http://h", token: () => "" })).rejects.toBeInstanceOf(EngineError);
  });

  it("builds flags and proxy URLs", () => {
    expect(chromeArgs({ noSandbox: true })).toContain("--no-sandbox");
    expect(chromeArgs()).not.toContain("--no-sandbox");
    expect(proxiedWsUrl("ws://127.0.0.1:1/devtools/page/X", "http://127.0.0.1:7410/", "/api/v1/service/a/b", "t k")).toBe("ws://127.0.0.1:7410/api/v1/service/a/b/devtools/page/X?token=t%20k");
  });
});
