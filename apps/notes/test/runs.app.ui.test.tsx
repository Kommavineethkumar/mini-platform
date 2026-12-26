// @vitest-environment happy-dom
// A note that runs, in the Notes view: the run block shows on a recipe or notebook note only, "New recipe" and "New
// notebook" make a note of that kind holding a starter, and changing the kind away from recipe keeps every word of the
// text. (Notes' worker and manifest: runs.worker.test.ts.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { NOTEBOOK_STARTER, RECIPE_STARTER, RUN_ACTIONS } from "@mini/sdk/runs";

type Row = { id: string; text: string; title: string; pinned: boolean; kind?: string; createdAt: number; updatedAt: number };
const note = (id: string, text: string, updatedAt: number, kind?: string): Row => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^#\s*/, ""), pinned: false, ...(kind ? { kind } : {}), createdAt: 1, updatedAt });
const RECIPE = note("n_5", RECIPE_STARTER.replace("# New recipe", "# Weekly report"), 5_000, "recipe");
const PLAIN = note("n_1", "Plan\nthe plan", 4_000);

type Patch = { text?: string; pinned?: boolean; kind?: string };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async (): Promise<unknown[]> => []),
  search: vi.fn(async (): Promise<unknown[]> => []),
  create: vi.fn(async (_text: string, _pinned?: boolean, _ws?: string, _fork?: string, _kind?: string): Promise<{ id?: string; note?: unknown }> => ({})),
  update: vi.fn(async (_id: string, _patch: Patch, _ws?: string): Promise<unknown> => ({})),
  remove: vi.fn(), restore: vi.fn(),
  trash: vi.fn(async (): Promise<unknown[]> => []),
  revisions: vi.fn(async (): Promise<unknown[]> => []),
  restoreRevision: vi.fn(),
  get: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, invoke: vi.fn(), cap: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    cap: sdk.cap, invoke: sdk.invoke, invokeOrWait: sdk.invoke,
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
let library: Row[] = [];
beforeEach(() => {
  vi.clearAllMocks(); sdk.params = {};
  library = [RECIPE, PLAIN];
  apiMocks.list.mockImplementation(async () => library);
  apiMocks.trash.mockResolvedValue([]); apiMocks.search.mockResolvedValue([]); apiMocks.revisions.mockResolvedValue([]);
  apiMocks.create.mockImplementation(async (text, _pin, _ws, _fork, kind) => { const n = note(`n_${library.length + 10}`, text, 9_000, kind); library = [n, ...library]; return { id: n.id, note: n }; });
  apiMocks.update.mockImplementation(async (id, patch) => {
    const found = library.find((n) => n.id === id);
    if (!found) throw new Error(`no note ${id}`);
    const next = { ...found, ...patch };
    library = library.map((n) => (n.id === id ? next : n));
    return next;
  });
  sdk.cap.mockResolvedValue({ actions: [{ id: RUN_ACTIONS.recipe.run, appId: RUN_ACTIONS.recipe.app }] });
  sdk.invoke.mockResolvedValue({ status: "ok", output: { runs: [] } });
});
afterEach(() => render(null, host));
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const block = () => host.querySelector(".editor .run-block");
const kindButton = () => [...host.querySelectorAll<HTMLButtonElement>(".editor .bar button")].find((b) => /Change kind/.test(b.getAttribute("aria-label") ?? ""));
const menuItem = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Change kind"] [role="menuitem"]')].find((m) => m.textContent === name);
/** A row of a portalled menu, by its words. */
const menuRow = (menu: string, name: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="menu"][aria-label="${menu}"] [role="menuitem"]`)].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
/** The empty editor's starters are rows of "Start from a template…". */
const fromTemplate = async (name: string) => { await click(button("Start from a template…")); return menuRow("Templates", name); };
/** A plain note's kind is changed from the toolbar's More menu. */
const kindFromMore = async () => { await click(host.querySelector('.editor .bar [aria-label="More"]')); if (menuRow("More", "More…")) await click(menuRow("More", "More…")); await click(menuRow("More", "Change kind…")); };

describe("a note that runs, in Notes", () => {
  it("a recipe note shows its run block with its steps; a plain note has none; nothing runs by itself", async () => {
    sdk.params = { noteId: "n_5" };
    await mount();
    expect(block()?.getAttribute("aria-label")).toBe("Recipe: run");
    expect(block()?.querySelector('ol[aria-label="Steps"]')?.textContent).toContain("Read the day's activity");
    // only the catalogue and the note's past runs were read
    expect(sdk.invoke.mock.calls.map(([a]) => a)).toEqual([RUN_ACTIONS.recipe.runs]);
    expect(sdk.invoke.mock.calls.some(([a]) => a === RUN_ACTIONS.recipe.run)).toBe(false);
    render(null, host);
    sdk.params = { noteId: "n_1" };
    await mount();
    expect(host.querySelector(".editor textarea")).toBeTruthy();
    expect(block()).toBeNull();
  });

  it("changing the kind away from recipe keeps the text and takes the run block away", async () => {
    sdk.params = { noteId: "n_5" };
    await mount();
    expect(block()).toBeTruthy();
    await click(kindButton());
    await click(menuItem("Note"));
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    expect(apiMocks.update).toHaveBeenCalledWith("n_5", { kind: "note" }, "local:ws_1");
    expect(library.find((n) => n.id === "n_5")?.text).toBe(RECIPE.text);
    expect(host.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(RECIPE.text);
    expect(block()).toBeNull();
    // and back: the same text runs again (a plain note's kind is in More)
    expect(kindButton()).toBeUndefined();
    await kindFromMore();
    await click(menuItem("Recipe"));
    expect(block()).toBeTruthy();
    expect(host.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(RECIPE.text);
  });

  it("keeps the latest saved title when an earlier kind change replies late", async () => {
    sdk.params = { noteId:RECIPE.id };
    const classified = {...RECIPE, kind:"note", updatedAt:10_000};
    const newer = {...classified, text:"Updated title\nLatest draft", title:"Updated title", updatedAt:11_000};
    let finish!: () => void;
    const held = new Promise<typeof classified>(resolve => { finish = () => resolve(classified); });
    apiMocks.update.mockImplementationOnce(() => held).mockResolvedValueOnce(newer);
    const titles = () => [...host.querySelectorAll(".item .title")].map(el => el.textContent);
    try {
      await mount();
      await click(kindButton());
      await click(menuItem("Note"));
      expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(RECIPE.id, {kind:"note"}, "local:ws_1");
      const box = must(host.querySelector<HTMLTextAreaElement>(".editor textarea"));
      await act(() => {
        box.focus();
        box.value = newer.text;
        box.dispatchEvent(new Event("input", {bubbles:true}));
        box.blur();
      });
      await vi.waitFor(() => expect(titles()).toContain(newer.title));
      await act(async () => { finish(); await held; });
      await tick();
      expect(titles()).toContain(newer.title);
      expect(titles()).not.toContain(RECIPE.title);
      expect(host.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(newer.text);
      expect(apiMocks.update).toHaveBeenCalledTimes(2);
    } finally { finish(); }
  });

  it("New recipe and New notebook make a note of that kind holding a starter, and open it", async () => {
    await mount();
    await click(await fromTemplate("New recipe"));
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith(RECIPE_STARTER, false, "local:ws_1", undefined, "recipe");
    expect(apiMocks.update).not.toHaveBeenCalled();
    await tick();
    expect(block()?.getAttribute("aria-label")).toBe("Recipe: run");
    expect(host.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(RECIPE_STARTER);

    render(null, host); vi.clearAllMocks();
    apiMocks.list.mockImplementation(async () => library);
    await mount();
    await click(await fromTemplate("New notebook"));
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith(NOTEBOOK_STARTER, false, "local:ws_1", undefined, "notebook");
    expect(apiMocks.update).not.toHaveBeenCalled();
    await tick();
    expect(block()?.getAttribute("aria-label")).toBe("Notebook: run");
  });

  it("does not leave a plain starter when a separate classification write would fail", async () => {
    apiMocks.update.mockRejectedValueOnce(new Error("Classification write refused"));
    await mount();
    await click(await fromTemplate("New recipe"));
    expect(library.filter(row => row.text === RECIPE_STARTER).map(row => row.kind)).toEqual(["recipe"]);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(block()?.getAttribute("aria-label")).toBe("Recipe: run");
    apiMocks.update.mockReset();
  });

  it("does not create two Recipes when the first starter creation is pending", async () => {
    let refuse!: (error: Error) => void;
    const held = new Promise<never>((_, reject) => { refuse = reject; });
    void held.catch(() => {});
    apiMocks.create.mockImplementationOnce(() => held);
    try {
      await mount();
      const create = must(await fromTemplate("New recipe"));
      await act(() => { create.click(); create.click(); });
      await tick();
      expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith(RECIPE_STARTER, false, "local:ws_1", undefined, "recipe");
      expect(library.filter(row => row.text === RECIPE_STARTER)).toHaveLength(0);
    } finally {
      await act(async () => { refuse(new Error("Fixture starter refused")); await held.catch(() => {}); });
    }
    await tick();
    expect(host.textContent).toContain("Fixture starter refused");
    expect(apiMocks.create).toHaveBeenCalledTimes(1);
    await click(await fromTemplate("New recipe"));
    expect(apiMocks.create).toHaveBeenCalledTimes(2);
    expect(library.filter(row => row.text === RECIPE_STARTER)).toHaveLength(1);
    expect(block()?.getAttribute("aria-label")).toBe("Recipe: run");
  });

  it("keeps the note opened while a runnable starter is still being created", async () => {
    const starter = note("n_starter", RECIPE_STARTER, 9_000, "recipe");
    let finish!: () => void;
    const held = new Promise<{id:string; note:typeof starter}>(resolve => {
      finish = () => { resolve({id:starter.id, note:starter}); };
    });
    apiMocks.create.mockImplementationOnce(() => held);
    try {
      await mount();
      await click(await fromTemplate("New recipe"));
      expect(apiMocks.create).toHaveBeenCalledTimes(1);
      const ordinary = [...host.querySelectorAll<HTMLElement>(".item")].find(row => row.querySelector(".title")?.textContent === PLAIN.title);
      await click(ordinary);
      const box = must(host.querySelector<HTMLTextAreaElement>(".editor textarea"));
      expect(box.value).toBe(PLAIN.text);
      const draft = "New words in the note I chose";
      await act(() => {
        box.value = draft;
        box.dispatchEvent(new Event("input", {bubbles:true}));
      });
      library = [starter, ...library];
      await act(async () => { finish(); await held; });
      await tick();
      expect(host.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(draft);
      expect(block()).toBeNull();
      expect(apiMocks.update).not.toHaveBeenCalled();
      expect([...host.querySelectorAll(".item .title")].map(row => row.textContent)).toContain(starter.title);
    } finally { finish(); }
  });

  it("a failed create says why and leaves no half-made note open", async () => {
    apiMocks.create.mockRejectedValueOnce(new Error("Workspace changed; return to the original workspace to save."));
    await mount();
    await click(await fromTemplate("New recipe"));
    expect(host.textContent).toContain("Workspace changed");
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(block()).toBeNull();
  });
});


it.each(["recipe", "notebook"] as const)("shows an unreadable engine catalogue without changing the %s note's run controls", async kind => {
  const engine = RUN_ACTIONS[kind];
  const row = kind === "recipe" ? RECIPE : note("n_7", NOTEBOOK_STARTER, 7_000, "notebook");
  library = [row];
  sdk.params = { noteId: row.id };
  let refuse = () => {};
  const unreadable = new Promise<never>((_, reject) => { refuse = () => reject(new Error("Synthetic catalogue transport failure")); });
  sdk.cap.mockImplementation(async (cap, op) => cap === "actions.invoke" && op === "list" ? unreadable : {});
  await mount();
  const words = `Could not check whether ${engine.appName} is available.`;
  expect(block()).toBeTruthy();
  expect(block()?.textContent).not.toContain(words);
  expect(sdk.invoke).not.toHaveBeenCalled();
  expect(button(`Find ${engine.appName}`)).toBeUndefined();

  await act(() => refuse());
  await tick();
  // Read once for the run controls, once for the tasks the note is on (ui/OnTasks.tsx) and, not for a notebook, once for its boards (ui/OnBoards.tsx).
  expect(sdk.cap.mock.calls.filter(([cap, op]) => cap === "actions.invoke" && op === "list")).toEqual(Array(kind === "notebook" ? 2 : 3).fill(["actions.invoke", "list", {}]));
  expect(sdk.invoke).toHaveBeenCalledExactlyOnceWith(engine.runs, { noteId: row.id }, { waitMs: 0 });
  expect(button("Run")?.disabled).toBe(false);
  expect(button("Schedule…")).toBeUndefined();
  expect(button(`Find ${engine.appName}`)).toBeUndefined();
  expect(block()?.textContent).not.toContain("not installed or is switched off");
  expect(block()?.textContent).not.toContain("Synthetic catalogue transport failure");
  expect(host.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(row.text);
  expect(apiMocks.create).not.toHaveBeenCalled();
  expect(apiMocks.update).not.toHaveBeenCalled();
  expect(block()?.querySelector('.run-note[role="status"]')?.textContent ?? "").toContain(words);
});
