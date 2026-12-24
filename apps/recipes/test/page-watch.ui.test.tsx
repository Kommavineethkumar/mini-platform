// @vitest-environment happy-dom
// "Tell me when this page changes" on screen: set up from the Browser's menu, the list of watched pages, and stopping one.
import { mini } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN, type Routine } from "../src/core";
import { type RoutineRow, api } from "../src/ui/api";
import { App, UNDO } from "../src/ui/App";

const data = vi.hoisted(() => ({ routines: [] as unknown[], refresh: vi.fn(async () => {}) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: data.refresh }) };
});

const URL_ = "https://shop.example/kettle";
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({ id: "rt_1", recipeId: "watch-page", label: "Blue kettle", inputs: { url: URL_ }, watch: { title: "Blue kettle", look: "appears", words: "In stock" }, schedule: { kind: "hours", every: 1 }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o });
const other = (): RoutineRow => ({ ...row(), id: "rt_2", recipeId: "daily-standup", label: "Standup", inputs: {}, watch: undefined });

let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
/** Labs, "Check a web page by itself". */
let lab = true;
async function open(params: Record<string, unknown>, routines: RoutineRow[] = [], states: Record<string, unknown> = {}) {
  data.routines = routines;
  let command: ((c: { name: string; args?: unknown }) => void) | undefined;
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params });
  vi.spyOn(mini, "settings", "get").mockReturnValue({ labsPageWatch: lab });
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: never) => { if (ev === "command") command = cb; return () => {}; }) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini, "cap").mockImplementation((async (_c: string, op: string, a: { keys: string[] }) => (op === "getMany" ? { values: Object.fromEntries(a.keys.flatMap((k) => (states[k] ? [[k, states[k]]] : []))) } : {})) as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(mini.kv, "delete").mockResolvedValue(undefined as never);
  const call = vi.spyOn(mini, "call").mockResolvedValue({} as never);
  const ui = { setTitle() {}, toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() };
  Object.defineProperty(mini, "ui", { configurable: true, value: ui });
  root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root));
  await settle();
  return { ui, call, command: async (c: { name: string; args?: unknown }) => { await act(() => { command?.(c); }); await settle(); } };
}
afterEach(async () => { await act(() => render(null, root)); root.remove(); lab = true; vi.restoreAllMocks(); data.refresh.mockClear(); });

const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No “${text}”`); await act(() => { b.click(); }); await settle(); };
const pick = async (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label)?.querySelector("input"); if (!l) throw new Error(label); await act(() => { l.click(); }); await settle(); };
const type = async (name: string, value: string) => { const i = document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`); if (!i) throw new Error(name); await act(() => { i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

describe("with checking a page by itself off in Labs", () => {
  beforeEach(() => { lab = false; });
  it("offers no new page to watch, from More or from another app", async () => {
    await open({ tab: "routines", watch: { url: URL_, title: "Blue kettle" } });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await press("More");
    expect(document.body.textContent).toContain("Continue a chat on a schedule");
    expect(document.body.textContent).not.toContain("Watch a web page…");
  });
  it("keeps the pages that are watched, to change or stop", async () => {
    await open({ tab: "routines" }, [row()]);
    expect(document.querySelector(".rc-watched")?.textContent).toContain("Blue kettle");
    expect(button("Watch Blue kettle")).toBeTruthy();
  });
});

describe("setting one up", () => {
  it("opens from a link to the recipe as a routine, and from More", async () => {
    await open({ recipeId: "watch-page", inputs: { url: URL_ }, routine: { label: "Blue kettle", schedule: { kind: "daily", at: "09:00" } } });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Tell me when this page changes");
    await press("Cancel");
    await press("More");
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Watch a web page"));
    await act(() => { item?.click(); });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Page address");
  });
  it("comes from the Browser with the page filled in, looks at once, and says what it found", async () => {
    const saved: Routine[] = [];
    vi.spyOn(api, "routines").mockResolvedValue([]);
    vi.spyOn(api, "saveRoutine").mockImplementation(async (r) => { saved.push(r); return {} as never; });
    vi.spyOn(api, "runNow").mockResolvedValue({ started: true, record: { status: "ok", summary: "“In stock” is not on the page now. Mini tells you when it is." } as never });
    await open({ tab: "routines", watch: { url: URL_, title: "Blue kettle" } });
    const sheet = document.querySelector('[role="dialog"]');
    expect(sheet?.textContent).toContain("Blue kettle");
    expect(sheet?.textContent).toContain("without your sign-in");
    expect(document.querySelector('input[type="url"]')).toBeNull();
    await pick("A word or phrase appears");
    await press("Start watching");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Say which word or phrase to look for.");
    await type("Word or phrase", "  In   stock ");
    await press("Start watching");
    expect(saved).toEqual([expect.objectContaining({ recipeId: "watch-page", label: "Blue kettle", inputs: { url: URL_ }, watch: { title: "Blue kettle", look: "appears", words: "In stock" }, schedule: { kind: "hours", every: 1 }, enabled: true, notify: "toast" })]);
    expect(api.runNow).toHaveBeenCalledWith(saved[0]?.id);
    expect(document.querySelector('[role="dialog"] [role="status"]')?.textContent).toContain("Mini tells you when it is.");
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/watch ?ID/i);
  });

  it("refuses an address that is not a web page, and a page past the bound", async () => {
    const save = vi.spyOn(api, "saveRoutine");
    const v = await open({ tab: "routines", watch: { url: "javascript:alert(1)", title: "x" } });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await v.command({ name: "view.params", args: { watch: { url: URL_, title: "Kettle" } } });
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    await press("Cancel");
    data.routines = Array.from({ length: 20 }, (_, i) => row({ id: `rt_${i}`, inputs: { url: `${URL_}/${i}` } }));
    await v.command({ name: "view.params", args: { watch: { url: URL_, title: "Kettle" } } });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("You watch 20 pages already.");
    expect((button("Start watching") as HTMLButtonElement).disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("does not open again by itself in a view that comes back with an old press", async () => {
    await open({ tab: "routines", watch: { url: URL_, title: "Kettle", at: Date.now() - 600_000 } });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("nor to choose a word for a page that is watched again", async () => {
    await open({ tab: "routines", routineId: "rt_1", watchWords: true }, [row()]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("never makes a second watch of a page another view added meanwhile", async () => {
    const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({} as never);
    vi.spyOn(api, "routines").mockResolvedValue([row({ id: "rt_9" })]);
    vi.spyOn(api, "runNow").mockResolvedValue({ started: true });
    await open({ watch: { url: URL_, title: "Kettle" } });
    await press("Start watching");
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "rt_9", watch: { title: "Kettle", look: "any" } }));
  });

  it("the same page again is the watch there is", async () => {
    await open({ watch: { url: URL_, title: "Kettle" } }, [row()]);
    expect(button("Save")).toBeTruthy();
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Word or phrase"]')?.value).toBe("In stock");
  });
});

describe("the list", () => {
  it("shows a watched page as a page, apart from the routines", async () => {
    await open({ tab: "routines" }, [row(), other()], { "watch-state:rt_1": { at: Date.now() - 300_000, present: true, line: "“In stock” is on the page now", foundAt: Date.now() - 300_000 } });
    const section = document.querySelector(".rc-watched");
    expect(section?.textContent).toContain("Pages being watched");
    expect(section?.textContent).toContain("shop.example“In stock” appearsEvery hour");
    expect(section?.textContent).toContain("Looked 5 min ago");
    expect(section?.textContent).toContain("“In stock” is on the page now");
    expect(section?.textContent).not.toContain("Watch a web page");
    expect(document.querySelector('[data-mini-region="routine-list"]')?.textContent).toContain("Standup");
    expect(document.querySelector('[data-mini-region="routine-list"]')?.textContent).not.toContain("Blue kettle");
  });

  it("pauses, opens the page, and stops with a way back; the Browser lets go of the page", async () => {
    const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({} as never);
    const gone = { routine: row(), history: [] };
    vi.spyOn(api, "deleteRoutine").mockResolvedValue(gone);
    const restore = vi.spyOn(api, "restoreRoutine").mockResolvedValue();
    const v = await open({ tab: "routines" }, [row()]);
    await press("Watch Blue kettle");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: "rt_1", enabled: false }));
    await press("More for Blue kettle");
    await press("Open the page");
    expect(v.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main", params: { url: URL_, reload: true } });
    await press("More for Blue kettle");
    await press("Stop watching");
    expect(v.call).toHaveBeenCalledWith("browser.page.compare.v1", { watchId: "w-rt_1", watch: { forget: true } });
    expect(v.ui.toast).toHaveBeenCalledWith("Stopped watching “Blue kettle”", UNDO);
    await v.command({ name: "toast.action", args: { action: UNDO } });
    expect(restore).toHaveBeenCalledWith(gone);
  });

  it("offers a word when the page changes too often, from the row and from its message", async () => {
    const noisy = row({ enabled: false, pausedReason: "It changes at almost every check.", watch: { title: "Blue kettle", look: "any" } });
    const v = await open({ tab: "routines" }, [noisy], { "watch-state:rt_1": { noisy: true, at: 1 } });
    expect(button("Keep telling me")).toBeTruthy();
    await press("Choose a word or phrase…");
    expect(document.querySelector('input[aria-label="Word or phrase"]')).toBeTruthy();
    await press("Cancel");
    await v.command({ name: "view.params", args: { tab: "routines", routineId: "rt_1", watchWords: true } });
    expect(document.querySelector('input[aria-label="Word or phrase"]')).toBeTruthy();
  });
});
