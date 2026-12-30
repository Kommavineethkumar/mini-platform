// @vitest-environment happy-dom
import { formatShortcut } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { HistoryPicker } from "../src/HistoryPicker";
import { maskedText } from "../src/secretCover";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("does not insert old, composing or repeated history choices", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const close = vi.fn();
  const search = (q: string) => ["echo other", "echo fixture first", "echo fixture second"].filter(line => line.includes(q));
  await act(() => { render(<HistoryPicker search={search} ended={false} onPick={pick} onClose={close} />, root); });
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Search command history"]') as HTMLInputElement;
  const key = (name: string, init: KeyboardEventInit = {}) =>
    input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
  const old = root.querySelector<HTMLElement>('[role="option"]') as HTMLElement;
  await act(() => {
    input.value = "fixture";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    old.click();
  });
  expect(pick).not.toHaveBeenCalled();
  await act(() => {
    key("Enter", { isComposing: true });
    key("Escape", { isComposing: true });
    key("Enter", { repeat: true });
  });
  expect(pick).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  const previous = root.querySelector<HTMLElement>('[role="option"]') as HTMLElement;
  await act(() => { key("ArrowDown"); key("Enter"); key("Enter"); previous.click(); });
  expect(pick).toHaveBeenCalledExactlyOnceWith("echo fixture second");
});


it("inserts the current history match once before repaint", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const search = (q: string) => ["fixture old", "work first", "work second"].filter(line => line.includes(q));
  await act(() => render(<HistoryPicker search={search} ended={false} onPick={pick} onClose={() => {}} />, root));
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Search command history"]');
  const old = root.querySelector<HTMLElement>('[role="option"]');
  if (!input || !old) throw new Error("Missing history picker");
  const key = (name: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  await act(() => {
    input.value = "work";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    old.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    old.click();
    key("ArrowDown"); key("Enter"); key("Enter");
  });
  expect(pick).toHaveBeenCalledExactlyOnceWith("work second");
});

it("waits for composition to finish before inserting a history match", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const search = (q: string) => ["fixture 仮", "fixture 確定"].filter(line => line.includes(q));
  await act(() => { render(<HistoryPicker search={search} ended={false} onPick={pick} onClose={() => {}} />, root); });
  const input = root.querySelector<HTMLInputElement>('[role="combobox"]');
  if (!input) throw new Error("Missing history search field");
  const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "仮";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const draft = root.querySelector<HTMLElement>('[role="option"]');
  if (draft?.textContent !== "fixture 仮") throw new Error("Missing candidate for unfinished text");
  await act(() => { draft.click(); enter(); });
  expect(pick).not.toHaveBeenCalled();
  await act(() => {
    input.value = "確定";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "確定" }));
    enter();
  });
  expect(pick).toHaveBeenCalledExactlyOnceWith("fixture 確定");
});

it("highlights the exact original text after a Unicode case expansion", async () => {
  document.body.append(root);
  const command = "fixture İstanbul logs";
  const search = (q: string) => command.toLowerCase().includes(q.toLowerCase()) ? [command] : [];
  await act(() => render(<HistoryPicker search={search} ended={false} onPick={vi.fn()} onClose={() => {}} />, root));
  const input = root.querySelector<HTMLInputElement>('[role="combobox"]');
  if (!input) throw new Error("Missing history search field");
  await act(() => {
    input.value = "LOGS";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const row = root.querySelector('[role="option"]');
  expect(row?.textContent).toBe(command);
  expect(row?.querySelector("b")?.textContent).toBe("logs");
});

it("the footer is one line and the safety note is its title and the field's description", async () => {
  document.body.append(root);
  const note = "Review before pressing Enter; input may go to a running program.";
  await act(() => { render(<HistoryPicker search={() => ["echo fixture"]} ended={false} onPick={() => {}} onClose={() => {}} />, root); });
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Search command history"]') as HTMLInputElement;
  const foot = root.querySelector<HTMLElement>(".histfoot") as HTMLElement;
  expect(input.getAttribute("aria-describedby")).toBe(foot.id);
  expect(foot.id).toBe("hist-note");
  expect(foot.title).toBe(note);
  expect(foot.querySelector(".sr-only")?.textContent?.trim()).toBe(note);
  const shown = [...foot.childNodes].filter((n) => !(n instanceof HTMLElement && n.classList.contains("sr-only"))).map((n) => n.textContent).join("");
  expect(shown).toBe(`↑↓ move ${formatShortcut("Enter")} insert, not run esc close`);
});

it("takes a command out of the list with its × or Shift+Delete, and keeps the place", async () => {
  document.body.append(root);
  let lines = ["one", "two", "three", "four"];
  const forget = vi.fn((c: string) => { lines = lines.filter((l) => l !== c); }), pick = vi.fn(), search = () => lines;
  await act(() => render(<HistoryPicker search={search} ended={false} onPick={pick} onClose={() => {}} onForget={forget} />, root));
  const input = root.querySelector<HTMLInputElement>("input"), on = () => root.querySelector('[aria-selected="true"] code')?.textContent;
  const key = (k: string, more: KeyboardEventInit = {}) => act(() => { input?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
  await key("ArrowDown"); expect(on()).toBe("two");
  await key("Delete"); expect(forget).not.toHaveBeenCalled(); // that edits what is typed
  await key("Delete", { shiftKey: true });
  expect(forget).toHaveBeenLastCalledWith("two"); expect(on()).toBe("three");
  await act(() => { root.querySelector<HTMLElement>('[aria-selected="true"] button')?.click(); });
  expect(forget).toHaveBeenLastCalledWith("three"); expect(on()).toBe("four");
  expect([document.activeElement === input, pick.mock.calls.length, root.querySelector(".histn")?.textContent]).toEqual([true, 0, "2 commands"]);
});

it("goes by pages in a long list", async () => {
  document.body.append(root);
  const search = () => Array.from({ length: 30 }, (_, i) => `cmd ${i}`), pick = vi.fn();
  await act(() => render(<HistoryPicker search={search} ended={false} onPick={pick} onClose={() => {}} />, root));
  await act(() => { for (const key of ["PageDown", "PageDown", "PageUp", "Enter"]) root.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  expect(pick).toHaveBeenCalledExactlyOnceWith("cmd 10");
  expect(root.querySelector('[role="option"] button')).toBeNull();
});

it("with secrets covered, a line reads covered and the command itself is inserted", async () => {
  document.body.append(root);
  const pick = vi.fn(), line = "gh release download --with ghp_abcdefghijklmnopqrstuvwxyz0123456789";
  await act(() => render(<HistoryPicker search={() => [line]} ended={false} onPick={pick} onClose={() => {}} cover={maskedText} />, root));
  expect(root.innerHTML).not.toContain("ghp_");
  expect(root.querySelector('[role="option"]')?.textContent).toContain("gh release download --with");
  await act(() => root.querySelector<HTMLElement>('[role="option"]')?.click());
  expect(pick).toHaveBeenCalledExactlyOnceWith(line);
});
