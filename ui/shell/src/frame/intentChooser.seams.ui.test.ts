// @vitest-environment happy-dom
// Living seams: an intent the shell delivers from one pane's app to another app is a crossing, recorded only with the lab on.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import type { FrameCtx } from "./bridge";
import { IntentChooser, intentAsk, onIntentSend } from "./IntentChooser";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, seamLog } from "../state/seamsSession";

const reply = vi.fn();
const origin = { itemId: "pane-browser", appId: "dev.mini.browser", win: { postMessage: reply } } as unknown as FrameCtx;
const handlers: IntentHandler[] = [{ id: "notes", appId: "dev.mini.notes", appName: "Notes", title: "Add to Notes", intent: "share.url", kind: "view", icon: "/notes.svg" }];
let deliverOk = true;
const root = document.createElement("div");
beforeEach(() => {
  deliverOk = true;
  reply.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET" && url.includes("/api/v1/intents?")) return { ok: true, json: async () => ({ handlers }) };
    if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) return { ok: true, json: async () => (deliverOk ? { ok: true, status: "opened" } : { ok: false, status: "pending" }) };
    throw new Error(`Unexpected fixture request to ${url}`);
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  intentAsk.value = null;
  clearSeams();
  resetLabsForTest();
  vi.unstubAllGlobals();
});

const shareAndPick = async (id: string) => {
  const done = onIntentSend(origin, { id, intent: "share.url", choose: true, data: { title: "Fares", url: "https://fixture.invalid/fares" } });
  await vi.waitFor(() => expect(root.querySelector("#ic-0")).not.toBeNull());
  act(() => root.querySelector<HTMLButtonElement>("#ic-0")!.click());
  await done;
};

it("records a delivered share from the sending pane to the handler's app, kinds only", async () => {
  labSeams.value = true;
  await shareAndPick("one");
  expect(seamLog.value).toEqual([{ from: { app: "dev.mini.browser", item: "pane-browser" }, to: { app: "dev.mini.notes" }, kind: "share", content: "link", at: expect.any(Number) }]);
  expect(JSON.stringify(seamLog.value)).not.toContain("fixture.invalid");
});

it("records nothing with the lab off, or when the delivery did not go through", async () => {
  await shareAndPick("off");
  expect(seamLog.value).toEqual([]);
  labSeams.value = true;
  deliverOk = false;
  await shareAndPick("pending");
  expect(seamLog.value).toEqual([]);
});
