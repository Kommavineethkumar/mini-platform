// @vitest-environment happy-dom
// A stopped routine's row: the sentence, its one button, the form it opens at the field to change, and the pause that ends with the fix.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type RunRecord } from "../src/core";
import { type RoutineRow, api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { sameNameElsewhere } from "../src/ui/FixIt";

const data = vi.hoisted(() => ({ routines: [] as unknown[], installed: new Set<string>(), refresh: vi.fn(async () => {}) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: data.installed, error: null, routineError: null, refresh: data.refresh }) };
});
const SAID = "The folder Invoices is not there any more, so nothing was tidied.";
const stopped = (o: Partial<RunRecord> = {}): RunRecord => ({
  id: "run1", recipeId: "tidy-folder", routineId: "rt_a", at: Date.now() - 60_000, durationMs: 9, via: "manual", status: "error", summary: SAID, fail: { cause: "gone", step: 1, input: "folder", value: "Invoices" },
  steps: [{ action: "files.tidy.plan.v1", label: "See what can go where", status: "error", error: "The folder Invoices does not exist.", ms: 4 }], ...o,
});
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({ id: "rt_a", recipeId: "tidy-folder", label: "Tidy the invoices", inputs: { folder: "Invoices", by: "Kind" }, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [stopped()], ...o } as RoutineRow);

afterEach(() => { vi.restoreAllMocks(); data.routines = []; data.installed = new Set(); document.body.innerHTML = ""; });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 5)); });
const HITS = { results: [{ path: "Archive/Invoices", kind: "dir" }, { path: "Archive/Invoices 2025", kind: "dir" }], truncated: false };

async function open(r: RoutineRow, hits: unknown = HITS) {
  data.routines = [r];
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: { tab: "routines" } } as never);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  const call = vi.spyOn(mini, "call").mockImplementation((async (a: string) => (a === "files.search.v1" ? hits : a === "files.list.v1" ? { entries: [{ kind: "dir", path: "Archive" }] } : {})) as never);
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue(undefined);
  const toast = vi.fn(), openView = vi.fn(), was = Object.getOwnPropertyDescriptor(mini, "ui");
  if (!was) throw new Error("no ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, openView } });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root)); await settle();
  return { root, call, save, toast, openView, close: async () => { await act(() => render(null, root)); Object.defineProperty(mini, "ui", was); } };
}
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")];
const press = async (words: string, scope: ParentNode = document) => { const b = buttons(scope).find((x) => x.textContent?.trim() === words); if (!b) throw new Error(`no “${words}”`); b.focus(); await act(async () => { b.click(); }); await settle(); };
const focused = () => { const a = document.activeElement as HTMLElement; return document.getElementById((a.getAttribute("aria-labelledby") ?? "").split(" ")[0] ?? "")?.textContent ?? a.textContent; };

it("one button, the app's words under details, and the form opens with the folder in focus", async () => {
  const v = await open(row());
  expect(v.root.querySelector(".rc-row-fix")?.textContent).toBe(`${SAID}Choose another folder`);
  await act(async () => { v.root.querySelector<HTMLElement>(".rc-row-open")?.click(); });
  const box = v.root.querySelector<HTMLElement>(".rc-fail");
  if (!box) throw new Error("no box");
  expect(box.querySelector(".rc-fail-why")?.textContent).toBe(SAID);
  expect(buttons(box).map((b) => b.textContent)).toEqual(["Choose another folder"]);
  expect(box.querySelector("details")?.open).toBe(false);
  expect(box.querySelector("details")?.textContent).toContain("The folder Invoices does not exist.");
  await press("Choose another folder", box);
  expect(focused()).toBe("Folder");
  expect(v.call).toHaveBeenCalledWith("files.search.v1", expect.objectContaining({ query: "Invoices", namesOnly: true, folders: true }));
  // Offered, not taken: the answer is as it was until the person presses.
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("One with the same name is at Archive/Invoices.");
  await press("Use this one");
  expect(focused()).toBe("Folder");
  await press("Save");
  expect(v.save.mock.calls[0]?.[0]).toMatchObject({ enabled: true, inputs: { folder: "Archive/Invoices" } });
  await v.close();
});

it("one paused for failing is turned back on with the fix, and says so; without the fix it stays off", async () => {
  const off = row({ enabled: false, pausedReason: `Paused after 5 failed runs in a row: ${SAID}`, failures: 5 });
  const v = await open(off);
  await press("Choose another folder");
  expect(document.body.textContent).not.toContain("Saving turns it back on");
  await press("Use this one");
  expect(document.body.textContent).toContain("It was paused because it kept failing. Saving turns it back on.");
  await press("Save");
  expect(v.save.mock.calls[0]?.[0]).toMatchObject({ enabled: true });
  expect(v.save.mock.calls[0]?.[0]).not.toHaveProperty("failures");
  expect(v.toast).toHaveBeenCalledWith("Saved “Tidy the invoices” and turned it back on");
  await v.close();
  const again = await open(off, { results: [], truncated: false });
  await press("Choose another folder"); await press("Save");
  expect(again.save.mock.calls.at(-1)?.[0]).toMatchObject({ enabled: false });
  await again.close();
});

it("once the folder is another one the button runs it again, and a run that works turns a paused one back on", async () => {
  const v = await open(row({ inputs: { folder: "Archive/Invoices", by: "Kind" }, enabled: false, pausedReason: "Paused after 5 failed runs in a row: x" }));
  const run = vi.spyOn(api, "runNow").mockResolvedValue({ started: true, record: stopped({ id: "run2", status: "ok", summary: "Moved 1 file", fail: undefined, steps: [] }) });
  await press("Run again", v.root.querySelector(".rc-row-fix") ?? undefined);
  expect(run).toHaveBeenCalledExactlyOnceWith("rt_a");
  expect(v.save.mock.calls[0]?.[0]).toMatchObject({ enabled: true });
  expect(v.toast).toHaveBeenCalledWith("“Tidy the invoices” worked, so it is turned back on");
  await v.close();
});

it("one the person paused themselves stays off after a run", async () => {
  const v = await open(row({ inputs: { folder: "B", by: "Kind" }, enabled: false }));
  vi.spyOn(api, "runNow").mockResolvedValue({ started: true, record: stopped({ id: "run2", status: "ok", fail: undefined, steps: [] }) });
  await press("Run again", v.root.querySelector(".rc-row-fix") ?? undefined);
  expect(v.save).not.toHaveBeenCalled();
  await v.close();
});

it("an app that is off opens at its page in Library; where nothing helps there is no button", async () => {
  const v = await open(row({ history: [stopped({ summary: "Files is turned off or not installed, so nothing was tidied.", fail: { cause: "app", step: 1, app: "dev.mini.files" } })] }));
  await press("Find Files in Library");
  expect(v.openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { appId: "dev.mini.files", section: "data", show: "dev.mini.files" } });
  await v.close();
  const none = await open(row({ history: [stopped({ summary: "Files can no longer do “X”, so nothing was tidied.", fail: { cause: "action", step: 1, app: "dev.mini.files" } })] }));
  expect(buttons(none.root.querySelector(".rc-row-fix") ?? document)).toEqual([]);
  await none.close();
});

it("offers one elsewhere only when it is the only one, of that very name and kind, and all was looked through", async () => {
  const of = (r: unknown) => { vi.spyOn(mini, "call").mockResolvedValue(r as never); return sameNameElsewhere("Invoices", "dir"); };
  expect(await of(HITS)).toBe("Archive/Invoices");
  expect(await of({ ...HITS, truncated: true })).toBeNull();
  expect(await of({ results: [...HITS.results, { path: "Old/Invoices", kind: "dir" }], truncated: false })).toBeNull();
  expect(await of({ results: [{ path: "Archive/Invoices", kind: "file" }], truncated: false })).toBeNull();
});
