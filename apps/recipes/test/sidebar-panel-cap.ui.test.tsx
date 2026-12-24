// @vitest-environment happy-dom
// The sidebar panel shows at most ten rows at rest: routines take up to five, recipes fill the rest, and each cut
// section ends with an "N more" row that shows the rest in place. A running recipe always shows.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type RunOutput, askSteps } from "../src/core";
import { type RoutineRow, api } from "../src/ui/api";
import { Sidebar } from "../src/ui/Sidebar";

const data = vi.hoisted(() => ({ routines: [] as unknown[] | null }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});
vi.mock("../src/ui/sidebarRows", () => ({ useSidebarRows: () => {} }));

const routine = (i: number): RoutineRow => ({
  id: `rt_${i}`, recipeId: BUILTIN[0]?.id ?? "", label: `Routine ${i}`, inputs: {}, schedule: { kind: "daily", at: "09:00" },
  tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [],
} as RoutineRow);

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
beforeEach(() => {
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast() {}, toastError() {}, openView() {} } });
  vi.spyOn(mini, "context", "get").mockReturnValue({ account: "fixture", workspace: "fixture/work" } as never);
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  data.routines = [];
  vi.restoreAllMocks();
});

const show = () => act(() => render(<Sidebar />, root));
const rows = () => [...root.querySelectorAll(".item")].filter((row) => !row.querySelector("button.rc-sub"));
const moreRows = () => [...root.querySelectorAll<HTMLButtonElement>(".item button.rc-sub")];
const headings = () => [...root.querySelectorAll(".sec")].map((h) => h.textContent);
const recipeRow = (title: string) => root.querySelector(`button[aria-label="Run ${title}"]`);

it("has more built-ins than the cap shows", () => {
  expect(BUILTIN.length).toBeGreaterThan(10);
});

it("with every built-in and 6 routines shows ten rows and an N more row per cut section, each showing the rest in place", async () => {
  data.routines = Array.from({ length: 6 }, (_, i) => routine(i + 1));
  await show();
  expect(rows()).toHaveLength(10);
  expect(moreRows().map((b) => b.textContent)).toEqual(["1 more", `${BUILTIN.length - 5} more`]);
  // Data order is kept: the first routines and the first recipes show.
  expect(root.textContent).toContain("Routine 5");
  expect(root.textContent).not.toContain("Routine 6");
  expect(recipeRow(BUILTIN[4]?.title ?? "")).toBeTruthy();
  expect(recipeRow(BUILTIN[5]?.title ?? "")).toBeNull();

  await act(() => { moreRows()[0]?.click(); });
  expect(root.textContent).toContain("Routine 6");
  expect(moreRows().map((b) => b.textContent)).toEqual([`${BUILTIN.length - 5} more`]);

  await act(() => { moreRows()[0]?.click(); });
  expect(moreRows()).toHaveLength(0);
  expect(rows()).toHaveLength(6 + BUILTIN.length);
  for (const r of BUILTIN) expect(recipeRow(r.title)).toBeTruthy();
});

it("keeps a running recipe on screen when the cap would hide it", async () => {
  const last = BUILTIN.slice(0, 9).reverse().find((r) => !askSteps(r).length && !r.inputs.some((i) => i.required && !i.default));
  if (!last || BUILTIN.indexOf(last) < 5) throw new Error("Needs a one-click built-in past the cap");
  let finish = (_out: RunOutput) => {};
  vi.spyOn(api, "run").mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await show();
  await act(() => { (recipeRow(last.title) as HTMLButtonElement).click(); });
  data.routines = Array.from({ length: 6 }, (_, i) => routine(i + 1));
  await show();
  expect(recipeRow(last.title)).toBeTruthy();
  expect((recipeRow(last.title) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { finish({ id: "r", recipeId: last.id, at: 1, durationMs: 1, via: "manual", status: "ok", summary: "Done", steps: [] }); });
  expect(recipeRow(last.title)).toBeNull();
});

it("with no routines shows no Routines heading, and every recipe behind the one more row", async () => {
  await show();
  expect(headings()).toEqual(["Recipes"]);
  expect(root.textContent).not.toContain("None yet");
  expect(moreRows()).toHaveLength(1);
  await act(() => { moreRows()[0]?.click(); });
  for (const r of BUILTIN) expect(recipeRow(r.title)).toBeTruthy();
});

it("still shows the Routines heading while routines load", async () => {
  data.routines = null;
  await show();
  expect(headings()).toEqual(["Routines", "Recipes"]);
});
