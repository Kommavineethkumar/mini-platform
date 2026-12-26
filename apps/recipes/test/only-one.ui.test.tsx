// @vitest-environment happy-dom
// "Do this every week?" from another app (`routine.onlyOne`): the routine that does it already opens in place of a second one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN } from "../src/core";
import { App } from "../src/ui/App";
import { ROOT } from "../src/ui/intentThing";
import { sameRoutine } from "../src/ui/onlyOne";

const held = vi.hoisted(() => ({ routines: null as unknown[] | null }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: held.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: vi.fn(async () => {}) }) };
});
const toast = vi.fn();
let root: HTMLElement;
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); toast.mockClear(); });
async function open(routines: unknown[] | null, routine: Record<string, unknown> = { onlyOne: true }) {
  held.routines = routines;
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: { recipeId: "tidy-folder", inputs: { folder: "Downloads", by: "Kind" }, routine } });
  vi.spyOn(mini, "on").mockReturnValue(() => {});
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, openView() {} } });
  vi.spyOn(mini, "call").mockResolvedValue({ entries: [] } as never);
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
}
const row = (id: string, folder: string, extra: object = {}) => ({ id, recipeId: "tidy-folder", label: `Mine ${id}`, inputs: { folder, by: "Month" }, schedule: { kind: "daily", at: "07:00" }, enabled: true, notify: "toast", createdAt: 1, updatedAt: 1, history: [], runs: [], ...extra });
const sheet = () => root.querySelector<HTMLElement>('[role="dialog"]');
const name = () => sheet()?.querySelector<HTMLInputElement>("input")?.value;

describe("only one routine for a thing", () => {
  it("opens the one there is, and says so", async () => {
    await open([row("a", "Desktop"), row("b", `${ROOT}/Downloads`)]);
    expect(sheet()?.textContent).toContain("Edit routine");
    expect(name()).toBe("Mine b");
    expect(toast).toHaveBeenCalledExactlyOnceWith("You already have a routine for this. Here it is.");
  });
  it("starts a new one when there is none for that folder", async () => {
    await open([row("a", "Desktop")]);
    expect(sheet()?.textContent).toContain("New routine");
    expect(toast).not.toHaveBeenCalled();
  });
  it("waits until the routines are read, rather than showing a new one first", async () => {
    await open(null);
    expect(sheet()).toBeNull();
    held.routines = [row("b", "Downloads")];
    await act(async () => { render(<App key="again" />, root); });
    expect(name()).toBe("Mine b");
  });
  it("leaves a link that gives its own time alone: that is a new routine", async () => {
    await open([row("b", "Downloads")], { schedule: { kind: "daily", at: "09:00" } });
    expect(sheet()?.textContent).toContain("New routine");
  });
  it("goes by what it works on, not by how, and takes one that is on before a paused one", () => {
    const recipe = BUILTIN.find((r) => r.id === "tidy-folder"), tabs = BUILTIN.find((r) => r.id === "tabs-to-note");
    if (!recipe || !tabs) throw new Error("missing recipe");
    const rows = [row("off", "Downloads", { enabled: false }), row("on", "./Downloads/")];
    expect(sameRoutine(rows, recipe, { folder: "Downloads", by: "Kind" })?.id).toBe("on");
    expect(sameRoutine(rows.slice(0, 1), recipe, { folder: "Downloads" })?.id).toBe("off");
    expect(sameRoutine([{ recipeId: "tabs-to-note", inputs: {}, enabled: true }], tabs)).toBeDefined();
    expect(sameRoutine([{ recipeId: "other", inputs: {}, enabled: true }], tabs)).toBeUndefined();
  });
});
