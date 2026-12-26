// @vitest-environment happy-dom
// "See your site beside" and Terminal's Open: a send with `arrive: "glow"` (the SDK's `beside: true`, CONTRACT § 3.8) opens the page next
// to what is on screen when a pane fits. The ask waits (glowOpen.ts) for the `view.open` the host sends back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import { columns, type ShellLayout } from "./layout";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});
const { apps, closeView, focusedId, focusView, handleEvent, layout, openView, winW } = await import("./store");
const { sendIntent } = await import("../frame/IntentChooser");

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
  apps.value = [app(TERMINAL), app(BROWSER), app(EDITOR), app("dev.mini.notes")];
  layout.value = { mode: 1, items: [] } as ShellLayout; focusedId.value = null;
  openView({ appId: TERMINAL });
});
afterEach(() => { for (const i of [...layout.value.items]) closeView(i.id); apps.value = []; vi.unstubAllGlobals(); });
const send = (pressed: boolean, beside: boolean) => sendIntent(TERMINAL, "open.url", { url: "http://localhost:8000/" }, false, undefined, undefined, undefined, undefined, false, pressed, beside ? "glow" : undefined);

it("opens beside the sender after a press, and brings one that is open forward where it is", async () => {
  expect((await send(true, true)).ok).toBe(true);
  expect(cols()).toEqual([TERMINAL, BROWSER]);
  await send(true, true);
  expect(cols()).toEqual([TERMINAL, BROWSER]);
});

it("with no room for one more pane, another one gives its place and the sender stays", async () => {
  for (const [width, panes] of [[1200, [EDITOR, TERMINAL]], [1200, [TERMINAL, EDITOR]], [1600, [EDITOR, TERMINAL, "dev.mini.notes"]], [1600, [EDITOR, "dev.mini.notes", TERMINAL]]] as const) {
    for (const i of [...layout.value.items]) closeView(i.id);
    winW.value = width;
    for (const appId of panes) openView({ appId, placement: "beside" });
    focusView(columns(layout.value).find((c) => c.appId === TERMINAL)?.id ?? "");
    await send(true, true);
    expect(cols(), panes.join()).toHaveLength(panes.length);
    expect(cols(), panes.join()).toEqual(expect.arrayContaining([TERMINAL, BROWSER]));
  }
});

it("opens in front, as before, without the wish", async () => {
  await send(true, false);
  expect(cols()).toEqual([BROWSER]);
});

it("a wish that came to nothing does not move a view opened later", async () => {
  ok = false;
  await send(true, true);
  openView({ appId: BROWSER, viewId: "main" });
  expect(cols()).toEqual([BROWSER]);
});
