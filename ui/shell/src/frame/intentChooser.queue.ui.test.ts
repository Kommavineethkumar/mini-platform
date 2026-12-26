// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import type { FrameCtx } from "./bridge";
import { IntentChooser, intentAsk, onIntentSend } from "./IntentChooser";

const reply = vi.fn();
const origin = { appId: "dev.mini.browser", win: { postMessage: reply } } as unknown as FrameCtx;
const handlers: IntentHandler[] = [
  { id: "notes", appId: "dev.mini.notes", appName: "Notes", title: "Add to Notes", intent: "share.url", kind: "view", icon: "/notes.svg" },
  { id: "agent", appId: "dev.mini.agent", appName: "Agent", title: "Send to Agent", intent: "share.url", kind: "view", icon: "/agent.svg" },
];
const root = document.createElement("div");
const delivered: unknown[] = [];
const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  if (init.method === "GET" && url.includes("/api/v1/intents?")) return { ok: true, json: async () => ({ handlers }) };
  if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) {
    delivered.push(JSON.parse(String(init.body)));
    return { ok: true, json: async () => ({ ok: true, status: "opened" }) };
  }
  throw new Error(`Unexpected fixture request to ${url}`);
});
beforeEach(() => {
  delivered.length = 0;
  localStorage.clear(); // the app used last would lead the next test's list
  reply.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  intentAsk.value = null;
  vi.unstubAllGlobals();
});
const key = (name: string, opts: KeyboardEventInit = {}) => act(async () => {
  (document.activeElement ?? document).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...opts }));
});
/** The keyboard is in the chooser's one field, and the row it is on is told by its id. */
const active = () => { const f = document.activeElement; return f?.getAttribute("role") === "combobox" ? root.querySelector(`#${f.getAttribute("aria-activedescendant")}`) : null; };
const send = (id: string, title: string) => onIntentSend(origin, { id, intent: "share.url", choose: false, data: { title, url: `https://fixture.invalid/${id}` } });

it("Escape cancels only the first share; the queued share starts with fresh choice and focus", async () => {
  const first = send("first", "First reference");
  await vi.waitFor(() => expect(root.textContent).toContain("First reference"));
  const second = send("second", "Second reference");
  // Let the fixture GET complete and enter the chooser queue before settling the first dialog.
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await key("ArrowDown");
  expect(active()?.textContent).toContain("Send to Agent");
  const remember = root.querySelector<HTMLButtonElement>('[role="switch"]');
  if (!remember) throw new Error("Missing switch");
  act(() => { remember.click(); });
  expect(remember.getAttribute("aria-checked")).toBe("true");

  await key("Escape");
  await first;
  await vi.waitFor(() => expect(root.textContent).toContain("Second reference"));
  expect(root.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
  expect(active()).toBe(root.querySelector("#ic-0"));
  expect(reply.mock.calls).toEqual([[expect.objectContaining({ type: "intent.result", re: "first", status: "cancelled" }), "*"]]);
  expect(delivered).toEqual([]);

  await key("2", { ctrlKey: true });
  await vi.waitFor(() => expect(reply.mock.calls).toHaveLength(2));
  await second;
  expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ type: "intent.result", re: "second", handler: "agent", status: "opened" }), "*");
  expect(delivered).toEqual([{ from: origin.appId, intent: "share.url", data: { title: "Second reference", url: "https://fixture.invalid/second" }, handler: "agent" }]);
  expect(root.querySelector('[role="dialog"]')).toBeNull();
});

it("two successive approvals deliver each exact request once", async () => {
  const first = send("first", "First reference");
  await vi.waitFor(() => expect(root.textContent).toContain("First reference"));
  const second = send("second", "Second reference");
  // Let the fixture GET complete and enter the chooser queue before settling the first dialog.
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await key("1", { ctrlKey: true });
  await first;
  await vi.waitFor(() => {
    expect(root.textContent).toContain("Second reference");
    expect(active()).toBe(root.querySelector("#ic-0"));
  });
  await key("2", { ctrlKey: true });
  await vi.waitFor(() => expect(reply.mock.calls).toHaveLength(2), { timeout: 500 });
  await second;
  expect(delivered).toEqual([
    { from: origin.appId, intent: "share.url", data: { title: "First reference", url: "https://fixture.invalid/first" }, handler: "notes" },
    { from: origin.appId, intent: "share.url", data: { title: "Second reference", url: "https://fixture.invalid/second" }, handler: "agent" },
  ]);
});


it.each([["ArrowDown", 1], ["ArrowUp", 2]] as const)(
  "moves %s from the app the keyboard is on, not a different hovered app", async (direction, expected) => {
    fetchMock.mockImplementationOnce(async (_url, init) => {
      expect(init.method).toBe("GET");
      return { ok: true, json: async () => ({ handlers: [...handlers, {
        id: "tasks", appId: "dev.mini.teamboard", appName: "Team Board", title: "Send to Team Board",
        intent: "share.url", kind: "view", icon: "/teamboard.svg",
      }] }) };
    });
    const request = send("hover-and-arrow", "Shared reference");
    const row = (i: number) => root.querySelector<HTMLButtonElement>(`#ic-${i}`);
    try {
      await vi.waitFor(() => {
        expect(row(0)).not.toBeNull();
        expect(active()).toBe(row(0));
      });
      await act(() => { row(1)?.dispatchEvent(new MouseEvent("mouseenter")); });
      expect(row(0)?.getAttribute("aria-selected")).toBe("true");
      expect(active()).toBe(row(0));
      await key(direction);
      expect(active()).toBe(row(expected));
      expect(row(expected)?.getAttribute("aria-selected")).toBe("true");
      expect(delivered).toEqual([]);
    } finally {
      await key("Escape");
      await request;
    }
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({
      re: "hover-and-arrow", status: "cancelled",
    }), "*");
    expect(delivered).toEqual([]);
  },
);
