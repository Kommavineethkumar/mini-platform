// @vitest-environment happy-dom
// A send that names its handler (a Lasso shortcut's `handler`): a handler that opens a view is used at once, with no chooser of one
// (Lasso's "Save to Notes" opens Notes' sheet, which shows the person everything before anything is saved). One that names a
// silent action still asks, unless the person chose it before. The same goes for a send only one app here takes: one of Mini's
// own views opens at once; an action, or someone else's app, still asks.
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

it("a pressed button that names its app goes to that app, not to a choice of all", async () => {
  installed = [agent, sheet];
  const send = (pressed: boolean, to: string) => sendIntent("dev.mini.reader", "share.text", { text: "A passage" }, false, undefined, undefined, undefined, undefined, false, pressed, undefined, undefined, to);
  expect(await send(true, "dev.mini.notes")).toMatchObject({ ok: true, handler: sheet.id });
  expect(delivered).toEqual([sheet.id]);
  // With no press, or when that app is not here, the person chooses as usual.
  for (const [pressed, to] of [[false, "dev.mini.notes"], [true, "com.example.gone"]] as const) {
    const r = send(pressed, to);
    await vi.waitFor(() => expect(intentAsk.value).not.toBeNull());
    act(() => { intentAsk.value?.done(null); intentAsk.value = null; });
    expect(await r).toMatchObject({ ok: false });
  }
  expect(delivered).toEqual([sheet.id]);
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

const ask: IntentHandler = { id: "dev.mini.agent/view:panel", appId: "dev.mini.agent", appName: "Agent", title: "Ask the Agent", intent: "ask.agent", kind: "view", icon: "/a.svg" };
const focus: IntentHandler = { id: "dev.mini.focus/focus.session.start.v1", appId: "dev.mini.focus", appName: "Focus", title: "Start a focus block", intent: "focus.start", kind: "action", icon: "/f.svg" };
const press = (name: string) => act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === name)?.click(); });

it("a send that only one of Mini's own views takes opens there: a choice of one is no choice", async () => {
  installed = [ask];
  const r = await sendIntent("dev.mini.reader", "ask.agent", { prompt: "Explain page 4" });
  expect(intentAsk.value).toBeNull();
  expect(delivered).toEqual([ask.id]);
  expect(r).toMatchObject({ ok: true, status: "opened" });
});

it("someone else's app is still asked about, even when it is the only one", async () => {
  installed = [{ ...ask, id: "com.acme.helper/view:main", appId: "com.acme.helper", appName: "Helper" }];
  const r = sendIntent("dev.mini.reader", "ask.agent", { prompt: "Explain page 4" });
  await vi.waitFor(() => expect(root.textContent).toContain("Always use this for asking a question"));
  press("Cancel");
  await r;
  expect(delivered).toEqual([]);
});

it("the only app that would act unseen is still asked about, in words", async () => {
  installed = [focus];
  const r = sendIntent("dev.mini.teamboard", "focus.start", { title: "Write the launch post", minutes: 25 });
  await vi.waitFor(() => expect(root.textContent).toContain("Always use this for starting a focus block"));
  for (const said of ["From Board", "Write the launch post", "25 min"]) expect(root.textContent).toContain(said);
  expect(root.textContent).not.toMatch(/focus\.start|dev\.mini/);
  press("Cancel");
  await r;
  expect(delivered).toEqual([]);
});

it("an intent an app made up is never shown by its name", async () => {
  installed = [{ ...focus, id: "x/y", intent: "acme.zap", title: "Zap it", appName: "Zapper", appId: "com.acme.zapper" }];
  const r = sendIntent("dev.mini.notes", "acme.zap", { title: "One" });
  await vi.waitFor(() => expect(root.textContent).toContain("Always use this for this kind of request"));
  expect(root.textContent).not.toContain("acme.zap");
  press("Cancel");
  await r;
});
