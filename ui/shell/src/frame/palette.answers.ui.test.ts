// @vitest-environment happy-dom
// "The bar knows the pane" (Labs: labs.bar, command.html#bar), recent answers from the pane: an action run from the bar
// answers into a toast that is soon gone; the bar keeps the answer for this session and lists it over that app's pane
// with nothing typed. Return copies it; "Ask again" runs the same read-only question on the person's press; Forget drops
// it. With the lab off nothing is kept or shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar, labBarAnswers } from "../state/labs";
import { lassoSelection } from "../state/lasso";
import { usageInfo } from "../state/usage";
import { palettePins } from "./palette/pins";
import { barAnswers } from "./palette/barAnswers";
import { Palette } from "./Palette";

const NOTES = "dev.mini.notes", FILES = "dev.mini.files", BROWSER = "dev.mini.browser";
const HOST_ACTIONS = [
  { id: "browser.fixture.read.v1", title: "Read browser fixture", sideEffect: "none", handler: "worker", appId: BROWSER, appName: "Browser", input: { type: "object", properties: {} } },
  { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: {} } },
  { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: {} } },
  { id: "files.count.v1", title: "Count files", sideEffect: "none", handler: "worker", appId: FILES, appName: "Files", input: { type: "object", properties: {} } },
];
const OUTPUT: Record<string, unknown> = {
  "browser.fixture.read.v1": { message: "Browser fixture completed." },
  "notes.list.v1": { notes: [{ id: "a", title: "Ring buffers" }, { id: "b", title: "Queue notes" }] },
  "notes.archive.v1": { message: "Archived 4 notes." },
  "files.count.v1": { files: 12 },
};
const invokes: InvokeRequest[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
      invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: OUTPUT[r.action] ?? {} }; },
      usage: async () => usageInfo.peek() ?? { enabled: false, apps: [] }, usageRecord: async () => ({}),
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({
  id, enabled: true, version: "1", scope: { kind: "personal" },
  manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler, input }) => ({ id: aid, title, sideEffect, handler, input })) },
});

let root: HTMLElement;
const flush = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]');
const sections = () => [...root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
const selected = () => root.querySelector<HTMLElement>('[role="option"][aria-selected="true"] .tl .a')?.textContent;
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const group = (title: string) => [...root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === title);
const groupRows = (title: string) => [...(group(title)?.querySelectorAll(".tl .a") ?? [])].map((s) => s.textContent);
async function press(key: string, o: KeyboardEventInit = {}) {
  const t = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => { t.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); });
}
async function type(text: string) {
  const el = must(field(), "field");
  act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function arrowTo(text: string) {
  for (let i = 0; i < 40 && selected() !== text; i++) await press("ArrowDown");
  expect(selected()).toBe(text);
}
const mount = async () => { paletteOpen.value = true; act(() => render(h(Palette, {}), root)); await flush(); };
const unmount = () => { act(() => render(null, root)); paletteOpen.value = false; };
/** Run `title` from the bar with Return, as the person would. */
async function runFromBar(title: string) {
  await mount();
  await type(title);
  await arrowTo(title);
  await press("Enter");
  await flush();
  unmount();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  palettePins.value = [];
  barAnswers.value = [];
  invokes.length = 0;
  toasts.value = [];
  usageInfo.value = null;
  lassoSelection.value = null;
  apps.value = [app(NOTES, "Notes"), app(FILES, "Files"), app(BROWSER, "Browser")] as never;
  const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  const files: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  layout.value = { ...emptyLayout(), mode: 2, items: [notes, files] } as never;
  focusedId.value = "n1";
  winW.value = 1400; winH.value = 900;
  labBar.value = true; labBarAnswers.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  unmount(); root.remove();
  labBar.value = false; labBarAnswers.value = false;
  barAnswers.value = [];
  layout.value = emptyLayout();
  apps.value = [];
  localStorage.clear();
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("recent answers from the pane", () => {
  it("an answer run from the bar is listed over that app's pane, after its own commands, newest first", async () => {
    await runFromBar("List notes");
    await runFromBar("Archive old notes");
    expect(invokes.map((r) => r.action)).toEqual(["notes.list.v1", "notes.archive.v1"]);
    await mount();
    const s = sections();
    expect(s).toContain("Recent answers in Notes");
    expect(s.indexOf("Recent answers in Notes")).toBe(s.indexOf("In Notes") + 1);
    expect(groupRows("Recent answers in Notes")).toEqual(["Archived 4 notes.", "2 notes: Ring buffers, Queue notes"]);
    // Typing puts them away.
    await type("list");
    expect(sections()).not.toContain("Recent answers in Notes");
  });

  it("runs a Browser action and shows its immediate answer without keeping it in Recent Answers", async () => {
    const browser: ViewItem = { id: "b1", appId: BROWSER, viewId: "main", slot: "pane" };
    layout.value = { ...emptyLayout(), items: [browser] };
    focusedId.value = browser.id;
    await runFromBar("Read browser fixture");
    expect(invokes.map((r) => r.action)).toEqual(["browser.fixture.read.v1"]);
    expect(toasts.value.some((t) => t.text === "Browser fixture completed.")).toBe(true);
    expect(barAnswers.value).toEqual([]);
    await mount();
    expect(sections()).not.toContain("Recent answers in Browser");
    expect(button("Ask again")).toBeUndefined();
  });

  it("each pane lists its own app's answers only", async () => {
    await runFromBar("List notes");
    focusedId.value = "f1";
    await mount();
    expect(sections()).not.toContain("Recent answers in Files");
    expect(sections()).not.toContain("Recent answers in Notes");
    unmount();
    await runFromBar("Count files");
    await mount();
    expect(groupRows("Recent answers in Files")).toEqual(["files: 12"]);
  });

  it("Return copies the answer and its items; nothing runs", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await runFromBar("List notes");
    invokes.length = 0;
    await mount();
    await arrowTo("2 notes: Ring buffers, Queue notes");
    expect(root.querySelector(".pal-answer-lines")?.textContent).toBe("Ring buffersQueue notes");
    await press("Enter");
    await flush();
    expect(writeText).toHaveBeenCalledWith("2 notes: Ring buffers, Queue notes\n- Ring buffers\n- Queue notes");
    expect(invokes).toEqual([]);
    expect(toasts.value.some((t) => t.text === "Copied the answer.")).toBe(true);
  });

  it("Ask again runs the read-only question once more on the person's press; a local change cannot be asked again", async () => {
    await runFromBar("List notes");
    await runFromBar("Archive old notes");
    invokes.length = 0;
    await mount();
    await arrowTo("Archived 4 notes.");
    expect(button("Ask again")).toBeUndefined();
    await arrowTo("2 notes: Ring buffers, Queue notes");
    expect(invokes).toEqual([]);
    act(() => must(button("Ask again"), "Ask again").click());
    await flush();
    expect(invokes.map((r) => r.action)).toEqual(["notes.list.v1"]);
    expect(paletteOpen.value).toBe(false);
  });

  it("Forget drops the answer", async () => {
    await runFromBar("Archive old notes");
    await mount();
    await arrowTo("Archived 4 notes.");
    act(() => must(button("Forget"), "Forget").click());
    await flush();
    expect(sections()).not.toContain("Recent answers in Notes");
    expect(barAnswers.value).toEqual([]);
  });

  it("with Recent answers off, the bar keeps and shows nothing", async () => {
    labBarAnswers.value = false;
    await runFromBar("List notes");
    expect(invokes).toHaveLength(1);
    expect(barAnswers.value).toEqual([]);
    await mount();
    expect(sections()).not.toContain("Recent answers in Notes");
  });

  it("with the lab off, nothing is kept or shown", async () => {
    labBar.value = false;
    await runFromBar("List notes");
    expect(invokes).toHaveLength(1);
    expect(barAnswers.value).toEqual([]);
    labBar.value = true;
    await mount();
    expect(sections()).not.toContain("Recent answers in Notes");
  });

  it("switching Recent answers off forgets what was kept, so on again starts empty", async () => {
    await runFromBar("List notes");
    expect(barAnswers.value).toHaveLength(1);
    labBarAnswers.value = false;
    expect(barAnswers.value).toEqual([]);
    labBarAnswers.value = true;
    await mount();
    expect(sections()).not.toContain("Recent answers in Notes");
  });

  it("switching the bar it rides on off forgets them too", async () => {
    await runFromBar("List notes");
    expect(barAnswers.value).toHaveLength(1);
    labBar.value = false;
    expect(barAnswers.value).toEqual([]);
  });
});
