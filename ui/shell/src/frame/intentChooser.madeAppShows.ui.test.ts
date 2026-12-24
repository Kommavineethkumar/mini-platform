// @vitest-environment happy-dom
// An app made in Builder that opens a note in Notes (`mini.show`, docs/design/builder-app-opens.md), from its button to Notes' own
// pane: the page that Builder's package holds runs in a window of its own, its messages go through the shell's own parser and
// `onIntentSend`, and the host's `view.open` through the shell's own store.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InstalledApp, IntentHandler } from "@mini/types";
import { draftOf } from "../../../../apps/builder/src/core/blueprints";
import { installPackage } from "../../../../apps/builder/src/core/package";
import type { Draft } from "../../../../apps/builder/src/core/types";
import { type InstalledPage, openInstalledPage } from "../../../../apps/builder/test/installedPage";
import { bootstrap } from "../api/client";
import { parseAppMessage } from "../state/bridgeMsg";
import { resetGlowOpen } from "../state/glowOpen";
import { apps, focusedId, handleEvent, layout, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";
import { IntentChooser, intentAsk, onIntentSend } from "./IntentChooser";

const APP = "com.example.mynotes", NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", HOST = "http://127.0.0.1:7561";
const page = `<!doctype html><html><head><title>My notes</title></head><body><button id="n">Groceries</button><button id="t">Call Asha</button><p id="says"></p><script>
function open(id, kind, key) { document.getElementById(id).addEventListener("click", async function () { document.getElementById("says").textContent = (await mini.show(kind, key)) || "Opened " + key; }); }
open("n", "note", "n_1"); open("t", "task", "t_1");
</script></body></html>`;
const made = installPackage({
  ...draftOf("focus"), id: APP, name: "My notes", surfaces: ["main"],
  app: { html: page, header: { name: "My notes", description: "Notes.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} },
} as Draft);
const taker = (appId: string, appName: string, intent: string): IntentHandler => ({ id: `${appId}/view:main`, appId, appName, title: "Open", intent, kind: "view", view: "main", icon: "/i.svg" });
const installed = (id: string, name: string, slots: string[]) => ({ id, version: "1", enabled: true, manifest: { name, version: "1", capabilities: [], views: [{ id: "main", slots, default: slots[0] }] } }) as unknown as InstalledApp;

let root: HTMLElement, open: InstalledPage, handlers: IntentHandler[];
const delivered: Record<string, unknown>[] = [];
beforeEach(async () => {
  root = document.createElement("div");
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
  delivered.length = 0;
  handlers = [taker(NOTES, "Notes", "show.note"), taker(BOARD, "Board", "show.task")];
  resetGlowOpen();
  toasts.value = [];
  apps.value = [installed(APP, "My notes", ["pane"]), installed(NOTES, "Notes", ["pane", "full-page"]), installed(BOARD, "Board", ["full-page", "pane"])];
  layout.value = { mode: 1, items: [{ id: "item-1", appId: APP, viewId: "main", slot: "pane" }] };
  focusedId.value = "item-1";
  (window as unknown as { __MINI__?: unknown }).__MINI__ = { hostUrl: HOST, token: "shell-token" };
  await bootstrap();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const answer = (json: unknown) => ({ ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) });
    if (url.includes("/api/v1/intents?")) { const asked = new URL(url).searchParams.get("intent"); return answer({ handlers: handlers.filter((t) => t.intent === asked) }); }
    if (url.endsWith("/api/v1/intents/deliver")) {
      const sent = JSON.parse(String(init.body)) as { from: string; intent: string; data: unknown; handler: string };
      delivered.push(sent);
      // As the host does (crates/mini-host/src/intents.rs): the view's own default place, and who sent it.
      const appId = sent.handler.split("/")[0], slot = appId === BOARD ? "full-page" : "pane";
      handleEvent({ type: "view.open", appId, viewId: "main", slot, params: { intent: sent.intent, data: sent.data, from: sent.from }, at: 1 } as never);
      return answer({ ok: true, status: "opened", handler: sent.handler });
    }
    return answer({});
  }));
  const shell = { postMessage: (data: Record<string, unknown>) => {
    const msg = parseAppMessage({ data, source: shell, origin: "null" }, shell);
    if (msg?.type === "intent.send") void onIntentSend({ itemId: "item-1", appId: APP, win: { postMessage: (d: Record<string, unknown>) => open.hear(d) } } as unknown as FrameCtx, msg);
  } };
  open = openInstalledPage(made, `${HOST}/apps/${APP}/ui/index.html`, shell, async () => new Response(JSON.stringify({ entries: [] })));
  open.hear({ mini: 1, type: "init", hostUrl: HOST, token: "app-token", app: { id: APP, version: "1.0.0" } });
  await vi.waitFor(() => { open.press("Groceries", false); expect(open.text("says")).toMatch(/only when you press/); });
});
afterEach(async () => {
  act(() => render(null, root));
  root.remove();
  intentAsk.value = null;
  apps.value = [];
  localStorage.clear();
  vi.unstubAllGlobals();
  await open.close();
});

it.each([["Groceries", "show.note", "n_1", NOTES], ["Call Asha", "show.task", "t_1", BOARD]])("%s: one press opens it beside the app, with no question and nothing but its id", async (button, intent, id, app) => {
  expect(delivered).toEqual([]);
  open.press(button);
  await vi.waitFor(() => expect(open.text("says")).toBe(`Opened ${id}`));
  expect(delivered).toEqual([{ from: APP, intent, data: { id }, handler: `${app}/view:main` }]);
  expect(root.querySelector(".ic")).toBeNull();
  expect(layout.value.items.map((i) => i.appId)).toEqual([APP, app]);
  expect(layout.value.items[1]?.params).toEqual({ intent, data: { id }, from: APP });
});

it("says so when the app is not here, and asks when more than one app takes it", async () => {
  handlers = [];
  open.press("Groceries");
  await vi.waitFor(() => expect(open.text("says")).toBe("Notes is not installed here, or it is turned off."));
  handlers = [taker(NOTES, "Notes", "show.note"), taker("com.other.notes", "Other notes", "show.note")];
  open.press("Groceries");
  await vi.waitFor(() => expect(root.querySelector(".ic")).not.toBeNull());
  expect(delivered).toEqual([]);
});
