// @vitest-environment happy-dom
// The start screen's lists: a long Continue reading folds and tells same-titled PDFs apart, and the folder's other PDFs stay in reach.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, handle: () => () => {}, ui: {}, typed: () => ({ call: () => new Promise(() => {}) }), fs: { list: async () => [] } } }));
import { Empty } from "../src/App";
import type { DocRecord } from "../src/core";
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
    expect([...host.querySelectorAll('section[aria-label="Continue reading"] .rm')].map((e) => e.textContent)).toEqual(["Page 1 of 9 · may.pdf", "Page 1 of 9 · june.pdf", "Page 1 of 9"]);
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
});
