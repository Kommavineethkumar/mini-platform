// @vitest-environment happy-dom
// The calm Editor: the path bar keeps the everyday controls and folds the rest into More (the last control), the
// welcome offers one primary step, and only one notice shows above the file at a time, the rest behind "N more notices".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { placesKey } from "../src/place";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const cap = vi.hoisted(() => vi.fn(async () => { throw new Error("the disk is full"); }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string, ws?: string) => data.get(`${ws}|${k}`)),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, structuredClone(v)); }),
    delete: vi.fn(async (k: string, ws?: string) => { data.delete(`${ws}|${k}`); }),
  };
});
const openView = vi.hoisted(() => vi.fn());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, cap, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {}, openView },
  sidebar: { set: async () => 0, on: () => () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
/** The More menu's rows by their words (the menu opens over the page, outside the app's root). */
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const rowNamed = (name: string) => rows().find((b) => b.querySelector(".t")?.textContent === name);
const pressRow = async (name: string) => { const row = rowNamed(name); expect(row).toBeTruthy(); await act(async () => { row?.click(); }); await flush(); };
const openMore = () => click('.phead button[aria-label="More"]');
async function openUtil() {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), { timeout: 5000 });
}

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); kvHost.data.clear();
  const disk: Record<string, string> = { "util.ts": "export const one = 1;\n" };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: disk[p.split("/").pop() ?? ""]?.length ?? 0, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("keeps the path bar to the everyday controls, with Find in files and Pin behind More", async () => {
  await openUtil();
  const bar = root.querySelector(".phead");
  expect(bar?.querySelectorAll("button:not([role=tab])").length).toBeLessThanOrEqual(6);
  expect(bar?.querySelector('[aria-label="Find in files"]')).toBeNull();
  expect(bar?.querySelector('[aria-label="Pin this file"]')).toBeNull();
  const more = root.querySelectorAll(".phead > button");
  expect(more[more.length - 1]?.getAttribute("aria-label")).toBe("More"); // More is the last control
  await openMore();
  expect(rows().map((b) => b.querySelector(".t")?.textContent)).toEqual(["Find in this file", "Find in files", "Go to line", "Rename file", "Copy path or name…", "Show in Files", "Open a terminal here", "Send to…", "Pin this file", "More…"]);
});

it("opens Find in files, Go to line and New file from the More menu", async () => {
  await openUtil();
  await openMore();
  await pressRow("Find in files");
  await vi.waitFor(() => expect(root.querySelector('input[aria-label="Find in files"]')).toBeTruthy());
  expect(rows()).toHaveLength(0); // the menu closes on a press

  await openMore();
  await pressRow("Go to line");
  await vi.waitFor(() => expect(root.querySelector(".cm-gotoLine, .cm-panel")).toBeTruthy());

  await openMore();
  await pressRow("More…");
  await pressRow("New file");
  expect([...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent?.includes("New file"))).toBe(true);
});

it("opens the file's own find bar from the More menu", async () => {
  await openUtil();
  await openMore();
  await pressRow("Find in this file");
  await vi.waitFor(() => expect(root.querySelector(".cm-panel.cm-search [name=search]")).toBeTruthy());
  expect(rows()).toHaveLength(0);
});

it("copies the file's path from the More menu", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await openUtil();
  await openMore();
  await pressRow("Copy path or name…");
  await pressRow("Copy path");
  expect(writeText).toHaveBeenCalledWith("util.ts");
  expect(rows()).toHaveLength(0);
  await openMore();
  await pressRow("Copy path or name…");
  expect(rows().length).toBeLessThanOrEqual(12); // opened in place, on the person's press
  await pressRow("Copy file name");
  expect(writeText).toHaveBeenLastCalledWith("util.ts");
  expect(rows()).toHaveLength(0);
});

it("pins and unpins from the More menu, the row checked while the file is pinned", async () => {
  await openUtil();
  await openMore();
  expect(rowNamed("Pin this file")?.getAttribute("aria-current")).toBeNull();
  await pressRow("Pin this file");
  expect((kvHost.data.get(`ws-a|${placesKey("ws-a")}`) as { pins: { path: string }[] }).pins.map((p) => p.path)).toEqual(["util.ts"]);
  await openMore();
  expect(rowNamed("Unpin this file")?.getAttribute("aria-current")).toBe("true");
  await pressRow("Unpin this file");
  expect((kvHost.data.get(`ws-a|${placesKey("ws-a")}`) as { pins: unknown[] }).pins).toEqual([]);
});

it("welcomes with one primary step, Open a file", () => {
  const welcome = root.querySelector(".welcome");
  expect(welcome).toBeTruthy();
  // Under it, while nothing was opened here yet, stand the folder's own files (WelcomeFiles.tsx).
  const buttons = welcome?.querySelectorAll("button:not(.welcome-rf)") ?? [];
  expect([...buttons].filter((b) => b.classList.contains("primary"))).toHaveLength(1);
  expect([...buttons].map((b) => b.textContent).slice(1)).toEqual(["Paste an error"]);
  expect(buttons[0]?.classList.contains("primary")).toBe(true);
  expect(buttons[0]?.textContent).toContain("Open a file");
});

it("shows one notice above the file at a time, and N more notices shows the rest", async () => {
  // A draft from a web page (the Source notice), then a save that fails (the error, more urgent).
  await act(async () => { listeners.get("command")?.({ name: "view.params", args: { draft: { text: "hello", title: "Clip", sourceUrl: "https://example.org/page" } } }); });
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await flush();
  expect(root.textContent).toContain("Source: https://example.org/page");
  expect(root.querySelector(".ed-more-notices")).toBeNull(); // one notice: nothing waits

  const save = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Save");
  expect(save).toBeTruthy();
  await act(async () => { save?.click(); }); await flush();
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  expect(input).toBeTruthy();
  await act(async () => { if (input) { input.value = "clip.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
  const saveDraft = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Save draft");
  await act(async () => { saveDraft?.click(); }); await flush();
  expect(cap).toHaveBeenCalled();

  expect(root.textContent).toContain("Could not save the draft");
  expect(root.textContent).not.toContain("Source: https://example.org/page");
  const more = root.querySelector<HTMLButtonElement>(".ed-more-notices");
  expect(more?.textContent).toBe("1 more notice");
  await act(async () => { more?.click(); }); await flush();
  expect(root.textContent).toContain("Could not save the draft");
  expect(root.textContent).toContain("Source: https://example.org/page");
  expect(root.querySelector(".ed-more-notices")).toBeNull();
});

it("names the way to compare a file Changes, and shows it from there", async () => {
  await openUtil();
  const tab = [...root.querySelectorAll<HTMLElement>('.phead [role="tab"]')].find((b) => b.textContent === "Changes");
  expect(tab).toBeTruthy();
  await act(async () => { tab?.click(); }); await flush();
  expect(root.textContent).toContain("No unsaved changes");
});

it("without a folder, says what to do and opens Settings on this workspace's folder", async () => {
  mocks.list.mockRejectedValue(Object.assign(new Error("No folder is available for this app."), { code: "forbidden", detail: { reason: "no_workspace_folder" } }));
  await act(async () => { render(null, root); }); await act(async () => { render(<App />, root); }); await flush();
  expect(root.textContent).toContain("No workspace folder yet");
  const go = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Open Workspace settings");
  await act(async () => { go?.click(); });
  expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "settings", params: expect.objectContaining({ section: "workspaces", edit: "ws-a", focus: "folder" }) }));
});
