// @vitest-environment happy-dom
// What an app made in Builder asks Mini to tell it. Mini keeps only the last list a page sends, and the team's records and
// another app's records each ask, in whichever order they start.
import { afterEach, expect, it, vi } from "vitest";
import { installedHost } from "../src/core/installedRuntime";

const TEAM = ["portal.collab.ops", "portal.collab.presence"];
const listen = window.addEventListener.bind(window), listening: [string, EventListener, unknown][] = [];
afterEach(() => {
  for (const [type, fn, how] of listening.splice(0)) window.removeEventListener(type, fn, how as boolean);
  vi.unstubAllGlobals();
});

async function opened(init: Record<string, unknown> = {}) {
  const shell = { postMessage: vi.fn() };
  vi.stubGlobal("parent", shell);
  // Taken off again after each test: a page answers Mini alone.
  vi.stubGlobal("addEventListener", (type: string, fn: EventListener, how?: boolean) => { listening.push([type, fn, how]); listen(type, fn, how); });
  const host = installedHost();
  const tell = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { source: shell as never, data: { mini: 1, ...data } }));
  tell({ type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1", context: { workspace: "ws_1" }, app: { id: "acme.desk-1a2b3c" }, ...init });
  const bridge = await host.bridge();
  const asked = () => shell.postMessage.mock.calls.map((c) => c[0] as { type: string; types?: string[] }).filter((m) => m.type === "events.sub");
  return { host, bridge, tell, asked };
}

it("still hears of teammates' changes once it reads another app's records", async () => {
  const { host, bridge, tell, asked } = await opened();
  const heard: unknown[] = [], other: unknown[] = [];
  bridge?.on("host.event", (m) => heard.push(m.event));
  bridge?.post("events.sub", { types: TEAM });
  host.onSharedEvent((e) => other.push(e));
  await vi.waitFor(() => expect(asked()).toHaveLength(2));
  expect(new Set(asked().at(-1)?.types)).toEqual(new Set([...TEAM, "app.event"]));
  tell({ type: "host.event", event: { type: "portal.collab.ops" } });
  tell({ type: "host.event", event: { type: "app.event", name: "shared.data", data: { watchId: "w1", changed: true } } });
  expect(heard).toContainEqual({ type: "portal.collab.ops" });
  expect(other).toEqual([{ watchId: "w1", changed: true }]);
});

it("still hears of the other app's records when the team's start after them", async () => {
  const { host, bridge, asked } = await opened();
  host.onSharedEvent(() => {});
  await vi.waitFor(() => expect(asked()).toHaveLength(1));
  bridge?.post("events.sub", { types: TEAM });
  expect(new Set(asked().at(-1)?.types)).toEqual(new Set(["app.event", ...TEAM]));
});

it.each([[{ remindsDue: true }, true], [{}, false]])("knows whether this Mini tells people of due records itself, which an older one never says (%o)", async (init, tells) => {
  expect((await opened(init)).bridge?.init().remindsDue).toBe(tells);
});
