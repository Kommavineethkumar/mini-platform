// @vitest-environment happy-dom
// The chooser every "Send to…" passes through: an app that cannot take it yet is not offered, and the notice after a send opens what was made. The sending app
// learns none of that.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import type { FrameCtx } from "./bridge";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, phones: [] as unknown[], ttl: undefined as number | undefined, asked: 0, refuse: false, relay: null as string | null, openView: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => fx.settings), saveCoreSettings: vi.fn(async (p: Record<string, unknown>) => { fx.settings = { ...fx.settings, ...p }; return {}; }) } };
});
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView: fx.openView, relaySessionId: { peek: () => fx.relay } }));
const { IntentChooser, intentAsk, onIntentSend } = await import("./IntentChooser");
const { paletteOpen, toasts } = await import("../state/store");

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
  Object.assign(fx, { settings: {}, phones: [], ttl: undefined, asked: 0, refuse: false, relay: null });
  answer = { ok: true, status: "opened" };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/v1/remote/pairing")) { fx.asked++; if (fx.refuse) return { ok: false, status: 403, json: async () => ({ error: { code: "forbidden", message: "no" } }) }; return { ok: true, json: async () => ({ pairing: null, devices: fx.phones, deviceTtlMinutes: fx.ttl }) }; }
    if (init.method === "GET") return { ok: true, json: async () => ({ handlers: installed }) };
    delivered.push(JSON.parse(String(init.body)).handler);
    return { ok: true, json: async () => answer };
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); intentAsk.value = null; vi.unstubAllGlobals(); });

const open = (id: string, intent: string, data: Record<string, unknown>) => { const done = onIntentSend(ctx, { id, intent, choose: true, data }); return vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("combobox")).then(() => ({ done })); };
const key = (k: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const names = () => [...root.querySelectorAll(".ic-app")].map((e) => e.textContent);
const press = (label: string) => act(() => { [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((b) => b.textContent?.includes(label))?.click(); });

const rowOf = (name: string) => [...root.querySelectorAll('[role="option"]')].find((b) => b.querySelector(".ic-app")?.textContent === name);

it("offers Send to my phone last, with the step it needs, until a phone is paired; asks about phones only for an app that needs one", async () => {
  installed = text;
  const one = await open("r1", "share.text", { text: "x" });
  expect(names()).toEqual(["Agent", "Notes", "Schedule", "Remote"]);
  expect(rowOf("Remote")?.querySelector(".ic-last")?.textContent).toBe("Connect a phone first");
  key("Escape");
  await one.done;
  fx.phones = [{ id: "p1" }];
  const two = await open("r2", "share.text", { text: "x" });
  expect(rowOf("Remote")?.querySelector(".ic-last")).toBeNull();
  key("Escape");
  await two.done;
  // The host goes on listing a phone whose time is over until something asks for it: that one is not paired any more.
  Object.assign(fx, { phones: [{ id: "p1", pairedAt: Date.now() - 5 * 3_600_000 }], ttl: 240 });
  const late = await open("r2b", "share.text", { text: "x" });
  expect(rowOf("Remote")?.textContent).toContain("Connect a phone first");
  // Picked all the same: Remote gets it, keeps it and leads to pairing.
  press("Send to my phone");
  await late.done;
  expect(delivered).toEqual(["dev.mini.remote/view:main"]);
  const before = fx.asked;
  installed = task;
  const three = await open("r3", "create.task", { title: "x" });
  key("Escape");
  await three.done;
  expect(fx.asked).toBe(before);
});

it("does not offer it where Remote cannot be used: the host refuses to say, or this Mini is open on another device", async () => {
  installed = text;
  fx.refuse = true;
  const one = await open("r1", "share.text", { text: "x" });
  expect(names()).toEqual(["Agent", "Notes", "Schedule"]);
  key("Escape");
  await one.done;
  fx.refuse = false;
  fx.relay = "rs_1";
  const two = await open("r2", "share.text", { text: "x" });
  expect(names()).toEqual(["Agent", "Notes", "Schedule"]);
  key("Escape");
  await two.done;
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
  expect([t?.text, t?.action, t?.second?.label]).toEqual(["Sent to Board. You chose it for adding a task.", "Open", "Change"]);
});

it("gives way when the launcher is opened over it, so two dialogs never stand on each other", async () => {
  installed = text;
  const one = await open("r9", "share.text", { text: "x" });
  act(() => { paletteOpen.value = true; });
  await one.done;
  expect(intentAsk.value).toBeNull();
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect(delivered).toEqual([]);
  act(() => { paletteOpen.value = false; });
});
