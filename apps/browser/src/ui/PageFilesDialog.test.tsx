// "Save files from this page", the panel and the line under the page: what is listed and ticked, what is asked, and what is said.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import type { BatchItem } from "../core/fileBatch";
import { readFiles, type FileFact, type PageFile, type PageFiles } from "../core/pageFiles";
import type { Saving } from "../pageFiles";

const tabs = signal<{ tabs: { id: string; url: string }[]; activeId: string }>({ tabs: [], activeId: "a" });
const pages = signal<Record<string, Record<string, unknown>>>({});
const toast = vi.hoisted(() => vi.fn());
const live = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn((_s: unknown, _f: unknown[]) => true), facts: vi.fn(), again: vi.fn(), stop: vi.fn(), close: vi.fn(), note: vi.fn(() => "") }));
const filesTab = signal<string | null>(null), saving = signal<Saving | null>(null);
vi.mock("../state", () => ({ tabs, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId)) }));
vi.mock("../pages", () => ({ pages, evalIn: vi.fn() }));
vi.mock("../live", () => ({ quietToast: toast }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "personal" } } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../pageFiles", async () => {
  const { oddOnes } = { oddOnes: (l: BatchItem[]) => l.flatMap((i) => (i.savedAs?.endsWith(".exe") ? [i.savedAs] : [])) };
  return { filesTab, saving, savingNow: () => !!saving.value && saving.value.phase !== "done", readPageFiles: live.read, saveFiles: live.save, askFacts: live.facts, policyNote: live.note, saveAgain: live.again, stopSaving: live.stop, closeSaving: live.close, oddOnes };
});

const { PageFilesDialog } = await import("./PageFilesDialog");
const { SavingFiles, LEAVE_MS } = await import("./SavingFiles");
const { capturePageActionSource } = await import("../integrations");

const URL_A = "https://uni.example/course";
const list = (o: { links?: unknown[]; pictures?: unknown[]; later?: number } = {}): PageFiles => readFiles({ url: URL_A, more: 0, later: o.later ?? 0,
  links: o.links ?? [["https://uni.example/1.pdf", "Week 1 <b>x</b>"], ["https://uni.example/2.pdf", "Week 2"], ["https://uni.example/data.xlsx", "Samples"], ["https://uni.example/setup.exe", "Viewer"]],
  pictures: o.pictures ?? [["https://uni.example/a.png", "A river", 900, 700]] }) as PageFiles;
let root: HTMLElement;
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
const press = (name: string) => act(async () => { button(name).click(); await Promise.resolve(); });
const box = (name: string) => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.closest("label")?.textContent?.startsWith(name)) as HTMLInputElement;
const flip = (name: string) => act(async () => { box(name).click(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const ready = (l: PageFiles) => live.read.mockImplementation(async (id: string) => ({ state: "ready", source: capturePageActionSource(id), list: l }));
const open = async () => { await act(async () => { filesTab.value = "a"; render(h(PageFilesDialog, {}), root); }); await settle(); };
const saved = () => ((live.save.mock.calls.at(-1)?.[1] ?? []) as PageFile[]).map((f) => f.name);

beforeEach(() => {
  vi.clearAllMocks();
  live.save.mockReturnValue(true); live.facts.mockReturnValue(() => {}); live.note.mockReturnValue("");
  tabs.value = { tabs: [{ id: "a", url: URL_A }, { id: "b", url: "https://other.example/" }], activeId: "a" };
  pages.value = { a: { wvId: "w1", loading: false, loadCompletion: 1 } };
  saving.value = null;
  ready(list());
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => { await act(async () => { filesTab.value = null; saving.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.useRealTimers(); });

it("lists files by kind with counts, ticks the files but not the pictures, and saves them in one press", async () => {
  await open();
  expect(text()).toContain("Mini found 3 files and 1 picture. What you tick is saved to Downloads.");
  expect(text()).toContain("Documents 2");
  expect(text()).toContain("Week 1 <b>x</b>");
  expect(document.querySelector(".pf-list b")).toBeNull();
  expect(text()).toContain("1 file that can run on your computer isn't listed: setup.exe.");
  expect(box("Documents").checked).toBe(true);
  expect(box("Pictures").checked).toBe(false);
  expect(document.activeElement).toBe(box("Documents"));
  await press("Save 3 files");
  expect(saved()).toEqual(["1.pdf", "2.pdf", "data.xlsx"]);
  expect(filesTab.value).toBeNull();
});

it("ticks all of one kind in one press, and shows when only some are", async () => {
  await open();
  await flip("Week 2");
  expect(text()).toContain("Documents 1 of 2");
  expect(box("Documents").indeterminate).toBe(true);
  await flip("Documents");
  expect(box("Week 2").checked).toBe(true);
  await flip("Documents"); await flip("Spreadsheets");
  expect(text()).toContain("Tick the files to save.");
  expect(button("Save files").disabled).toBe(true);
  await flip("Pictures");
  await press("Save 1 file");
  expect(saved()).toEqual(["a.png"]);
});

it("asks once before a large set", async () => {
  ready(list({ links: [["https://uni.example/film.mp4", "Film (1.4 GB)"]], pictures: [] }));
  await open();
  await press("Save 1 file");
  expect(live.save).not.toHaveBeenCalled();
  expect(text()).toContain("This is about 1.4 GB. Save anyway?");
  expect(document.activeElement).toBe(button("Go back"));
  await press("Go back");
  expect(button("Save 1 file")).toBeTruthy();
  await press("Save 1 file"); await press("Save anyway");
  expect(saved()).toEqual(["film.mp4"]);
});

it("takes in what the site answers: a size, and a file that is not there is no longer ticked", async () => {
  let tell: (f: FileFact[]) => void = () => {};
  live.facts.mockImplementation((_s: unknown, _l: unknown, f: typeof tell) => { tell = f; return () => {}; });
  await open();
  await act(async () => tell([{ id: 0, status: 200, type: "application/pdf", bytes: 2_000_000 }, { id: 1, status: 404, type: "" }]));
  expect(text()).toContain("The site says this file isn't there");
  expect(text()).toMatch(/1\.pdf · PDF · (2\.0|1\.9) MB/);
  expect(box("Week 2").checked).toBe(false);
  expect(box("Documents").checked).toBe(true);
  await press("Save 2 files");
  expect(saved()).toEqual(["1.pdf", "data.xlsx"]);
});

it("opens a long kind on its first rows, and stops ticking at a hundred", async () => {
  ready(list({ links: Array.from({ length: 130 }, (_, i) => [`https://uni.example/${i}.pdf`, `Sheet ${i}.`]) }));
  await open();
  expect(document.querySelectorAll(".pf-files li")).toHaveLength(9);
  expect(text()).toContain("Mini saves up to 100 at a time.");
  await press("Show 122 more");
  expect(box("Sheet 99.").checked).toBe(true);
  expect(box("Sheet 100.").disabled).toBe(true);
  await flip("Sheet 0."); await flip("Sheet 100.");
  await press("Save 100 files");
  expect(saved()).toHaveLength(100);
  expect(saved()).toContain("100.pdf");
});

it("offers nothing from a page that changed, and reads it again when asked", async () => {
  await open();
  await act(async () => { pages.value = { a: { wvId: "w1", loading: false, loadCompletion: 2 } }; });
  expect(text()).toContain("This page has changed");
  expect(button("Save 3 files")).toBeUndefined();
  await press("Read again"); await settle();
  expect(button("Save 3 files")).toBeTruthy();
  await act(async () => { tabs.value = { ...tabs.value, activeId: "b" }; });
  expect(filesTab.value).toBeNull();
  expect(toast).toHaveBeenCalledWith("The list of files was closed because another tab is in front.");
});

it("says so when there is nothing to save, with what was left out", async () => {
  ready(list({ links: [["https://uni.example/setup.exe", "Viewer"]], pictures: [], later: 3 }));
  await open();
  expect(text()).toContain("No files on this page");
  expect(text()).toContain("setup.exe");
  expect(text()).toContain("3 pictures haven't loaded yet.");
});

it("waits while an earlier set is still being saved, and marks what an earlier press saved", async () => {
  const items = list().files.map((file, i): BatchItem => ({ file, state: i === 0 ? "saved" : "saving" }));
  saving.value = { id: 1, tabId: "a", private: false, phase: "saving", items };
  await open();
  expect(text()).toContain("Mini is still saving the files you chose before.");
  expect(text()).toContain("Saved just now");
  expect(box("Week 1").checked).toBe(false);
  expect(button("Save 2 files").disabled).toBe(true);
});

const item = (state: BatchItem["state"], n: number, more: Partial<BatchItem> = {}): BatchItem => ({ file: { ...(list().files[0] as PageFile), id: n, words: `File ${n}` }, state, ...more });
const line = async (phase: Saving["phase"], items: BatchItem[], onDownloads = () => {}) => { await act(async () => { saving.value = { id: 1, tabId: "a", private: false, phase, items }; render(h(SavingFiles, { onDownloads }), root); }); };

it("shows one line with Stop while files come, and at the end what failed and a way to try again", async () => {
  await line("saving", [item("saved", 1), item("saving", 2), item("waiting", 3), item("waiting", 4)]);
  expect(document.querySelector(".pf-line")?.textContent).toBe("Saving 4 files, 1 done");
  expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("25");
  // Screen readers hear the beginning and the end, not every file.
  expect(document.querySelector('[role="status"]')?.textContent).toBe("Saving 4 files");
  button("Stop").focus();
  await press("Stop");
  expect(live.stop).toHaveBeenCalled();
  const shown = vi.fn();
  await line("done", [item("saved", 1), item("failed", 2, { why: "page" }), item("failed", 3, { why: "answer" }), item("saved", 4)], shown);
  expect(document.querySelector('[role="status"]')?.textContent).toBe("2 of 4 files saved to Downloads. 2 didn't download");
  expect(document.activeElement).toBe(button("Which ones"));
  await press("Which ones");
  expect(text()).toContain("File 2 The site showed a page instead of the file.");
  await press("Try the 2 that failed again");
  expect(live.again).toHaveBeenCalledWith("failed");
  await press("Show downloads");
  expect(shown).toHaveBeenCalled();
});

it("offers the rest after a stop, warns about a program, and leaves by itself only when all is well", async () => {
  vi.useFakeTimers();
  await line("done", [item("saved", 1), item("stopped", 2), item("stopped", 3)]);
  await press("Save the other 2");
  expect(live.again).toHaveBeenCalledWith("stopped");
  await line("done", [item("saved", 1, { savedAs: "setup.exe" })]);
  expect(text()).toContain("setup.exe is a program, not what the page named.");
  await act(async () => { vi.advanceTimersByTime(LEAVE_MS * 2); });
  expect(live.close).not.toHaveBeenCalled();
  await act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });
  await line("done", [item("saved", 1, { savedAs: "a.pdf" })]);
  await act(async () => { vi.advanceTimersByTime(LEAVE_MS + 10); });
  expect(live.close).toHaveBeenCalled();
});
