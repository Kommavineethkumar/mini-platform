// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { FindInFiles } from "../src/FindInFiles";
import type { FindMemory } from "../src/findMemory";
import type { SearchResult } from "../src/search";

/** The element the test expects, or a clear failure. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected element is missing"); return x; };

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });
const result = (path: string): SearchResult => ({ groups: [{ path, nameOnly: true, hits: [], more: false }], total: 0, truncated: false, source: "scan" });

it.each(["query", "case"] as const)("disables old Editor Find results immediately when %s changes", async change => {
  document.body.append(root);
  const pick = vi.fn();
  let resolve!: (value: SearchResult) => void;
  const later = new Promise<SearchResult>(done => { resolve = done; });
  const run = vi.fn().mockResolvedValueOnce(result("/fixture/old.txt")).mockReturnValueOnce(later);
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={pick} onClose={() => {}} />, root); });
  const input = must(root.querySelector<HTMLInputElement>("input"));
  const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("old.txt"));
  const old = must(root.querySelector<HTMLElement>('[role="option"]'));
  await act(() => {
    if (change === "query") { input.value = "something else"; input.dispatchEvent(new Event("input", { bubbles: true })); }
    else must(root.querySelector<HTMLButtonElement>('button[aria-label="Match case"]')).click();
    enter();
    old.click();
  });
  expect(pick).not.toHaveBeenCalled();
  expect(root.querySelector('[role="option"]')).toBeNull();
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Searching…");
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  expect(run.mock.calls[1]?.slice(0, 2)).toEqual([change === "query" ? "something else" : "needle", { caseSensitive: change === "case" }]);
  await act(async () => { resolve(result("/fixture/new.txt")); await later; });
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("new.txt"));
  await act(() => { enter(); });
  expect(pick).toHaveBeenCalledExactlyOnceWith({ path: "/fixture/new.txt", line: 1, column: 1 });
});

it.each(["query", "case"] as const)("keeps Find usable when the %s is changed and restored before repaint", async change => {
  document.body.append(root);
  const pick = vi.fn();
  const run = vi.fn().mockResolvedValueOnce(result("/fixture/prior.txt")).mockResolvedValueOnce(result("/fixture/current.txt"));
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={pick} onClose={() => {}} />, root); });
  const input = must(root.querySelector<HTMLInputElement>("input"));
  const type = (text: string) => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); };
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("prior.txt"));
  const prior = must(root.querySelector<HTMLElement>('[role="option"]'));
  await act(() => {
    if (change === "query") { type("intermediate"); type("needle"); }
    else {
      const toggle = must(root.querySelector<HTMLButtonElement>('button[aria-label="Match case"]'));
      toggle.click();
      toggle.click();
    }
    prior.click();
  });
  expect(pick).not.toHaveBeenCalled();
  expect(input.value).toBe("needle");
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("current.txt"));
  expect(run.mock.calls.map(call => call.slice(0, 2))).toEqual([
    ["needle", { caseSensitive: false }], ["needle", { caseSensitive: false }],
  ]);
});

it("retries a refused Editor search without retyping or opening an old result", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const run = vi.fn().mockRejectedValueOnce(new Error("Fixture search unavailable")).mockResolvedValueOnce(result("/fixture/recovered.txt"));
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={pick} onClose={() => {}} />, root); });
  const input = must(root.querySelector("input"));
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toContain("Fixture search unavailable"));
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry search");
  expect(retry).toBeDefined();
  await act(() => { retry?.click(); retry?.click(); });
  expect(root.querySelector('[role="option"]')).toBeNull();
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("recovered.txt"));
  expect(run.mock.calls.map(call => call.slice(0, 2))).toEqual([
    ["needle", { caseSensitive:false }], ["needle", { caseSensitive:false }],
  ]);
  expect(input.value).toBe("needle");
  expect(document.activeElement).toBe(input);
  expect(pick).not.toHaveBeenCalled();
  await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(pick).toHaveBeenCalledExactlyOnceWith({ path: "/fixture/recovered.txt", line: 1, column: 1 });
});

it.each(["Escape", "scrim"])("retires visible Find in Files results after dismissal by %s", async dismissal => {
  document.body.append(root);
  const pick = vi.fn(), close = vi.fn();
  const run = vi.fn().mockResolvedValue(result("/fixture/current.txt"));
  const mount = () => act(() => { render(<FindInFiles initial="needle" run={run} onPick={pick} onClose={close} />, root); });
  await mount();
  const input = must(root.querySelector("input"));
  const hit = () => root.querySelector<HTMLElement>('[role="option"]');
  await vi.waitFor(() => expect(hit()?.textContent).toContain("current.txt"));
  const obsolete = must(hit());
  const pressEscape = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await act(() => {
    if (dismissal === "Escape") pressEscape();
    else must(root.querySelector<HTMLElement>(".qo-scrim")).click();
    obsolete.click();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    pressEscape();
  });
  expect(pick).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
  await act(() => render(null, root));
  await mount();
  await vi.waitFor(() => expect(hit()?.textContent).toContain("current.txt"));
  await act(() => must(hit()).click());
  expect(pick).toHaveBeenCalledExactlyOnceWith({ path: "/fixture/current.txt", line: 1, column: 1 });
});

it("leaves composition keys alone and opens a result only on fresh Enter", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const close = vi.fn();
  const run = vi.fn().mockResolvedValue(result("/fixture/current.txt"));
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={pick} onClose={close} />, root); });
  const input = must(root.querySelector<HTMLInputElement>("input"));
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("current.txt"));
  const key = (name: string, options: KeyboardEventInit = {}, keyCode?: number) => {
    const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
    if (keyCode !== undefined) Object.defineProperty(e, "keyCode", { value: keyCode });
    input.dispatchEvent(e);
    return e;
  };
  for (const name of ["Escape", "Enter", "ArrowDown"]) {
    expect(key(name, { isComposing: true }).defaultPrevented).toBe(false);
  }
  expect(key("Enter", {}, 229).defaultPrevented).toBe(false);
  key("Enter", { repeat: true });
  expect(close).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
  expect(key("Enter").defaultPrevented).toBe(true);
  expect(pick).toHaveBeenCalledExactlyOnceWith({ path: "/fixture/current.txt", line: 1, column: 1 });
});

it("searches settled input once without searching or opening interim composition", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const onQuery = vi.fn();
  const run = vi.fn().mockResolvedValueOnce(result("/fixture/old.txt")).mockResolvedValueOnce(result("/fixture/新しい.txt"));
  await act(() => { render(<FindInFiles initial="needle" run={run} onQuery={onQuery} onPick={pick} onClose={() => {}} />, root); });
  const input = must(root.querySelector<HTMLInputElement>("input"));
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("old.txt"));
  const old = must(root.querySelector<HTMLElement>('[role="option"]'));
  const fire = (type: string) => input.dispatchEvent(new Event(type, { bubbles: true }));
  await act(() => {
    fire("compositionstart");
    input.value = "新し";
    fire("input");
    old.click();
  });
  expect(input.value).toBe("新し");
  expect(root.querySelector('[role="option"]')).toBeNull();
  expect(pick).not.toHaveBeenCalled();
  await new Promise(resolve => setTimeout(resolve, 320));
  expect(run).toHaveBeenCalledTimes(1);
  expect(onQuery.mock.calls).toEqual([["needle"]]);
  await act(() => {
    input.value = "新しい";
    fire("compositionend");
    fire("input");
  });
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("新しい.txt"));
  expect(run.mock.calls.map(([query]) => query)).toEqual(["needle", "新しい"]);
  expect(onQuery.mock.calls).toEqual([["needle"], ["新しい"]]);
  await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(pick).toHaveBeenCalledExactlyOnceWith({ path: "/fixture/新しい.txt", line: 1, column: 1 });
});

it("keeps the focused result in its own Find list and only accepts one action before close", async () => {
  document.body.append(root);
  const leftPick = vi.fn(), rightPick = vi.fn();
  const leftRun = vi.fn().mockResolvedValue(result("/fixture/left.txt"));
  const rightRun = vi.fn().mockResolvedValue(result("/fixture/right.txt"));
  await act(() => render(<>
    <FindInFiles initial="left" run={leftRun} onPick={leftPick} onClose={() => {}} />
    <FindInFiles initial="right" run={rightRun} onPick={rightPick} onClose={() => {}} />
  </>, root));
  await vi.waitFor(() => expect(root.querySelectorAll('[role="option"]')).toHaveLength(2));
  const inputs = [...root.querySelectorAll("input")];
  const [left, right] = inputs;
  expect(left.getAttribute("aria-controls")).not.toBe(right.getAttribute("aria-controls"));
  for (const input of inputs) {
    const option = document.getElementById(input.getAttribute("aria-activedescendant") ?? "");
    expect(option?.parentElement?.id).toBe(input.getAttribute("aria-controls"));
    expect(option?.textContent).toContain(`${input.value}.txt`);
  }
  const key = (input: HTMLInputElement) => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  const rightRow = must(document.getElementById(right.getAttribute("aria-activedescendant")!));
  await act(() => { key(right); rightRow.click(); key(right); });
  expect(rightPick).toHaveBeenCalledExactlyOnceWith({ path: "/fixture/right.txt", line: 1, column: 1 });
  expect(leftPick).not.toHaveBeenCalled();
});

it("opens the matching line selected by rapid arrow keys before repaint", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const run = vi.fn().mockResolvedValue({
    groups: [{ path: "/fixture/notes.txt", hits: [2, 6, 9].map(line => ({
      line, col: 1, text: "needle found here", ranges: [[0, 6]],
    })), nameOnly: false, more: false }],
    total: 3, truncated: false, source: "scan",
  } satisfies SearchResult);
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={pick} onClose={() => {}} />, root); });
  const box = must(root.querySelector<HTMLInputElement>("input"));
  await vi.waitFor(() => expect(root.querySelectorAll('[role="option"]')).toHaveLength(3));
  const key = (name: string, repeat = false) => box.dispatchEvent(new KeyboardEvent("keydown",
    { key: name, bubbles: true, cancelable: true, repeat }));
  await act(() => {
    key("ArrowDown");
    key("ArrowDown", true);
    key("ArrowDown", true);
    key("ArrowUp");
    key("Enter");
  });
  expect(pick).toHaveBeenCalledExactlyOnceWith({ path: "/fixture/notes.txt", line: 6, column: 1 });
  const selected = document.getElementById(box.getAttribute("aria-activedescendant") ?? "");
  expect(selected).toBe(root.querySelectorAll('[role="option"]')[1]);
});

it("does not change search mode or rerun the old query while composing new text", async () => {
  document.body.append(root);
  const run = vi.fn().mockResolvedValue(result("/fixture/result.txt"));
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={vi.fn()} onClose={() => {}} />, root); });
  const input = must(root.querySelector<HTMLInputElement>("input"));
  const toggle = must(root.querySelector<HTMLButtonElement>('button[aria-label="Match case"]'));
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')).not.toBeNull());
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "新し";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    toggle.click();
  });
  expect(toggle.disabled).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 300));
  expect(run).toHaveBeenCalledTimes(1);
  await act(() => {
    input.value = "新しい";
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  await act(() => toggle.click());
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3));
  expect(run.mock.calls.map(call => call.slice(0, 2))).toEqual([
    ["needle", { caseSensitive: false }], ["新しい", { caseSensitive: false }], ["新しい", { caseSensitive: true }],
  ]);
});

it.each(["needle", "新しい"])("waits for composition if a search delay expires, then searches %s", async finalText => {
  document.body.append(root);
  const run = vi.fn().mockResolvedValue(result("/fixture/settled.txt"));
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={vi.fn()} onClose={() => {}} />, root); });
  const input = must(root.querySelector<HTMLInputElement>("input"));
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "新し";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await new Promise(resolve => setTimeout(resolve, 350));
  expect(run).not.toHaveBeenCalled();
  await act(() => {
    input.value = finalText;
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("settled.txt"));
  expect(run).toHaveBeenCalledExactlyOnceWith(finalText, { caseSensitive: false }, expect.any(Function));
});

it("distinguishes no results in checked files from a complete search", async () => {
  document.body.append(root);
  const run = vi.fn().mockResolvedValue({ groups: [], total: 0, truncated: true, source: "scan" });
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={vi.fn()} onClose={() => {}} />, root); });
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toContain("Some files weren’t searched"));
});

it("offers to look without a space typed by mistake when nothing has it", async () => {
  document.body.append(root);
  const run = vi.fn(async (q: string) => (q === "needle" ? result("/fixture/hit.txt") : { groups: [], total: 0, truncated: false, source: "scan" as const }));
  await act(() => { render(<FindInFiles initial="needle " run={run} onPick={vi.fn()} onClose={() => {}} />, root); });
  await vi.waitFor(() => expect(root.querySelector(".fif-status button")?.textContent).toBe("Search without the space around it"));
  await act(() => must(root.querySelector<HTMLButtonElement>(".fif-status button")).click());
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("hit.txt"));
  expect(run.mock.calls.map(([q]) => q)).toEqual(["needle ", "needle"]);
});

it("says files found by name as such, and what to do when there may be more", async () => {
  document.body.append(root);
  const run = vi.fn().mockResolvedValue({ groups: [{ path: "invoice-1.txt", hits: [], nameOnly: true, more: false }], total: 0, truncated: true, source: "files" });
  await act(() => { render(<FindInFiles initial="invoice" run={run} onPick={vi.fn()} onClose={() => {}} />, root); });
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe("1 file by name. There may be more. Type more to narrow it down."));
});

it("keeps where the results came from in the status tooltip, not the footer", async () => {
  document.body.append(root);
  const run = vi.fn().mockResolvedValueOnce({ ...result("/fixture/hit.txt"), source: "files" });
  await act(() => { render(<FindInFiles initial="needle" run={run} onPick={() => {}} onClose={() => {}} />, root); });
  await vi.waitFor(() => expect(root.querySelector('[role="option"]')?.textContent).toContain("hit.txt"));
  expect(must(root.querySelector(".fif-status")).getAttribute("title")).toMatch(/^Searched by Files/);
  expect(root.querySelector(".qo-foot")?.textContent).not.toContain("Searched by Files");
});

it("goes back to the place in the list, and Match case, when the same search is opened again", async () => {
  document.body.append(root);
  const memory: { current: FindMemory | null } = { current: null };
  const hits = (...lines: number[]): SearchResult => ({ groups: [{ path: "src/a.ts", nameOnly: false, hits: lines.map((line) => ({ line, col: 1, text: `needle ${line}`, ranges: [[0, 6]] })), more: false }], total: lines.length, truncated: false, source: "scan" });
  let answer = hits(3, 9, 40);
  const run = vi.fn(async () => answer), pick = vi.fn();
  const open = (initial = "needle") => act(() => { render(<FindInFiles initial={initial} memory={memory} run={run} onPick={pick} onClose={() => {}} />, root); });
  const close = () => act(() => { render(null, root); });
  const at = () => root.querySelector('[aria-selected="true"] .ln')?.textContent;
  const key = (name: string) => act(() => { must(root.querySelector("input")).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  await open();
  await vi.waitFor(() => expect(at()).toBe("3"));
  await act(() => { must(root.querySelector<HTMLButtonElement>('button[aria-label="Match case"]')).click(); });
  await vi.waitFor(() => expect(run).toHaveBeenLastCalledWith("needle", { caseSensitive: true }, expect.anything()));
  await vi.waitFor(() => expect(at()).toBe("3"));
  await key("ArrowDown"); await key("Enter");
  expect(pick).toHaveBeenCalledExactlyOnceWith({ path: "src/a.ts", line: 9, column: 1 });
  await close();

  // The file was edited meanwhile, so the line moved a little.
  answer = hits(3, 11, 42);
  await open();
  await vi.waitFor(() => expect(at()).toBe("11"));
  expect(run).toHaveBeenLastCalledWith("needle", { caseSensitive: true }, expect.anything());
  await close();

  // Another search starts at its top, as ever.
  await open("other");
  await vi.waitFor(() => expect(at()).toBe("3"));
  expect(run).toHaveBeenLastCalledWith("other", { caseSensitive: false }, expect.anything());
});
