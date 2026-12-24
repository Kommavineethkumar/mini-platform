// @vitest-environment happy-dom
// A send with `beside: true` (CONTRACT § 3.8): after a press, the view opens next to what is on screen when a pane fits. The host
// opens the view, so the ask waits here for the `view.open` that comes back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import { columns, type ShellLayout } from "./layout";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});
const { apps, closeView, focusedId, handleEvent, layout, openView, winW } = await import("./store");
const { sendIntent } = await import("../frame/IntentChooser");
const { BESIDE_ASK_MS, expectBeside, takeBesideSend } = await import("./besideSend");
const { parseAppMessage } = await import("./bridgeMsg");

const TERMINAL = "dev.mini.terminal", BROWSER = "dev.mini.browser", EDITOR = "dev.mini.editor";
const app = (id: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name: id, capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: id, slots: ["pane", "full-page"], default: "pane" }] } }) as never;
const cols = () => columns(layout.value).map((c) => c.appId);
let ok = true;
beforeEach(() => {
  ok = true;
  winW.value = 1600;
  const handler: IntentHandler = { id: `${BROWSER}/view:main`, appId: BROWSER, appName: "Browser", title: "Open", intent: "open.url", kind: "view", view: "main", icon: "/x.svg" };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/intents/deliver")) {
      if (!ok) return { ok: false, status: 500, json: async () => ({ error: { code: "internal", message: "no" } }) };
      // What the host says of it: nothing about where.
      handleEvent({ type: "view.open", at: 0, appId: BROWSER, viewId: "main", params: { intent: "open.url", data: JSON.parse(String(init?.body)).data } } as never);
      return { ok: true, json: async () => ({ ok: true, status: "opened" }) };
    }
    return { ok: true, json: async () => (url.includes("/api/v1/intents") ? { handlers: [handler] } : {}) };
  }));
  apps.value = [app(TERMINAL), app(BROWSER), app(EDITOR)];
  layout.value = { mode: 1, items: [] } as ShellLayout; focusedId.value = null;
  openView({ appId: TERMINAL });
});
afterEach(() => { for (const i of [...layout.value.items]) closeView(i.id); apps.value = []; takeBesideSend(BROWSER, "main"); vi.unstubAllGlobals(); });
const send = (pressed: boolean, beside: boolean) => sendIntent(TERMINAL, "open.url", { url: "http://localhost:8000/" }, false, undefined, undefined, undefined, undefined, false, pressed, beside);

it("opens beside the sender after a press, and brings one that is open forward where it is", async () => {
  expect((await send(true, true)).ok).toBe(true);
  expect(cols()).toEqual([TERMINAL, BROWSER]);
  await send(true, true);
  expect(cols()).toEqual([TERMINAL, BROWSER]);
});

it("opens in front, as before, without a press, without the wish, or without room", async () => {
  await send(false, true);
  expect(cols()).toEqual([BROWSER]);
  openView({ appId: TERMINAL });
  await send(true, false);
  expect(cols()).toEqual([BROWSER]);
  openView({ appId: TERMINAL });
  winW.value = 600;
  await send(true, true);
  expect(cols()).toEqual([BROWSER]);
});

it("a wish that came to nothing does not move a view opened later", async () => {
  ok = false;
  await send(true, true);
  openView({ appId: BROWSER, viewId: "main" });
  expect(cols()).toEqual([BROWSER]);
  expectBeside(BROWSER, "main", 0);
  expect(takeBesideSend(BROWSER, "main", BESIDE_ASK_MS + 1)).toBe(false);
});

it("the bridge takes `beside` only as true", () => {
  const win = {} as Window;
  const msg = (beside: unknown) => parseAppMessage({ data: { mini: 1, type: "intent.send", id: "i", intent: "open.url", data: { url: "http://localhost:1/" }, beside }, source: win, origin: "null" } as never, win, "http://127.0.0.1:7410");
  expect(msg(true)).toMatchObject({ beside: true });
  expect(msg("yes")).not.toHaveProperty("beside");
});
