// @vitest-environment happy-dom
// "The bar knows the pane" (Labs: labs.bar, command.html#bar), one undo: an action run from the bar that answers with
// an `undo` hint leaves "Undo …" in the bar with nothing typed, for ten minutes, and on the toast. Only the person's
// press runs it (Return, a click, ⌘Z or the toast's Undo); an undo that deletes waits for the confirm step's own press.
// With the lab off nothing is kept or shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar, labBarAnswers } from "../state/labs";
import { lassoSelection } from "../state/lasso";
import { usageInfo } from "../state/usage";
import { palettePins } from "./palette/pins";
import { UNDO_TTL_MS, barUndo, barUndoAsk } from "./palette/barUndo";
import { launcherChanges } from "../state/launcherUndo";
import { Palette } from "./Palette";
import { barAnswers } from "./palette/barAnswers";

const NOTES = "dev.mini.notes", FILES = "dev.mini.files";
const obj = { type: "object", properties: {} };
const HOST_ACTIONS = [
  { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  { id: "notes.unarchive.v1", title: "Bring back archived notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: { batch: { type: "string" } } } },
  { id: "notes.tidy.v1", title: "Make a tidy copy", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  { id: "notes.delete.v1", title: "Delete a note", sideEffect: "destructive", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: { id: { type: "string" } } } },
  { id: "notes.share.v1", title: "Share notes", sideEffect: "external", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  { id: "notes.leaky.v1", title: "Leaky change", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  { id: "notes.other.v1", title: "Borrowed undo", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  { id: "files.trash.v1", title: "Trash files", sideEffect: "local", handler: "worker", appId: FILES, appName: "Files", input: obj },
  { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
];
const OUTPUT: Record<string, unknown> = {
  "notes.archive.v1": { message: "Archived 4 notes.", undo: { action: "notes.unarchive.v1", input: { batch: "b1" }, title: "Bring back the 4 notes" } },
  "notes.unarchive.v1": { message: "Brought back 4 notes." },
  "notes.delete.v1": { message: "Deleted the copy." },
  "notes.tidy.v1": { message: "Made a tidy copy.", undo: { action: "notes.delete.v1", input: { id: "n_copy" }, title: "Move the copy to Trash" } },
  "notes.leaky.v1": { undo: { action: "notes.share.v1" } },
  "notes.other.v1": { undo: { action: "files.trash.v1" } },
  "notes.list.v1": { notes: [] },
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
const undoKey = () => press("z", { code: "KeyZ", ctrlKey: true, metaKey: true });
async function type(text: string) {
  const el = must(field(), "field");
  act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function arrowTo(text: string) {
  for (let i = 0; i < 40 && selected() !== text; i++) await press("ArrowDown");
  expect(selected()).toBe(text);
}
const mount = async (standalone = false) => { paletteOpen.value = true; act(() => render(h(Palette, { standalone }), root)); await flush(); };
const unmount = () => { act(() => render(null, root)); paletteOpen.value = false; };
async function runFromBar(title: string) {
  await mount();
  await type(title);
  await arrowTo(title);
  await press("Enter");
  await flush();
  unmount();
}
const ran = () => invokes.map((r) => r.action);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  palettePins.value = [];
  barUndo.value = null; barUndoAsk.value = null;
  invokes.length = 0;
  toasts.value = [];
  usageInfo.value = null;
  lassoSelection.value = null;
  apps.value = [app(NOTES, "Notes"), app(FILES, "Files")] as never;
  const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  const files: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  layout.value = { ...emptyLayout(), mode: 2, items: [notes, files] } as never;
  focusedId.value = "n1";
  winW.value = 1400; winH.value = 900;
  labBar.value = true; labBarAnswers.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  unmount(); root.remove();
  labBar.value = false;
  barUndo.value = null; barUndoAsk.value = null; launcherChanges.value = [];
  layout.value = emptyLayout();
  apps.value = [];
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("one undo in the bar", () => {
  it("a change run from the bar leaves its undo under the pane's commands, and typing puts it away", async () => {
    await runFromBar("Archive old notes");
    expect(ran()).toEqual(["notes.archive.v1"]);
    await mount();
    const s = sections();
    expect(s).toContain("Undo");
    expect(s.indexOf("Undo")).toBe(s.indexOf("In Notes") + 1);
    expect(groupRows("Undo")).toEqual(["Undo Archive old notes"]);
    expect(root.textContent).toContain("undo");
    await type("list");
    expect(sections()).not.toContain("Undo");
    // Nothing ran by being shown.
    expect(ran()).toEqual(["notes.archive.v1"]);
  });

  it("Return on the row runs the undo once, as the person, and it is used up", async () => {
    await runFromBar("Archive old notes");
    await mount();
    await arrowTo("Undo Archive old notes");
    expect(root.querySelector(".pal-detail")?.textContent).toContain("Bring back the 4 notes");
    await press("Enter");
    await flush();
    expect(invokes.slice(1)).toEqual([{ action: "notes.unarchive.v1", input: { batch: "b1" } }]);
    expect(paletteOpen.value).toBe(false);
    expect(barUndo.value).toBeNull();
    await mount();
    expect(sections()).not.toContain("Undo");
  });

  it("keeps an undo answer when run in the bar, not from a toast", async () => {
    labBarAnswers.value = true;
    await runFromBar("Archive old notes");
    const t = must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast");
    await act(async () => { t.onAction?.(); });
    await flush();
    expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
    expect(barAnswers.value.map((a) => a.text)).toEqual(["Archived 4 notes."]);

    await runFromBar("Archive old notes");
    await mount();
    await arrowTo("Undo Archive old notes");
    await press("Enter");
    await flush();
    expect(barAnswers.value[0]?.text).toBe("Brought back 4 notes.");
  });

  it("⌘Z with nothing typed runs it; with text typed it leaves the field alone", async () => {
    await runFromBar("Archive old notes");
    await mount();
    await type("arch");
    await undoKey();
    await flush();
    expect(ran()).toEqual(["notes.archive.v1"]);
    await type("");
    await undoKey();
    await flush();
    expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
  });

  it("an undo that deletes waits for the confirm step's own press", async () => {
    labBarAnswers.value = true;
    await runFromBar("Make a tidy copy");
    await mount();
    await undoKey();
    await flush();
    expect(ran()).toEqual(["notes.tidy.v1"]);
    expect(selected()).toBe("Undo Make a tidy copy");
    expect(root.querySelector(".pal-confirm")?.textContent).toContain("Delete a note deletes or overwrites something in Notes");
    act(() => must(button("Run Delete a note"), "Run").click());
    await flush();
    expect(invokes.slice(1)).toEqual([{ action: "notes.delete.v1", input: { id: "n_copy" } }]);
    expect(barAnswers.value[0]?.text).toBe("Deleted the copy.");
    expect(barUndo.value).toBeNull();
  });

  it("the toast offers Undo: a local undo runs on that press; one that deletes opens the bar on its confirm step", async () => {
    await runFromBar("Archive old notes");
    const t = must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast");
    expect(t.action).toBe("Undo");
    await act(async () => { t.onAction?.(); });
    await flush();
    expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
    expect(barUndo.value).toBeNull();

    await runFromBar("Make a tidy copy");
    const t2 = must(toasts.value.find((x) => x.text === "Made a tidy copy."), "toast");
    await act(async () => { t2.onAction?.(); });
    await flush();
    expect(paletteOpen.value).toBe(true);
    await mount();
    expect(sections()[0]).toBe("Undo");
    expect(selected()).toBe("Undo Make a tidy copy");
    expect(button("Run Delete a note")).toBeDefined();
    expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1", "notes.tidy.v1"]);
  });

  it("is never offered for an undo that sends data out or belongs to another app", async () => {
    await runFromBar("Leaky change");
    await mount();
    expect(sections()).not.toContain("Undo");
    unmount();
    await runFromBar("Borrowed undo");
    await mount();
    expect(sections()).not.toContain("Undo");
    await undoKey();
    await flush();
    expect(ran()).toEqual(["notes.leaky.v1", "notes.other.v1"]);
  });

  it("goes after ten minutes, and stays in its workspace", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await runFromBar("Archive old notes");
    const before = contexts.value;
    contexts.value = { local: [{ id: "local:other", name: "Other" }], accounts: [], active: { workspace: "local:other" } } as never;
    await mount();
    expect(sections()).not.toContain("Undo");
    unmount();
    contexts.value = before;
    await mount();
    expect(sections()).toContain("Undo");
    unmount();
    vi.setSystemTime(Date.now() + UNDO_TTL_MS + 1);
    await mount();
    expect(sections()).not.toContain("Undo");
  });

  it("a confirm step left open while another workspace came to the front runs nothing on its press", async () => {
    await runFromBar("Make a tidy copy");
    await mount();
    await undoKey();
    await flush();
    const run = must(button("Run Delete a note"), "Run"), before = contexts.value;
    contexts.value = { local: [{ id: "local:other", name: "Other" }], accounts: [], active: { workspace: "local:other" } } as never;
    act(() => run.click());
    await flush();
    contexts.value = before;
    expect(ran()).toEqual(["notes.tidy.v1"]);
    expect(toasts.value.some((x) => x.text === "That can no longer be undone from here.")).toBe(true);
  });

  it("two quick presses of the toast's Undo run it once", async () => {
    await runFromBar("Archive old notes");
    const t = must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast");
    await act(async () => { t.onAction?.(); t.onAction?.(); });
    await flush();
    expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
    expect(barUndo.value).toBeNull();
  });

  it("Forget keeps the change and drops the undo", async () => {
    await runFromBar("Archive old notes");
    await mount();
    await arrowTo("Undo Archive old notes");
    act(() => must(button("Forget"), "Forget").click());
    await flush();
    expect(barUndo.value).toBeNull();
    expect(sections()).not.toContain("Undo");
    expect(ran()).toEqual(["notes.archive.v1"]);
  });

  it("with the lab off the bar lists nothing, and the toast still takes it back; switching it off forgets the undo", async () => {
    labBar.value = false;
    await runFromBar("Archive old notes");
    expect(barUndo.value).toBeNull();
    await mount();
    expect(sections()).not.toContain("Undo");
    unmount();
    await act(async () => { must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast").onAction?.(); });
    await flush();
    expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
    // One that deletes opens the launcher to ask, as with the lab on.
    await runFromBar("Make a tidy copy");
    await act(async () => { must(toasts.value.find((x) => x.text === "Made a tidy copy."), "toast").onAction?.(); });
    await flush();
    await mount();
    expect(sections()[0]).toBe("Undo");
    act(() => must(button("Run Delete a note"), "Run").click());
    await flush();
    expect(ran().slice(2)).toEqual(["notes.tidy.v1", "notes.delete.v1"]);
    unmount();
    labBar.value = true;
    await runFromBar("Archive old notes");
    expect(barUndo.value).not.toBeNull();
    labBar.value = false;
    expect(barUndo.value).toBeNull();
  });
});

describe("undo by typing", () => {
  beforeEach(() => { labBar.value = false; });

  it("lists what was changed from the launcher, newest first, and Return takes that one back", async () => {
    await runFromBar("Make a tidy copy");
    await runFromBar("Archive old notes");
    await mount();
    await type("undo");
    expect(sections()[0]).toBe("Take back");
    expect(groupRows("Take back")).toEqual(["Archived 4 notes", "Made a tidy copy"]);
    expect(selected()).toBe("Archived 4 notes");
    await press("Enter");
    await flush();
    expect(ran().slice(2)).toEqual(["notes.unarchive.v1"]);
    expect(toasts.value.at(-1)?.text).toBe("Brought back 4 notes.");
    // Taken back: it is gone, and taking back is not one more change.
    await mount();
    await type("what did I just do?");
    expect(groupRows("Take back")).toEqual(["Made a tidy copy"]);
  });

  it("still knows it when its notice and the bar's ten minutes are over, and asks before one that deletes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await runFromBar("Make a tidy copy");
    vi.setSystemTime(Date.now() + 2 * UNDO_TTL_MS);
    await mount();
    await type("take it back");
    expect(root.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain("20 min ago");
    await press("Enter");
    await flush();
    expect(ran()).toEqual(["notes.tidy.v1"]);
    act(() => must(button("Run Delete a note"), "Run").click());
    await flush();
    expect(ran()).toEqual(["notes.tidy.v1", "notes.delete.v1"]);
  });

  it("lists none that nothing takes back, that would send data out, or while there was no change", async () => {
    await runFromBar("Leaky change");
    await runFromBar("Borrowed undo");
    await runFromBar("List notes");
    await mount();
    await type("undo");
    expect(sections()).not.toContain("Take back");
  });

  it("says which change was taken back when the app does not", async () => {
    const said = OUTPUT["notes.unarchive.v1"];
    OUTPUT["notes.unarchive.v1"] = {};
    await runFromBar("Archive old notes");
    await mount();
    await type("undo archived");
    await press("Enter");
    await flush();
    OUTPUT["notes.unarchive.v1"] = said;
    expect(toasts.value.at(-1)?.text).toBe("Taken back: Archived 4 notes.");
  });

  it("shows nothing before anything is typed, and in the floating launcher what was changed from there", async () => {
    await runFromBar("Archive old notes");
    await mount();
    expect(root.textContent).not.toContain("Archived 4 notes");
    unmount();
    await mount(true);
    expect(sections()).not.toContain("Take back");
    await type("undo");
    expect(groupRows("Take back")).toEqual(["Archived 4 notes"]);
  });
});
