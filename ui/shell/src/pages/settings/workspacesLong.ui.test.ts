// @vitest-environment happy-dom
// Settings › Workspaces with many of them: six and the open one, then the rest on a press, a find field, and a workspace just made in sight.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { contexts } from "../../state/store";
import { must } from "../../testSupport";
import { Workspaces } from "./Workspaces";

let tree: ContextsTree;
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, contexts: async () => tree } };
});

let root: HTMLElement;
const make = (n: number, active: number, teams = 0) => ({
  local: Array.from({ length: n }, (_, i) => ({ id: `w${i + 1}`, name: `Space ${i + 1}`, ...(i === 9 ? { folder: "/Users/ana/recipes" } : {}) })),
  accounts: teams ? [{ id: "acct1", orgs: [{ id: "o1", name: "Figs", workspaces: Array.from({ length: teams }, (_, i) => ({ id: `t${i + 1}`, name: `Team ${i + 1}` })) }] }] : [],
  active: { workspace: `w${active}` },
}) as unknown as ContextsTree;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const show = async (t: ContextsTree) => { tree = t; await act(async () => { contexts.value = t; }); await settle(); };
const mount = async (t: ContextsTree) => { await show(t); act(() => render(h(Workspaces, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root)); await settle(); };
const card = (id = "local-workspaces") => must(root.querySelector<HTMLElement>(`[data-setting="${id}"]`), id);
const ids = () => [...card().querySelectorAll<HTMLElement>('[data-setting^="workspace-"]')].map((r) => r.dataset.setting?.replace("workspace-", ""));
const press = async (text: string, scope = card()) => { act(() => must([...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text), text).click()); await settle(); };

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; });

it("a few workspaces are only their rows", async () => {
  await mount(make(6, 1));
  expect(ids()).toHaveLength(6);
  expect(card().querySelector("input")).toBeNull();
});

it("shows six and the open one, then all of them", async () => {
  await mount(make(12, 11));
  expect(ids()).toEqual(["w1", "w2", "w3", "w4", "w5", "w6", "w11"]);
  await press("Show all 12");
  expect(ids()).toHaveLength(12);
  expect(document.activeElement?.closest('[data-setting="workspace-w7"]')).not.toBeNull();
});

it("finds one by its name or its folder", async () => {
  await mount(make(12, 1));
  const field = must(card().querySelector<HTMLInputElement>('input[placeholder="Find a workspace"]'), "the field");
  act(() => { field.value = "recipes"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(ids()).toEqual(["w10"]);
  expect(card().querySelector('[role="status"]')?.textContent).toBe("1 of 12 workspaces matches");
  act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(ids()).toHaveLength(6);
});

it("a workspace made while the page is open shows at once", async () => {
  await mount(make(8, 1));
  await show(make(9, 1));
  expect(ids()).toEqual(["w1", "w2", "w3", "w4", "w5", "w6", "w9"]);
});

it("folds the team folders the same way", async () => {
  await mount(make(1, 1, 8));
  const teams = card("team-folders");
  expect(teams.querySelectorAll('[data-setting^="team-folder-"]')).toHaveLength(6);
  await press("Show all 8", teams);
  expect(teams.querySelectorAll('[data-setting^="team-folder-"]')).toHaveLength(8);
});
