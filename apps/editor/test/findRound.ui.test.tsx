// @vitest-environment happy-dom
// Find in files with a long list: whole words, one folder, a file's lines put away, page keys and file to file. And the unchanged lines in Changes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { collapse, diffLines } from "../src/diff";
import { DiffView, OPEN_LINES } from "../src/DiffView";
import { FindInFiles } from "../src/FindInFiles";
import type { FindMemory } from "../src/findMemory";
import { QuickOpen } from "../src/QuickOpen";
import { compile, type PatternAsk, patternIn } from "../src/pattern/model";
import { PatternStop, TOO_SLOW } from "../src/pattern/run";
import { planFiles } from "../src/replace/model";
import { fileStep, findInText, flatten, groupResults, type SearchDeps, type SearchOptions, searchWorkspace } from "../src/search";

const root = document.createElement("div");
beforeEach(() => { document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const files: Record<string, string> = {
  "docs/a.md": "cat\ncategory\nthe cat sat\n", "docs/b.md": "cat\n", "src/c.ts": "const cat = 1;\nbobcat();\n", "docsold/d.md": "cat\n",
};
const deps = (): SearchDeps => ({ remote: async () => null, walk: async (within) => ({ files: Object.keys(files).filter((p) => !within || p.startsWith(`${within}/`)).map((path) => ({ path, size: 10 })), truncated: false }), read: async (p) => files[p] ?? "", buffers: new Map(),
  // The thread itself is in pattern.test.ts.
  lookFor: async (ask: PatternAsk) => { if (ask.source.includes("(a+)+")) throw new PatternStop(TOO_SLOW); return { found: new Map(ask.files.map((f) => [f.path, patternIn(f.path, f.text, compile(ask.source, ask.caseSensitive), ask, ask.perFile)])), cut: false }; } });
const run = vi.fn((q: string, o: SearchOptions, off: () => boolean) => searchWorkspace(q, o, deps(), off));
const show = async (props: Partial<Parameters<typeof FindInFiles>[0]> = {}) => {
  const all = { initial: "cat", run, onPick: vi.fn(), onClose: vi.fn(), ...props };
  await act(async () => { render(<FindInFiles {...all} />, root); });
  await listed();
  return all;
};
const status = () => root.querySelector(".fif-status[role=status]")?.textContent;
const listed = () => vi.waitFor(() => expect(status()).toMatch(/line|No results/));
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')].map((r) => r.getAttribute("aria-label") ?? r.textContent);
const on = () => root.querySelector('[aria-selected="true"]')?.getAttribute("aria-label");
const key = (k: string, more: KeyboardEventInit = {}) => act(async () => { root.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
const press = (label: string) => act(async () => { const b = [...root.querySelectorAll<HTMLElement>("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent === label); expect(b, label).toBeTruthy(); b?.click(); });

it("finds whole words: not inside another, with any sign at an end, and in names", () => {
  const hits = (text: string, q: string) => findInText(text, q, { wholeWord: true }).hits.map((h) => h.line);
  expect(hits("cat\ncategory\nbobcat\na cat.\ncat_x\ncat2\n(cat)", "cat")).toEqual([1, 4, 7]);
  expect(hits("$cost\nx$cost\n$costs", "$cost")).toEqual([1, 2]);
  expect(hits("über\nübermut", "über")).toEqual([1]);
  expect(hits("naïve cafe\u0301\ncafe", "cafe")).toEqual([2]); // the accent belongs to the letter before it
  expect(groupResults([{ path: "cat.ts", text: "" }, { path: "cats.ts", text: "" }], "cat", { wholeWord: true }).groups.map((g) => g.path)).toEqual(["cat.ts"]);
  const g = groupResults([{ path: "a", text: "cat category cat" }], "cat", { wholeWord: true }).groups;
  expect(planFiles(g, new Map([["a", "cat category cat"]]), "cat", { wholeWord: true }).files[0]?.matches.map((m) => m.from)).toEqual([0, 13]); // Replace takes the same ones
});

it("turns Whole word on, says so when nothing is left, and offers the way back", async () => {
  await show();
  expect(status()).toBe("7 matching lines in 4 files");
  await press("Whole word"); await listed();
  await vi.waitFor(() => expect(status()).toBe("5 matching lines in 4 files"));
  const input = root.querySelector("input");
  await act(async () => { if (input) { input.value = "catego"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
  await vi.waitFor(() => expect(status()).toBe("No results for “catego” with Whole word on."));
  await press("Search without Whole word");
  await vi.waitFor(() => expect(status()).toBe("1 matching line in 1 file"));
});

it("Regex finds by a pattern, says under the field what is missing in one, and is there again with the same search", async () => {
  const memory: { current: FindMemory | null } = { current: null }, props = await show({ initial: "c[ao]t", memory }), input = () => root.querySelector("input");
  const type = (words: string) => act(async () => { const i = input(); if (i) { i.value = words; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(status()).toBe("No results for “c[ao]t”.");
  await press("Regex");
  await vi.waitFor(() => expect(status()).toBe("7 matching lines in 4 files"));
  expect(memory.current?.regex).toBe(true);
  run.mockClear();
  await type("^(cat");
  expect(status()).toBe("This is not a whole pattern yet: a ( has no ).");
  expect([input()?.getAttribute("aria-invalid"), document.getElementById(input()?.getAttribute("aria-describedby") ?? "")?.textContent]).toEqual(["true", status()]);
  await new Promise((r) => setTimeout(r, 300));
  expect(run).not.toHaveBeenCalled(); // nothing is looked for with it
  await type("^(cat)$");
  await vi.waitFor(() => expect(status()).toBe("3 matching lines in 3 files"));
  expect(input()?.hasAttribute("aria-invalid")).toBe(false);
  await type("(a+)+$");
  await vi.waitFor(() => expect(status()).toBe(TOO_SLOW));
  expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Retry search")).toBe(false);
  await type("dog+");
  await vi.waitFor(() => expect(status()).toBe("No results for “dog+” with Regex on."));
  expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Search without Regex")).toBe(true);
  // Opened again with what it found last.
  await act(async () => { render(null, root); }); await act(async () => { render(<FindInFiles {...props} initial="^(cat)$" />, root); });
  await vi.waitFor(() => expect(status()).toBe("3 matching lines in 3 files"));
  expect(root.querySelector('button[aria-label="Regex"]')?.getAttribute("aria-pressed")).toBe("true");
});

it("looks in one folder only, says which, and looks everywhere on a press", async () => {
  const memory: { current: FindMemory | null } = { current: null }, onFolder = vi.fn();
  const props = await show({ folder: "docs", onFolder, memory });
  expect(root.querySelector(".fif-in")?.textContent).toContain("In docs");
  expect(root.querySelector("input")?.placeholder).toBe("Find text in docs");
  expect(status()).toBe("4 matching lines in 2 files"); // docsold is another folder
  expect(memory.current?.folder).toBe("docs");
  await press("Look everywhere");
  expect(onFolder).toHaveBeenCalledOnce();
  await act(async () => { render(<FindInFiles {...props} folder={undefined} />, root); });
  await vi.waitFor(() => expect(status()).toBe("7 matching lines in 4 files"));
  expect(root.querySelector(".fif-in")).toBeNull();
});

it("puts a file's lines away with a press on its name or a key, keeps it as one row, and shows them again", async () => {
  const { onPick } = await show();
  await act(async () => { root.querySelector<HTMLElement>(".fif-file.head")?.click(); });
  expect(rows().slice(0, 2)).toEqual(["docs/a.md, 3 matching lines put away", "docs/b.md line 1: cat"]);
  expect(on()).toBe("docs/a.md, 3 matching lines put away");
  await key("ArrowDown"); expect(on()).toBe("docs/b.md line 1: cat");
  await key("ArrowLeft", { altKey: true }); expect(on()).toBe("docs/b.md, 1 matching line put away");
  await key("ArrowRight", { altKey: true }); expect(on()).toBe("docs/b.md line 1: cat");
  await key("ArrowUp"); await key("Enter");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ path: "docs/a.md", line: 1, column: 1 });
});

it("goes from file to file and by pages", async () => {
  await show();
  await key("ArrowDown"); await key("ArrowDown", { altKey: true }); expect(on()).toBe("docs/b.md line 1: cat");
  await key("ArrowUp", { altKey: true }); expect(on()).toBe("docs/a.md line 1: cat");
  await key("PageDown"); expect(on()).toBe("src/c.ts line 2: bobcat();");
  await key("PageUp"); expect(on()).toBe("docs/a.md line 1: cat");
  const targets = flatten(groupResults(Object.entries(files).map(([path, text]) => ({ path, text })), "cat").groups);
  expect([fileStep(targets, 2, -1), fileStep(targets, 0, -1), fileStep(targets, 3, -1), fileStep(targets, targets.length - 1, 1)]).toEqual([0, 0, 0, targets.length - 1]);
});

it("Quick open goes by pages too", async () => {
  const names = Array.from({ length: 30 }, (_, i) => `f${String(i).padStart(2, "0")}.ts`), onPick = vi.fn();
  await act(async () => { render(<QuickOpen files={names} open={[]} truncated={false} loading={false} onPick={onPick} onClose={() => {}} />, root); });
  await key("PageDown"); await key("PageDown"); await key("PageUp"); await key("Enter");
  expect(onPick).toHaveBeenCalledWith(names[10]);
});

it("shows the unchanged lines behind a row on a press, a long stretch a part at a time", async () => {
  const old = Array.from({ length: 1_000 }, (_, i) => `line ${i + 1}`), now = old.map((l, i) => (i === 9 ? "changed" : l)).join("\n");
  const rows = collapse(diffLines(old.join("\n"), now), 3, true);
  await act(async () => { render(<DiffView rows={rows} label="Changes" />, root); });
  const lines = () => root.querySelectorAll(".dr:not(.gap)").length, gaps = () => [...root.querySelectorAll("button.gap-open")].map((b) => b.getAttribute("aria-label"));
  expect(lines()).toBe(8);
  expect(gaps()).toEqual(["Show 6 unchanged lines", `Show the next ${OPEN_LINES} of 987 unchanged lines`]);
  await press("Show 6 unchanged lines");
  expect(lines()).toBe(14);
  expect(root.querySelector(".dr .tx")?.textContent).toBe("line 1");
  expect(document.activeElement).toBe(root.querySelector(".diff"));
  await press(gaps()[0] ?? ""); expect(gaps()).toEqual(["Show the next 400 of 587 unchanged lines"]);
  await press(gaps()[0] ?? ""); await press(gaps()[0] ?? "");
  expect([gaps(), lines()]).toEqual([[], 1_001]);
  // A change that is shown with numbers masked has only the count, and nothing to press.
  await act(async () => { render(<DiffView key="other" rows={collapse(diffLines(old.join("\n"), now))} label="Changes" />, root); });
  expect(root.querySelector(".gap")?.textContent).toBe("6 unchanged lines");
  expect(gaps()).toEqual([]);
});
