// A pop-out Browser's startup on the real SDK: the shell posts its queued hand-offs right after `init`, before the
// Browser (Main's one-time wiring) has installed its `view.params` listener. They must not be dropped, must not be
// answered before a listener got them, and must apply after the init params, in order.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { createMini, type BridgeEnv } from "@mini/sdk";

const tabs = signal<unknown>({ tabs: [{ id: "a", url: "https://a.example/" }, { id: "b", url: "https://b.example/" }, { id: "c", url: "https://c.example/" }] });
const owners = signal<unknown>({}), pages = signal<unknown>({});
const log: string[] = [];
const activate = vi.fn(), openTab = vi.fn(), openBrowserView = vi.fn();
const takePage = vi.fn(async (id: string) => { log.push(id); await new Promise((r) => setTimeout(r, 3)); });
vi.mock("./pages", () => ({ owners, pages, takePageCommitted: takePage }));
vi.mock("./state", () => ({ tabs, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab }));
vi.mock("./mini", () => ({ openBrowserView, viewInstance: () => "pop_win_2" }));
const { handleViewParams } = await import("./viewHandoff");

const INIT = {
  hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.mini.browser", version: "1.0.0" },
  context: { workspace: "local:ws_1" }, theme: "dark", settings: {},
};

/** A pop-out shell: answers `hello` with `init`, then at once posts the hand-offs it queued while the view loaded. */
function popShell(cold: Record<string, unknown>, queued: Record<string, unknown>[]) {
  const ch = new MessageChannel();
  const fromApp: any[] = [];
  const listeners = new Set<(d: unknown, fromParent: boolean) => void>();
  ch.port2.onmessage = (e) => {
    fromApp.push(e.data);
    if (e.data?.type !== "hello" || fromApp.filter((m) => m.type === "hello").length > 1) return;
    ch.port2.postMessage({ mini: 1, type: "init", ...INIT, view: { id: "main", instance: "pop_win_2", slot: "window", params: cold, resume: false } });
    queued.forEach((params, n) => ch.port2.postMessage({ mini: 1, type: "command", name: "view.params", id: `h${n}`, args: { ...params, params } }));
  };
  ch.port1.onmessage = (e) => listeners.forEach((cb) => cb(e.data, true));
  const bridge: BridgeEnv = { parent: { postMessage: (m) => ch.port1.postMessage(m) }, isTop: false, listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; } };
  return { bridge, fromApp };
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const root = { classList: { toggle() {} } };

beforeEach(() => { log.length = 0; vi.clearAllMocks(); });

it("applies hand-offs queued before the listener existed after the init params, in order, answering each only once applied", async () => {
  const shell = popShell({ tabId: "a", moveTab: true }, [{ tabId: "b", moveTab: true }, { tabId: "c", moveTab: true }]);
  const mini = createMini({ bridge: shell.bridge, fetch: (async () => new Response("{}")) as typeof fetch, root } as never);
  await mini.ready();
  await tick(10); // Main has not mounted yet: the hand-offs have arrived and wait in the SDK
  expect(shell.fromApp.filter((m) => m.type === "commandResult")).toEqual([]);
  expect(mini.view.params).toEqual({ tabId: "c", moveTab: true }); // the property is the latest params at once (SDK compatibility)

  // Main's one-time wiring: one listener applies the init params (handed over as it subscribes) and every hand-off.
  mini.onViewParams((p, h) => handleViewParams(p, { resume: h.resume, id: h.id, redelivered: h.redelivered }));
  // Wait for the last answer, not for a fixed time: each hand-off is a chain of timers, KV round trips and a message back
  // through the channel, and a flat 40 ms ran out under the gate's load with `h1` applied but its answer still in flight.
  await vi.waitFor(() => expect(shell.fromApp.filter((m) => m.type === "commandResult")).toHaveLength(2), { timeout: 5000, interval: 5 });

  expect(log).toEqual(["a", "b", "c"]);
  // Answered only once applied (explicit completion), in order.
  expect(shell.fromApp.filter((m) => m.type === "commandResult").map((m) => [m.re, m.output])).toEqual([["h0", { received: true, applied: true }], ["h1", { received: true, applied: true }]]);
});
