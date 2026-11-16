// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
const mocks = vi.hoisted(() => ({ openView: vi.fn(), setTitle: vi.fn(), store: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, on: () => () => {}, ui: { setTitle: mocks.setTitle, openView: mocks.openView }, cap: async (_c: string, op: string, a: any) => op === "get" ? { value: mocks.store.get(a.key) } : (mocks.store.set(a.key, a.value), {}), call: async () => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "1", title: "Done work", columnId: "done", column: "Done" }] }) } }));
import { App } from "../src/App";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
afterEach(() => { render(null, host); mocks.store.clear(); vi.clearAllMocks(); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });
it("drafts and hands the live text to the Agent", async () => {
  await act(async () => { render(<App />, host); });
  await act(async () => { await Promise.resolve(); });
  const button = (s: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === s)!;
  await act(async () => { button("Draft from my tasks").click(); });
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("textarea")?.value).toContain("Done work");
  await act(async () => { button("Ask Agent to refine").click(); });
  expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.agent", params: expect.objectContaining({ prompt: expect.stringContaining("Done work"), send: false, source: "checkin" }) }));
});

it("standalone keeps the Check-ins heading", async () => {
  hostInShell(false);
  await act(async () => { render(<App />, host); });
  const h1 = host.querySelector("h1")!;
  expect(h1.textContent).toBe("Check-ins");
  expect(h1.classList.contains("sr-only")).toBe(false);
  expect(mocks.setTitle).toHaveBeenLastCalledWith("Check-ins", undefined);
});

it("in the shell hides the duplicate heading and retitles when switching to release gates", async () => {
  hostInShell(true);
  await act(async () => { render(<App />, host); });
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("h1")?.classList.contains("sr-only")).toBe(true);
  expect(host.querySelector(".viewbar")).not.toBeNull();
  const gates = [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Release gates")!;
  await act(async () => { gates.click(); });
  expect(mocks.setTitle).toHaveBeenLastCalledWith(expect.stringMatching(/^Release gates/), "Check-ins");
  expect(host.querySelector("h1")?.textContent).toMatch(/^Release gates/);
});
