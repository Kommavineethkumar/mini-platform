// @vitest-environment happy-dom
// The chooser every "Send to…" passes through: what is sent is shown, the app used last comes first and says so, typing a name
// jumps to it, an app that cannot take it yet is not offered, and the notice after a send opens what was made. The sending app
// learns none of that.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import type { FrameCtx } from "./bridge";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, sessions: [] as { expiresAt: number }[], devices: [] as { expiresAt: number }[], asked: 0, openView: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => fx.settings), saveCoreSettings: vi.fn(async (p: Record<string, unknown>) => { fx.settings = { ...fx.settings, ...p }; return {}; }),
    relaySessions: vi.fn(async () => { fx.asked++; return { sessions: fx.sessions }; }), relayDevices: vi.fn(async () => { throw new Error("not here"); }) } };
});
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView: fx.openView }));
const { IntentChooser, intentAsk, onIntentSend } = await import("./IntentChooser");
const { toasts } = await import("../state/store");

const reply = vi.fn();
const ctx = { appId: "dev.mini.agent", itemId: "a1", win: { postMessage: reply } } as unknown as FrameCtx;
const row = (appId: string, appName: string, title: string, intent: string, kind: "action" | "view" = "view"): IntentHandler => ({ id: kind === "view" ? `${appId}/view:main` : `${appId}/do.it.v1`, appId, appName, title, intent, kind, icon: "/i.svg" });
const task = [row("dev.mini.teamboard", "Board", "Add to the team board", "create.task", "action"), row("acme.todo", "Todo", "Add to do", "create.task", "action")];
const text = [row("dev.mini.agent2", "Agent", "Ask the Agent", "share.text"), row("dev.mini.notes", "Notes", "Save to Notes", "share.text"), row("dev.mini.remote", "Remote", "Send to my phone", "share.text"), row("dev.mini.schedule", "Schedule", "Add to Schedule", "share.text")];
let installed: IntentHandler[] = [];
let answer: Record<string, unknown> = {};
const delivered: string[] = [];
const root = document.createElement("div");

beforeEach(() => {
  localStorage.clear(); delivered.length = 0; reply.mockClear(); fx.openView.mockClear(); toasts.value = [];
  Object.assign(fx, { settings: {}, sessions: [], asked: 0 });
  answer = { ok: true, status: "opened" };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "GET") return { ok: true, json: async () => ({ handlers: installed }) };
    delivered.push(JSON.parse(String(init.body)).handler);
    return { ok: true, json: async () => answer };
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); intentAsk.value = null; vi.unstubAllGlobals(); });

const open = (id: string, intent: string, data: Record<string, unknown>) => { const done = onIntentSend(ctx, { id, intent, choose: true, data }); return vi.waitFor(() => expect(document.activeElement?.id).toBe("ic-0")).then(() => ({ done })); };
const key = (k: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const names = () => [...root.querySelectorAll(".ic-app")].map((e) => e.textContent);
const press = (label: string) => act(() => { [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((b) => b.textContent?.includes(label))?.click(); });

it("shows the title and the first words of what is sent, as text", async () => {
  installed = text;
  const { done } = await open("r1", "share.text", { title: "Plan <b>B</b>", text: "Meet at nine.\nBring the map." });
  expect(root.querySelector(".ic-what")?.textContent).toBe("Plan <b>B</b>");
  expect(root.querySelector(".ic-words")?.textContent).toBe("Meet at nine. Bring the map.");
  expect(root.querySelector(".ic-send b")).toBeNull();
  expect(root.querySelector(".ic-from")?.textContent).toBe("From dev.mini.agent");
  key("Escape");
  await done;
});

it("puts the app used last first, in words, and only for that kind of send", async () => {
  installed = text;
  const one = await open("r1", "share.text", { text: "x" });
  expect(root.querySelector(".ic-last")).toBeNull();
  press("Add to Schedule");
  await one.done;
  const two = await open("r2", "share.text", { text: "y" });
  expect(names()).toEqual(["Schedule", "Agent", "Notes"]);
  expect(root.querySelector("#ic-0 .ic-last")?.textContent).toBe("Last used");
  expect(root.querySelectorAll(".ic-last")).toHaveLength(1);
  key("Escape");
  await two.done;
  installed = task;
  const three = await open("r3", "create.task", { title: "y" });
  expect(root.querySelector(".ic-last")).toBeNull();
  key("Escape");
  await three.done;
  expect(localStorage.getItem("mini.intents.last.v1")).toBe(JSON.stringify({ "share.text": "dev.mini.schedule/view:main" }));
});

it("typing letters goes to an app by name, and letters that fit none stay put", async () => {
  installed = text;
  const { done } = await open("r1", "share.text", { text: "x" });
  key("s"); key("c");
  expect(document.activeElement?.textContent).toContain("Schedule");
  key("q");
  expect(document.activeElement?.textContent).toContain("Schedule");
  key("Escape");
  await done;
  expect(delivered).toEqual([]);
});

it("offers Remote only once a device is paired, and does not ask about devices for an app that needs none", async () => {
  installed = text;
  const one = await open("r1", "share.text", { text: "x" });
  expect(names()).toEqual(["Agent", "Notes", "Schedule"]);
  key("Escape");
  await one.done;
  fx.sessions = [{ expiresAt: Date.now() + 60_000 }];
  const two = await open("r2", "share.text", { text: "x" });
  expect(names()).toContain("Remote");
  key("Escape");
  await two.done;
  const before = fx.asked;
  installed = task;
  const three = await open("r3", "create.task", { title: "x" });
  key("Escape");
  await three.done;
  expect(fx.asked).toBe(before);
});

it("after an action, Open in the notice opens what was made; the sending app is not told of it", async () => {
  installed = task;
  answer = { ok: true, status: "ok", output: { task: { id: "t1" } }, open: { appId: "dev.mini.teamboard", view: "main", params: { task: "t1" } } };
  const { done } = await open("r1", "create.task", { title: "Call" });
  press("Add to the team board");
  await done;
  const t = toasts.value.at(-1);
  expect([t?.text, t?.action]).toEqual(["Sent to Board.", "Open"]);
  t?.onAction?.();
  expect(fx.openView).toHaveBeenCalledWith({ appId: "dev.mini.teamboard", viewId: "main", params: { task: "t1" }, placement: "beside" });
  expect(Object.keys(reply.mock.calls[0]?.[0]).sort()).toEqual(["handler", "mini", "ok", "output", "re", "status", "type"]);
});

it("offers no Open when the host names none, or names another app than the one picked", async () => {
  installed = task;
  answer = { ok: true, status: "ok", open: { appId: "acme.todo", view: "main", params: {} } };
  const { done } = await open("r1", "create.task", { title: "Call" });
  press("Add to the team board");
  await done;
  expect(toasts.value.at(-1)?.action).toBeUndefined();
});

it("a remembered app's notice has both Open and Change", async () => {
  installed = task;
  fx.settings = { "intents.defaults": { "create.task": task[0]?.id } };
  answer = { ok: true, status: "ok", open: { appId: "dev.mini.teamboard", view: "main", params: { task: "t1" } } };
  await onIntentSend(ctx, { id: "r1", intent: "create.task", choose: false, data: { title: "Call" } });
  const t = toasts.value.at(-1);
  expect([t?.text, t?.action, t?.second?.label]).toEqual(["Sent to Board. You chose it for new tasks.", "Open", "Change"]);
});
