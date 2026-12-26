// @vitest-environment happy-dom
// The start screen's lists: a long Continue reading folds and tells same-titled PDFs apart, and the folder's other PDFs stay in reach.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, handle: () => () => {}, ui: {}, typed: () => ({ call: () => new Promise(() => {}) }), fs: { list: async () => [] } } }));
import { Empty } from "../src/App";
import type { DocRecord } from "../src/core";
import type { FolderLeft, ListFolder } from "../src/home/FolderList";
import { readWhen } from "../src/readWhen";
import { folderPdfs } from "../src/sample/start";

const host = document.createElement("div");
beforeEach(() => { document.body.append(host); });
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); });

describe("the start screen", () => {
  const doc = (n: number): DocRecord => ({ path: `d${n}.pdf`, title: `Paper ${n}`, page: 1, pages: 9, progress: 0.1, updatedAt: n });
  const docs = (n: number) => Array.from({ length: n }, (_, i) => doc(i + 1));
  const draw = (n: number, inFolder: string[] = [], onOpen = vi.fn()) => act(async () => { render(<Empty key={n} recent={docs(n)} inFolder={inFolder} notice="" onPick={() => {}} onOpen={onOpen} onRemoveRecent={() => {}} />, host); });
  const rows = () => [...host.querySelectorAll('section[aria-label="Continue reading"] .rt')].map((e) => e.textContent);
  const more = () => [...host.querySelectorAll("button")].find((b) => /^Show \d+ more$/.test(b.textContent ?? ""));

  it("folds a long Continue reading, and the rest comes with the keyboard at its first row", async () => {
    await draw(9);
    expect(rows()).toHaveLength(5);
    const button = more();
    expect(button?.textContent).toBe("Show 4 more");
    await act(async () => { button?.click(); });
    expect(rows()).toHaveLength(9);
    expect(more()).toBeUndefined();
    expect(document.activeElement?.textContent).toContain("Paper 6");
  });
  it("tells PDFs that share a title apart by their file's name, and says it for no other", async () => {
    await act(async () => { render(<Empty recent={[{ ...doc(1), title: "Statement", path: "Bank/may.pdf" }, { ...doc(2), title: "Statement", path: "Bank/june.pdf" }, doc(3)]} notice="" onPick={() => {}} onOpen={() => {}} />, host); });
    expect([...host.querySelectorAll('section[aria-label="Continue reading"] .rm')].map((e) => e.textContent)).toEqual(["Page 1 of 9 · may.pdf · 1 Jan 1970", "Page 1 of 9 · june.pdf · 1 Jan 1970", "Page 1 of 9 · 1 Jan 1970"]);
  });
  it("says when each was read last, and which are read to the end", async () => {
    const now = Date.now(), day = 86_400_000;
    await act(async () => { render(<Empty recent={[{ ...doc(1), updatedAt: now }, { ...doc(2), page: 9, updatedAt: now - day }, { ...doc(3), pages: 1, updatedAt: now }]} notice="" onPick={() => {}} onOpen={() => {}} />, host); });
    expect([...host.querySelectorAll('section[aria-label="Continue reading"] .rm')].map((e) => e.textContent)).toEqual(["Page 1 of 9 · Today", "Read · 9 pages · Yesterday", "1 page · Today"]);
  });
  it("walks the rows with the arrows", async () => {
    await draw(3);
    const names = () => document.activeElement?.querySelector(".rt")?.textContent;
    host.querySelector<HTMLElement>(".ropen")?.focus();
    const press = (key: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    await press("ArrowDown");
    expect(names()).toBe("Paper 2");
    await press("End");
    expect(names()).toBe("Paper 3");
  });
  it("does not fold one row away", async () => {
    await draw(6);
    expect(rows()).toHaveLength(6);
    expect(more()).toBeUndefined();
  });
  it("keeps the folder's other PDFs in reach once there is something to go on reading", async () => {
    const onOpen = vi.fn();
    await draw(1, ["Bills/gas.pdf"], onOpen);
    const section = host.querySelector('[aria-label="In your workspace folder"]');
    expect(section?.querySelector("h2")?.textContent).toBe("Also in your folder");
    await act(async () => { section?.querySelector<HTMLElement>("button")?.click(); });
    expect(onOpen).toHaveBeenCalledWith("Bills/gas.pdf");
    await draw(2);
    expect(host.querySelector('[aria-label="In your workspace folder"]')).toBeNull();
  });
  it("looks past the PDFs it lists already, into the folders below", async () => {
    const file = (name: string, mtime: number) => ({ name, kind: "file" as const, size: 1, mtime });
    const disk: Record<string, ReturnType<typeof file>[]> = { "": [file("a.pdf", 1), file("b.pdf", 2), file("c.pdf", 3), { ...file("Bills", 1), kind: "dir" as never }], Bills: [file("gas.pdf", 4)] };
    expect(await folderPdfs(async (p) => disk[p] ?? [], () => true, new Set(["a.pdf", "c.pdf"]))).toEqual(["b.pdf", "Bills/gas.pdf"]);
  });

  describe("every PDF of the folder", () => {
    const found = (path: string, mtime: number) => ({ path, size: 1, mtime });
    const first = ["a.pdf", "b.pdf", "c.pdf"];
    const settled = () => act(async () => { await new Promise((r) => setTimeout(r)); });
    const show = async (list: ListFolder, left: FolderLeft, onOpen = vi.fn(), key = 1) => { await act(async () => { render(<Empty key={key} recent={docs(1)} inFolder={first} folder={{ list, left, workspace: "w" }} notice="" onPick={() => {}} onOpen={onOpen} />, host); }); await settled(); };
    const section = () => host.querySelector('[aria-label="In your workspace folder"]');
    const names = () => [...section()?.querySelectorAll(".ropen") ?? []].map((b) => b.getAttribute("title"));
    const button = (words: RegExp) => [...section()?.querySelectorAll("button") ?? []].find((b) => words.test(b.textContent ?? ""));
    const many = Array.from({ length: 120 }, (_, i) => found(`Old/${i}.pdf`, (1000 - i) * 60_000));

    it("comes on a press: the few stay on top, then the rest newest first, without what is on Continue reading", async () => {
      const list = vi.fn(async () => ({ pdfs: [found("Bills/old.pdf", 60_000), found("Bills/new.pdf", 900_000), ...first.map((p) => found(p, 1)), found("d1.pdf", 1)], cut: false }));
      await show(list, {});
      expect(list).not.toHaveBeenCalled();
      await act(async () => { button(/every PDF/)?.click(); });
      await settled();
      expect(names()).toEqual([...first, "Bills/new.pdf", "Bills/old.pdf"]);
      expect(document.activeElement?.getAttribute("title")).toBe("Bills/new.pdf");
      expect(section()?.textContent).toContain("5 PDFs, the newest first.");
    });
    it("draws a long folder in parts, and is where it was left when the PDF opened from it is closed", async () => {
      const list = async () => ({ pdfs: many, cut: false }), left: FolderLeft = {}, onOpen = vi.fn();
      await show(list, left, onOpen);
      await act(async () => { button(/every PDF/)?.click(); });
      await settled();
      expect(names()).toHaveLength(50);
      await act(async () => { button(/^Show 50 more$/)?.click(); });
      expect(names()).toHaveLength(100);
      expect(document.activeElement?.getAttribute("title")).toBe(names()[50]);
      await act(async () => { section()?.querySelectorAll<HTMLElement>(".ropen")[70]?.click(); });
      expect(onOpen).toHaveBeenCalledWith(many[67]?.path);
      await show(list, left, onOpen, 2);
      expect(names()).toHaveLength(100);
      expect(document.activeElement?.getAttribute("title")).toBe(names()[70]);
    });
    it("says so when the folder can't be read, and looks again", async () => {
      const list = vi.fn().mockRejectedValueOnce(new Error("no")).mockResolvedValue({ pdfs: [], cut: false });
      await show(list, {});
      await act(async () => { button(/every PDF/)?.click(); });
      await settled();
      expect(section()?.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t look in your folder.");
      await act(async () => { button(/Try again/)?.click(); });
      await settled();
      expect(section()?.textContent).toContain("There are no other PDFs in your folder.");
    });
    it("is not offered where three are all there is room for, or the folder was taken back", async () => {
      await act(async () => { render(<Empty recent={docs(1)} inFolder={first} folder={{ left: {}, workspace: "w" }} notice="" onPick={() => {}} onOpen={() => {}} />, host); });
      expect(button(/every PDF/)).toBeUndefined();
      await act(async () => { render(<Empty key="2" recent={docs(1)} inFolder={["a.pdf"]} folder={{ list: async () => ({ pdfs: [], cut: false }), left: {}, workspace: "w" }} notice="" onPick={() => {}} onOpen={() => {}} />, host); });
      expect(button(/every PDF/)).toBeUndefined();
    });
  });
});

it("a day is named by how far back it is", () => {
  const now = new Date(2026, 11, 26, 15).getTime(), back = (days: number) => readWhen(now - days * 86_400_000, now);
  expect([back(0), back(1), back(4), back(30), back(400)]).toEqual(["Today", "Yesterday", "Tuesday", "26 Nov", "21 Nov 2025"]);
  expect(readWhen(0, now)).toBe("");
});
