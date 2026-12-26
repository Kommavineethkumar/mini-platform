// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { ActionsList } from "../src/ui/Deck";
import type { RemoteCtl } from "../src/ui/state";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });

const actions = (names: string[]) => names.map((title, i) => ({ id: `a${i}`, title, description: i === 2 ? "Starts a fresh conversation" : "", sideEffect: "local" }));
const show = async (id: string, names: string[]) => {
  const all = actions(names);
  const ctl = { target: { app: { id, name: "Agent", actions: all, widgets: [] } }, layout: { all }, feedback: {}, isPinned: () => false } as unknown as RemoteCtl;
  document.body.append(root);
  await act(() => render(<ActionsList ctl={ctl} />, root));
};
const titles = () => [...root.querySelectorAll(".act-row strong")].map((x) => x.textContent);
const field = () => root.querySelector<HTMLInputElement>("input");
const type = (v: string) => act(() => { const f = field()!; f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); });

it("a long list of actions can be searched by name or by what one does", async () => {
  const names = ["Ask", "Stop the run", "New chat", "Pause the run", "Fire a trigger", "Read a page", "Run a bot", "List bots", "Clear"];
  await show("a", names.slice(0, 8));
  expect(field()).toBeNull();
  await show("a", names);
  expect(field()?.placeholder).toBe("Search 9 actions");
  await type("run the");
  expect(titles()).toEqual(["Stop the run", "Pause the run"]);
  await type("conversation");
  expect(titles()).toEqual(["New chat"]);
  expect(root.querySelector('[role="status"]')?.textContent).toBe("1 action");
  await type("zzz");
  expect(root.textContent).toContain("No actions match.");
  await show("b", names); // another app starts without the last one's words, with its first few
  expect(titles()).toEqual(names.slice(0, 6));
  const all = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show all 9 actions");
  await act(() => all?.click());
  expect(titles()).toEqual(names);
});

it("Escape empties the search, and what finds nothing has a way back", async () => {
  await show("a", ["Ask", "Stop", "New", "Pause", "Fire", "Read", "Run", "List", "Clear"]);
  await type("zzz");
  await act(() => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(field()?.value).toBe("");
  expect(titles()).toHaveLength(6);
  await type("zzz");
  await act(() => [...root.querySelectorAll("button")].find((b) => b.textContent === "Clear search")?.click());
  expect(titles()).toHaveLength(6);
  expect(document.activeElement).toBe(field());
});
