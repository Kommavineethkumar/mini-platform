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

let bridge: typeof import("./bridge"), AppFrame: typeof import("./AppFrame")["AppFrame"], root: HTMLDivElement, mint: import("vitest").MockInstance<typeof import("../api/client")["api"]["appToken"]>;
const posted: Record<string, unknown>[] = [];
beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const client = await import("../api/client");
  await client.bootstrap();
  mint = vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "t", expiresAt: Date.now() + 86_400_000 } as never);
  const win = { postMessage: (d: unknown) => { posted.push(d as Record<string, unknown>); } };
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => win });
  bridge = await import("./bridge"); AppFrame = (await import("./AppFrame")).AppFrame;
});
beforeEach(() => { posted.length = 0; vi.useFakeTimers(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });
const show = (version: string) => act(() => { render(h(AppFrame, { item, app: app(version) }), root); });
const frame = () => root.querySelector("iframe");

const told = () => posted.filter((m) => m.type === "token" || m.state === "discarding").map((m) => m.type);
const running = () => {
  const ctx = bridge.frameById("i1");
  if (!ctx) throw new Error("the frame isn't there");
  ctx.ready = true;
};

it("saves, then changes", async () => {
  show("1.0.0");
  const old = frame();
  running();
  show("1.1.0");
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  // The host has ended the old version's access by now: a save without a fresh token would be refused.
  expect(told()).toEqual(["token", "lifecycle"]);
  expect(posted).toContainEqual(expect.objectContaining({ type: "token", token: "t" }));
  expect(frame()).toBe(old);
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(frame()).not.toBe(old);
});

it("is told to save anyway when no fresh token comes, and doesn't wait for one for long", async () => {
  show("1.0.0");
  const old = frame();
  running();
  mint.mockImplementationOnce(() => new Promise(() => {}));
  show("1.1.0");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(told()).toEqual(["lifecycle"]);
  expect(frame()).toBe(old);
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(frame()).not.toBe(old);
});

it("changes at once when nothing is running that could save", () => {
  show("1.0.0");
  const old = frame();
  show("1.1.0");
  expect(posted.some((m) => m.state === "discarding")).toBe(false);
  expect(frame()).not.toBe(old);
});

it("waits with the new version while the page still holds something that is not saved", async () => {
  const { markUnsaved } = await import("../state/frames");
  show("1.0.0");
  const old = frame();
  running();
  markUnsaved("i1", true);
  show("1.1.0");
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(told()).toEqual(["token", "lifecycle"]);
  expect(frame()).toBe(old);
  await act(async () => { markUnsaved("i1", false); await vi.advanceTimersByTimeAsync(10); });
  expect(frame()).not.toBe(old);
});

// Someone in the middle of typing (docs/design/builder-updates.md, "Getting the new version").
const phase = async (version: string) => {
  show(version);
  running();
  const { setTyping } = await import("../state/unsaved");
  setTyping("i1", true);
};

it("waits for what is being typed, says so, and has the page save again before it goes", async () => {
  const { setTyping } = await import("../state/unsaved");
  const { heldUpdates } = await import("../state/updateHold");
  await phase("1.0.0");
  const old = frame();
  show("1.1.0");
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(frame()).toBe(old);
  expect(heldUpdates.value.has("i1")).toBe(true);
  posted.length = 0;
  await act(async () => { setTyping("i1", false); await vi.advanceTimersByTimeAsync(10); });
  expect(told()).toEqual(["token", "lifecycle"]);
  expect(frame()).toBe(old);
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(frame()).not.toBe(old);
  expect(heldUpdates.value.has("i1")).toBe(false);
});

it("goes at once when they press Open it now", async () => {
  const { openNow, setOpenNow } = await import("../state/updateHold");
  await phase("1.0.0");
  const old = frame();
  show("1.1.0");
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  await act(async () => { setOpenNow("i1"); await vi.advanceTimersByTimeAsync(1500); });
  expect(frame()).not.toBe(old);
  expect(openNow.value.size).toBe(0);
});
