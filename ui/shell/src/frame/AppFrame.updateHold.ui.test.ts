// @vitest-environment happy-dom
// An app that gets a new version while it is open: its running document is told to save, stays for 300 ms, then the new one opens.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../api/client";

const HOST = "http://127.0.0.1:7410";
const app = (version: string) => ({
  id: "dev.test.pad", version, enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: version, installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: "dev.test.pad", name: "Pad", version, entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Pad", slots: ["pane"] }], capabilities: [], actions: [] },
}) as unknown as ShellApp;
const item = { id: "i1", appId: "dev.test.pad", viewId: "main", slot: "pane" } as never;

let bridge: typeof import("./bridge"), AppFrame: typeof import("./AppFrame")["AppFrame"], root: HTMLDivElement;
const posted: Record<string, unknown>[] = [];
beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "t", expiresAt: Date.now() + 86_400_000 } as never);
  const win = { postMessage: (d: unknown) => { posted.push(d as Record<string, unknown>); } };
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => win });
  bridge = await import("./bridge"); AppFrame = (await import("./AppFrame")).AppFrame;
});
beforeEach(() => { posted.length = 0; vi.useFakeTimers(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });
const show = (version: string) => act(() => { render(h(AppFrame, { item, app: app(version) }), root); });
const frame = () => root.querySelector("iframe");

it("saves, then changes", () => {
  show("1.0.0");
  const old = frame();
  const ctx = bridge.frameById("i1");
  if (!ctx) throw new Error("the frame isn't there");
  ctx.ready = true;
  show("1.1.0");
  expect(posted).toContainEqual(expect.objectContaining({ type: "lifecycle", state: "discarding" }));
  expect(frame()).toBe(old);
  act(() => { vi.advanceTimersByTime(300); });
  expect(frame()).not.toBe(old);
});

it("changes at once when nothing is running that could save", () => {
  show("1.0.0");
  const old = frame();
  show("1.1.0");
  expect(posted.some((m) => m.state === "discarding")).toBe(false);
  expect(frame()).not.toBe(old);
});
