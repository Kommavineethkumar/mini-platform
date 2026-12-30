// @vitest-environment happy-dom
// Many routines: found by words, narrowed to those that need the person, copied, and the way to the recipe one runs.
import { mini } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN, type Routine, type RunRecord } from "../src/core";
import { findRoutines } from "../src/findRoutines";
import { type RoutineRow, api } from "../src/ui/api";
import { App } from "../src/ui/App";

const data = vi.hoisted(() => ({ routines: [] as unknown[], redraw: () => {}, refresh: vi.fn(async () => {}) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>(), { useState } = await import("preact/hooks");
  return { ...actual, useData: () => { const [, set] = useState(0); data.redraw = () => set((n) => n + 1); return { recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: data.refresh }; } };
});

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const plain = must(BUILTIN.find((r) => !r.inputs.length)), asks = must(BUILTIN.find((r) => r.inputs.some((i) => i.type === "text")));
const row = (n: number, label: string, o: Partial<RoutineRow> = {}): RoutineRow => ({ id: `rt_${n}`, recipeId: plain.id, label, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o } as RoutineRow);
const failed: RunRecord = { id: "run1", recipeId: plain.id, routineId: "rt_3", at: 1_700_000_000_000, durationMs: 9, via: "schedule", status: "error", summary: "Failed: Folder not found", steps: [{ action: "files.read.v1", label: "Read folder", status: "error", error: "Folder not found", ms: 4 }] } as RunRecord;
const many = (): RoutineRow[] => ["Morning notes", "Tidy downloads", "Weekly review", "Vendor check", "Read later", "Board digest", "Plan tomorrow", "Close the month"].map((label, n) => row(n, label, n === 3 ? { history: [failed] } : n === 5 ? { schedule: { kind: "weekdays", at: "17:30" } } : {}));

let root: HTMLElement, oldUi: PropertyDescriptor;
beforeEach(async () => {
  data.routines = many();
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {} } });
  root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });

const wait = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const named = (label: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(label));
const press = async (label: string) => { const b = must(named(label)); await act(async () => { b.click(); }); await wait(); };
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search routines"]'));
const find = async (words: string) => { const el = search(); await act(async () => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const labels = () => [...root.querySelectorAll(".rc-list .rc-row-open .t")].map((t) => t.textContent);

describe("finding a routine", () => {
  it("finds it by its name, its recipe or when it runs, and says so when nothing fits", async () => {
    await find("vendor"); expect(labels()).toEqual(["Vendor check"]);
    await find("weekday"); expect(labels()).toEqual(["Board digest"]);
    await find("weekly"); expect(labels()[0]).toBe("Weekly review");
    await find("zzz"); expect(labels()).toEqual([]);
    expect(root.textContent).toContain("No routines fit “zzz”");
    await press("Show all routines"); expect(labels()).toHaveLength(8);
  });
  it("has / for the search, Escape to empty it, and Enter opens the only one found", async () => {
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(search());
    await find("tidy");
    await act(async () => { search().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(named("Hide history of Tidy downloads")).toBeTruthy();
    await act(async () => { search().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(labels()).toHaveLength(8);
  });
  it("narrows to those that need the person, and shows all once none does", async () => {
    await press("Needs you"); expect(labels()).toEqual(["Vendor check"]);
    data.routines = many().map((r) => ({ ...r, history: [] })); await act(async () => { data.redraw(); });
    expect(labels()).toHaveLength(8);
  });
  it("leaves a short list without a search", async () => {
    data.routines = many().slice(0, 3); await act(async () => { data.redraw(); });
    expect(root.querySelector('input[aria-label="Search routines"]')).toBeNull();
  });
  it("looks into answers and chats too", () => {
    const rows = [row(1, "A", { inputs: { topic: "Invoices" } }), row(2, "B", { recipeId: "gone" })] as (Routine & RoutineRow)[];
    expect(findRoutines(rows, "invoices", BUILTIN).map((r) => r.id)).toEqual(["rt_1"]);
    expect(findRoutines(rows, " ", BUILTIN)).toHaveLength(2);
  });
});

describe("from a routine", () => {
  it("opens the recipe it runs, with its answers", async () => {
    const input = must(asks.inputs.find((i) => i.type === "text"));
    data.routines = [row(1, "Its own", { recipeId: asks.id, inputs: { [input.name]: "Lisbon" } })]; await act(async () => { data.redraw(); });
    await press("More for Its own"); await press("Open its recipe");
    const sheet = must(document.querySelector('[role="dialog"]'));
    expect(sheet.getAttribute("aria-label")).toBe(`Recipe ${asks.title}`);
    expect([...sheet.querySelectorAll<HTMLInputElement>("input,textarea")].map((i) => i.value)).toContain("Lisbon");
  });
  it("makes a copy with its time and choices, as a new routine that the list goes to", async () => {
    const kept: Routine[] = [];
    vi.spyOn(api, "saveRoutine").mockImplementation(async (r) => { kept.push(r); return undefined; });
    data.refresh.mockImplementation(async () => { if (kept[0]) { data.routines = [...many(), { ...kept[0], history: [] }]; data.redraw(); } });
    await find("board");
    await press("More for Board digest"); await press("Make a copy…");
    expect(must(document.querySelector('[role="dialog"]')).textContent).toContain("New routine");
    await press("Save"); await wait(80);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ label: "Board digest (copy)", recipeId: plain.id, schedule: { kind: "weekdays", at: "17:30" }, enabled: true, notify: "toast" });
    expect(kept[0]?.id).not.toBe("rt_5");
    expect(labels()).toContain("Board digest (copy)");
    expect(search().value).toBe("");
    expect(root.querySelector(".rc-row.made")?.textContent).toContain("Board digest (copy)");
  });
  it("makes a copy of one that continues a chat, with its message, months and mode, and none of its runs or pauses", async () => {
    const schedule = { kind: "monthly", on: "first monday", at: "09:00", every: 3, date: "2027-01-01" } as const;
    const chat = row(1, "Quarter review", {
      kind: "heartbeat", recipeId: "", heartbeat: { conversationId: "c_ops", prompt: "What changed this quarter?", chatTitle: "Ops" }, mode: "read", createdBy: "agent", schedule, notify: "island", respectFocus: true,
      enabled: false, pausedReason: "Paused after 5 failed runs", skipUntil: 5, failures: 3, nextSlot: 7, ranOnce: 9, stands: { was: 1, now: 2 }, botTrigger: { botId: "b_1", event: "x.y" },
    } as never);
    data.routines = [chat, row(2, "A note", { kind: "note", recipeId: "note-x", note: { noteId: "n_1", title: "A note", text: "" } } as never)]; await act(async () => { data.redraw(); });
    const kept: Routine[] = [];
    vi.spyOn(api, "saveRoutine").mockImplementation(async (r) => { kept.push(r); return undefined; });
    await press("More for Quarter review"); await press("Make a copy…");
    expect(must(document.querySelector('[role="dialog"]')).textContent).toContain("Continue a chat on a schedule");
    await press("Save"); await wait(80);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ kind: "heartbeat", label: "Quarter review (copy)", heartbeat: { conversationId: "c_ops", prompt: "What changed this quarter?", chatTitle: "Ops" }, mode: "read", createdBy: "you", schedule, notify: "island", respectFocus: true, enabled: true, botTrigger: { botId: "b_1", event: "x.y" } });
    expect(kept[0]?.id).not.toBe("rt_1");
    for (const k of ["pausedReason", "skipUntil", "failures", "nextSlot", "ranOnce", "stands", "history", "host"]) expect(kept[0], k).not.toHaveProperty(k);
    // A recipe note keeps one schedule, set in Notes.
    await press("More for A note");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).not.toContain("Make a copy…");
  });
});
