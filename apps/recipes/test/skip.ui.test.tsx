// @vitest-environment happy-dom
// Skip runs in the Routines tab: the row's menu, the choices with when the routine runs again, a day chosen by hand, a save
// that fails, and Stop skipping. Only the routine's own record is written; the host's schedule is left alone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, KEY, type Routine } from "../src/core";
import type { RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";
import { RoutineSheet } from "../src/ui/RoutineSheet";

const data = vi.hoisted(() => ({ routines: [] as unknown[], refresh: vi.fn(async () => {}) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: data.refresh }) };
});

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const recipe = must(BUILTIN.find((r) => !r.inputs.some((i) => i.required)));
const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const at = (day: number, h: number) => new Date(2026, 11, day, h).getTime();
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "rt_a", recipeId: recipe.id, label: "Morning brief", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: -new Date(NOW).getTimezoneOffset(), notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [],
  host: { id: "rt_a", nextAt: at(25, 9), runs: 3, describe: "Daily 09:00", enabled: true }, ...o,
} as RoutineRow);

const kv = new Map<string, unknown>();
const toast = vi.fn();
const cap = vi.fn();
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); data.refresh.mockClear(); toast.mockClear(); kv.clear(); });

async function open(r: RoutineRow) {
  data.routines = [r];
  const { history: _h, host: _s, ...stored } = r;
  kv.set(KEY.routine + r.id, stored);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k) ?? null) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { kv.set(k, v); }) as never);
  cap.mockReset().mockResolvedValue({});
  vi.spyOn(mini, "cap").mockImplementation(cap as never);
  const oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError: toast } });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root));
  return { root, close: async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", oldUi); } };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const click = async (e: HTMLElement | null | undefined) => { const b = must(e); await act(async () => { b.click(); await settle(); }); };
const menu = async (root: HTMLElement) => { await click(root.querySelector<HTMLElement>('[aria-label="More for Morning brief"]')); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]; };
const item = (items: HTMLElement[], text: string) => items.find((b) => b.textContent?.trim() === text);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (text: string) => [...must(dialog()).querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const radio = (text: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(text)));
const stored = () => kv.get(`${KEY.routine}rt_a`) as Routine;
const writes = () => vi.mocked(mini.kv.set).mock.calls.filter(([k]) => k === `${KEY.routine}rt_a`);

describe("Skip runs…", () => {
  it("skips the next run in two presses, saying when it runs again, and leaves the host's schedule alone", async () => {
    const v = await open(row());
    await click(item(await menu(v.root), "Skip runs…"));
    expect(radio("The next run only").textContent).toContain("Runs again Sat 09:00");
    expect(radio("For a week").textContent).toContain("Runs again Thu 31 Dec 09:00");
    await click(button("Skip runs"));
    expect(stored().skipUntil).toBe(at(25, 9) + 1);
    expect(stored()).toMatchObject({ enabled: true, label: "Morning brief" });
    expect(cap.mock.calls.filter(([c]: unknown[]) => c === "schedule")).toEqual([]);
    expect(toast).toHaveBeenCalledWith("Skipping “Morning brief”. Runs again Sat 09:00");
    expect(data.refresh).toHaveBeenCalled();
    expect(dialog()).toBeNull();
    await v.close();
  });

  it("a day of one's own: says why a day cannot be used, and Skip runs waits for one that can", async () => {
    const v = await open(row());
    await click(item(await menu(v.root), "Skip runs…"));
    await click(radio("Until a day I choose").querySelector("input"));
    const field = must(must(dialog()).querySelector<HTMLInputElement>('input[type="date"]'));
    expect(field.value).toBe("2026-12-31");
    const type = (value: string) => act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); await settle(); });
    await type("2026-12-25");
    expect(must(dialog()).textContent).toContain("No run is due before that day. Choose a later one.");
    expect(must(button("Skip runs")).disabled).toBe(true);
    await type("");
    expect(must(button("Skip runs")).disabled).toBe(true);
    await type("2027-01-04");
    expect(must(dialog()).textContent).toContain("Runs again Mon 4 Jan 09:00");
    await click(button("Skip runs"));
    expect(stored().skipUntil).toBe(new Date(2027, 0, 4).getTime());
    await v.close();
  });

  it("Cancel changes nothing; a save that fails says so and keeps the question open", async () => {
    const v = await open(row());
    await click(item(await menu(v.root), "Skip runs…"));
    await click(button("Cancel"));
    expect(writes()).toEqual([]);
    await click(item(await menu(v.root), "Skip runs…"));
    kv.delete(`${KEY.routine}rt_a`); // deleted in another window meanwhile
    await click(button("Skip runs"));
    expect(must(dialog()).querySelector('[role="alert"]')?.textContent).toBe("This routine is no longer here.");
    expect(writes()).toEqual([]);
    expect(must(button("Skip runs")).disabled).toBe(false);
    await v.close();
  });

  it("while skipping, the row says until when and its menu stops it", async () => {
    const v = await open(row({ skipUntil: at(28, 0) }));
    expect(v.root.textContent).toContain("Skipping runs until Mon 09:00");
    const items = await menu(v.root);
    expect(item(items, "Skip runs…")).toBeUndefined();
    await click(item(items, "Stop skipping runs"));
    expect(stored()).not.toHaveProperty("skipUntil");
    expect(toast).toHaveBeenCalledWith("“Morning brief” runs on its schedule again");
    await v.close();
  });

  it("is not offered for a paused routine", async () => {
    const v = await open(row({ enabled: false }));
    expect(item(await menu(v.root), "Skip runs…")).toBeUndefined();
    await v.close();
  });

  it("editing a routine keeps what is being skipped", async () => {
    const r = row({ skipUntil: at(28, 0) });
    const v = await open(r);
    cap.mockResolvedValue({ schedule: { nextAt: at(25, 9) } });
    const root = document.createElement("div"); document.body.append(root);
    await act(() => render(<RoutineSheet recipe={recipe} routine={r} actions={[]} installed={new Set()} onClose={() => {}} onSaved={() => {}} />, root));
    await click([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save"));
    expect(writes()).toHaveLength(1);
    expect(stored().skipUntil).toBe(at(28, 0));
    await act(() => render(null, root)); root.remove();
    await v.close();
  });
});
