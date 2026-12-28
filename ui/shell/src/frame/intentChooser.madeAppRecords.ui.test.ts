// @vitest-environment happy-dom
// Two apps made in Builder: a job in one holds a customer of the other, and its button opens that customer in the app that keeps it
// (docs/design/builder-app-record-links.md).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InstalledApp, IntentHandler } from "@mini/types";
import { bootstrap } from "../api/client";
import { apps, focusedId, handleEvent, layout, toasts } from "../state/store";
import { IntentChooser, intentAsk, sendIntent } from "./IntentChooser";

const APP = "com.example.jobs", CRM = "com.example.clients", SHOP = "com.example.shop";
const taker = (appId: string, appName: string): IntentHandler => ({ id: `${appId}/view:main`, appId, appName, title: `Open in ${appName}`, intent: "show.record", kind: "view", view: "main", icon: "/i.svg" });
const installed = (id: string, name: string, slots = ["pane"]) => ({ id, version: "1", enabled: true, manifest: { name, version: "1", capabilities: [], views: [{ id: "main", slots, default: "pane" }] } }) as unknown as InstalledApp;

let root: HTMLElement, handlers: IntentHandler[];
const delivered: Record<string, unknown>[] = [];
beforeEach(async () => {
  root = document.createElement("div");
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
  delivered.length = 0;
  toasts.value = [];
  handlers = [taker(CRM, "Clients"), taker(SHOP, "Shop")];
  apps.value = [installed(APP, "Jobs"), installed(CRM, "Clients"), installed(SHOP, "Shop")];
  layout.value = { mode: 1, items: [{ id: "item-1", appId: APP, viewId: "main", slot: "pane" }] };
  focusedId.value = "item-1";
  (window as unknown as { __MINI__?: unknown }).__MINI__ = { hostUrl: "http://127.0.0.1:7561", token: "shell-token" };
  await bootstrap();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const answer = (json: unknown) => ({ ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) });
    if (url.includes("/api/v1/intents?")) return answer({ handlers });
    if (url.endsWith("/api/v1/intents/deliver")) {
      const sent = JSON.parse(String(init.body)) as { from: string; intent: string; data: unknown; handler: string };
      delivered.push(sent);
      handleEvent({ type: "view.open", appId: sent.handler.split("/")[0], viewId: "main", slot: "pane", params: { intent: sent.intent, data: sent.data, from: sent.from }, at: 1 } as never);
      return answer({ ok: true, status: "opened", handler: sent.handler });
    }
    return answer({});
  }));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  intentAsk.value = null;
  apps.value = [];
  localStorage.clear();
  vi.unstubAllGlobals();
});
const send = (to: string | undefined, pressed = true) =>
  sendIntent(APP, "show.record", { set: "customers", id: "c1" }, false, undefined, "item-1", undefined, undefined, false, pressed, "glow", undefined, to);

it("opens the record in the app it is kept in, though others open records too, with no question", async () => {
  expect(await send(CRM)).toMatchObject({ ok: true, handler: `${CRM}/view:main` });
  expect(delivered).toEqual([{ intent: "show.record", data: { set: "customers", id: "c1" }, from: APP, handler: `${CRM}/view:main` }]);
  expect(intentAsk.value).toBeNull();
  expect(layout.value.items.map((i) => i.appId)).toEqual([APP, CRM]);
});

it("never opens another app in its place, nor any when none was named", async () => {
  handlers = [taker(SHOP, "Shop")];
  for (const to of [CRM, undefined]) {
    toasts.value = [];
    expect(await send(to)).toMatchObject({ ok: false, status: "none" });
    expect(toasts.value.map((x) => x.text)).toEqual(["The app this is kept in is not here, or it is turned off."]);
  }
  expect(delivered).toEqual([]);
});

it("asks first when nobody pressed anything", async () => {
  void send(CRM, false);
  await vi.waitFor(() => expect(intentAsk.value).not.toBeNull());
  expect(delivered).toEqual([]);
});
