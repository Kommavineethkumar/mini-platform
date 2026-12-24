// @vitest-environment happy-dom
// A send that answers an app (`replyTo`): it goes to that app alone with no chooser, and only when Mini handed something of that app to
// the sender in this window. An app cannot name a sender in params it opens a view with.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import { stampSender } from "../state/intents";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => ({})), saveCoreSettings: vi.fn(async () => ({})) } };
});
const { IntentChooser, intentAsk, sendIntent } = await import("./IntentChooser");

const TERMINAL = "dev.mini.terminal", AGENT = "dev.mini.agent";
const handler = (appId: string, intent: string, kind: "view" | "action" = "view"): IntentHandler => ({ id: `${appId}/view:panel`, appId, appName: appId, title: "x", intent, kind, icon: "/x.svg" });
let installed: IntentHandler[] = [];
const delivered: { handler: string; from: string }[] = [];
const root = document.createElement("div");
beforeEach(() => {
  delivered.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET") return { ok: true, json: async () => ({ handlers: installed.filter((x) => url.includes(`intent=${x.intent}`)) }) };
    const b = JSON.parse(String(init.body)); delivered.push({ handler: b.handler, from: b.from });
    return { ok: true, json: async () => ({ ok: true, status: "opened" }) };
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); intentAsk.value = null; vi.unstubAllGlobals(); });
const reply = (to: string) => sendIntent(TERMINAL, "ask.agent", { prompt: "It still fails." }, false, undefined, undefined, undefined, to);

it("answers the app that handed it something, at once, and no other", async () => {
  installed = [handler("com.other.app", "ask.agent"), handler(AGENT, "ask.agent"), handler(TERMINAL, "open.terminal")];
  expect(await reply(AGENT)).toMatchObject({ ok: false, status: "none" });
  expect(await reply("")).toMatchObject({ ok: false, status: "none" });
  expect(delivered).toEqual([]);
  await sendIntent(AGENT, "open.terminal", { command: "npm test" });
  expect(await reply(AGENT)).toMatchObject({ ok: true, status: "opened" });
  expect(intentAsk.value).toBeNull();
  expect(delivered).toEqual([{ handler: `${TERMINAL}/view:panel`, from: AGENT }, { handler: `${AGENT}/view:panel`, from: TERMINAL }]);
  expect(await reply("com.other.app")).toMatchObject({ ok: false, status: "none" });
  installed = [handler("com.other.app", "ask.agent")]; // the Agent was removed meanwhile
  expect(await reply(AGENT)).toMatchObject({ ok: false, status: "none" });
  expect(delivered).toHaveLength(2);
});

it("an app that opens a view with an intent is its sender, whatever it says", () => {
  expect(stampSender({ intent: "open.terminal", data: { command: "ls" }, from: AGENT }, "com.other.app")).toEqual({ intent: "open.terminal", data: { command: "ls" }, from: "com.other.app" });
  const own = { sessionId: "s1", from: "yesterday" };
  expect(stampSender(own, "com.other.app")).toBe(own);
});
