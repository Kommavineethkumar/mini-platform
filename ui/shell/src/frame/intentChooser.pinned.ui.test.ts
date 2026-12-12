// @vitest-environment happy-dom
// A send that names its handler (a Lasso shortcut's `handler`): a handler that opens a view is used at once, with no chooser of one
// (Lasso's "Save to Notes" opens Notes' sheet, which shows the person everything before anything is saved). One that names a
// silent action still asks, unless the person chose it before.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";

const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => settings.value), saveCoreSettings: vi.fn(async () => ({})) } };
});
const { IntentChooser, intentAsk, sendIntent } = await import("./IntentChooser");

const sheet: IntentHandler = { id: "dev.mini.notes/view:capture", appId: "dev.mini.notes", appName: "Notes", title: "Save to Notes", intent: "share.text", kind: "view", icon: "/n.svg" };
const agent: IntentHandler = { id: "dev.mini.agent/view:main", appId: "dev.mini.agent", appName: "Agent", title: "Ask the Agent", intent: "share.text", kind: "view", icon: "/a.svg" };
const silent: IntentHandler = { id: "dev.mini.notes/notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "New note", intent: "create.note", kind: "action", icon: "/n.svg" };
let installed: IntentHandler[] = [];
const delivered: string[] = [];
const root = document.createElement("div");

beforeEach(() => {
  settings.value = {};
  delivered.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET" && url.includes("/api/v1/intents?")) return { ok: true, json: async () => ({ handlers: installed }) };
    if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) { delivered.push(JSON.parse(String(init.body)).handler); return { ok: true, json: async () => ({ ok: true, status: "opened" }) }; }
    throw new Error(`Unexpected fixture request to ${url}`);
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); intentAsk.value = null; vi.unstubAllGlobals(); });

it("opens the named view at once, whatever else takes the text and whatever was chosen for it before", async () => {
  installed = [agent, sheet];
  settings.value = { "intents.defaults": { "share.text": agent.id } };
  const r = await sendIntent("dev.mini.browser", "share.text", { text: "Departs 09:40" }, false, sheet.id);
  expect(intentAsk.value).toBeNull();
  expect(delivered).toEqual([sheet.id]);
  expect(r).toMatchObject({ ok: true, handler: sheet.id });
});

it("a named action still asks the first time", async () => {
  installed = [silent];
  const r = sendIntent("dev.mini.browser", "create.note", { text: "x" }, false, silent.id);
  await vi.waitFor(() => expect(intentAsk.value).not.toBeNull());
  expect(delivered).toEqual([]);
  act(() => { root.querySelector<HTMLButtonElement>('[role="option"]')?.click(); });
  await r;
  expect(delivered).toEqual([silent.id]);
});

it("says so when the named view is not installed", async () => {
  installed = [agent];
  const r = await sendIntent("dev.mini.browser", "share.text", { text: "x" }, false, sheet.id);
  expect(r).toMatchObject({ ok: false, status: "none" });
  expect(delivered).toEqual([]);
});
