// @vitest-environment happy-dom
// "Pick several" in the "Send to…" chooser: up to three apps, one notice. Without it a press sends at once, as always.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import { must } from "../testSupport";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => ({})), saveCoreSettings: vi.fn(async () => ({})), actions: vi.fn(async () => []) } };
});
const { IntentChooser, intentAsk, sendIntent } = await import("./IntentChooser");
const { toasts } = await import("../state/store");
const { usedHandlers } = await import("../state/intentLast");

const app = (id: string, name: string, kind: "view" | "action" = "view"): IntentHandler => ({ id: `${id}/x`, appId: id, appName: name, title: `Into ${name}`, intent: "share.text", kind, icon: "/i.svg" });
const APPS = [app("agent", "Agent"), app("board", "Board", "action"), app("notes", "Notes"), app("trips", "Trips")];
let answers: Record<string, unknown> = {};
const delivered: string[] = [];
const root = document.createElement("div");

beforeEach(() => {
  localStorage.clear(); delivered.length = 0; toasts.value = []; answers = {};
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "GET") return { ok: true, json: async () => ({ handlers: APPS }) };
    const { handler } = JSON.parse(String(init.body));
    delivered.push(handler);
    return { ok: true, json: async () => answers[handler] ?? { ok: true, status: "opened" } };
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); intentAsk.value = null; vi.unstubAllGlobals(); });

const row = (name: string) => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.textContent?.includes(name)));
const button = (text: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent === text));
const click = (el: HTMLElement, opts: MouseEventInit = {}) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...opts })); });
const key = (k: string, opts: KeyboardEventInit = {}) => act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts })); });
const open = async (choose = true) => { const done = sendIntent("dev.mini.editor", "share.text", { text: "x" }, choose); await vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("combobox")); return { done }; };

it("sends to the ones picked: what only does something first, the view picked last in front, and one notice for all", async () => {
  const { done } = await open();
  await click(button("Pick several"));
  await click(row("Trips")); await click(row("Notes")); await click(row("Board"));
  expect(delivered).toEqual([]);
  expect(root.querySelector('[role="listbox"]')?.getAttribute("aria-multiselectable")).toBe("true");
  expect(row("Notes").getAttribute("aria-selected")).toBe("true");
  await click(row("Agent")); // a fourth
  expect(row("Agent").getAttribute("aria-selected")).toBe("false");
  expect(root.textContent).toContain("3 is the most");
  await click(button("Send to 3"));
  expect(await done).toEqual({ ok: true, handler: "notes/x", status: "opened" });
  expect(delivered).toEqual(["board/x", "trips/x", "notes/x"]);
  expect(toasts.value.map((t) => t.text)).toEqual(["Sent to Board, Trips and Notes."]);
  expect(usedHandlers("share.text")).toEqual({ "board/x": 1, "trips/x": 1, "notes/x": 1 });
});

it("starts from a press with the modifier key, and works from the keyboard", async () => {
  const { done } = await open();
  await click(row("Notes"), { ctrlKey: true });
  await key("ArrowDown"); await key(" "); await key("Enter");
  await done;
  expect(delivered).toEqual(["notes/x", "trips/x"]);
});

it("says which app could not take it, in the same notice", async () => {
  answers = { "notes/x": { ok: false, status: "error", error: { code: "internal", message: "no" } } };
  const { done } = await open();
  await click(button("Pick several"));
  await click(row("Agent")); await click(row("Notes"));
  await click(button("Send to 2"));
  expect(await done).toMatchObject({ ok: true, handler: "agent/x" });
  expect(toasts.value.map((t) => t.text)).toEqual(["Sent to Agent. Notes could not take it."]);
});

it("changes nothing without it: one press sends, and an app's own send that remembers a choice does not offer it", async () => {
  const one = await open();
  await click(row("Agent"));
  await one.done;
  expect(delivered).toEqual(["agent/x"]);
  expect(toasts.value).toEqual([]);
  const two = await open(false);
  expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Pick several")).toBe(false);
  await click(row("Notes"), { ctrlKey: true });
  await two.done;
  expect(delivered).toEqual(["agent/x", "notes/x"]);
});
