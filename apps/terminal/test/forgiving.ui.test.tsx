// @vitest-environment happy-dom
// Lists and forms that forgive a slip: a deleted snippet comes back, a profile that is being written is not lost by Escape and is kept
// with Enter, and a search in Commands is emptied before the list closes.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { CommandsPanel, type CommandsPanelProps } from "../src/CommandsPanel";
import type { CmdEntry } from "../src/cmdLog";
import { ProfileDialog } from "../src/ProfileDialog";
import type { Profile, Snippet } from "../src/profiles";
import { SnippetPicker } from "../src/SnippetPicker";

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(async () => { render(null, root); }); });
const at = () => document.activeElement as HTMLElement;
const button = (name: string, from: ParentNode = document) => { const b = [...from.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`No button ${name}`); return b; };
const press = (el: HTMLElement) => act(async () => { el.focus(); el.click(); });
const key = (k: string, more: KeyboardEventInit = {}) => act(async () => { at().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
const type = (el: Element | null, value: string) => act(async () => { const i = el as HTMLInputElement; i.focus(); i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); });

it("puts a deleted snippet back where it was, with the keyboard in the search field", async () => {
  const three: Snippet[] = ["a", "b", "c"].map((id) => ({ id, name: `Snippet ${id}`, text: `echo ${id}`, run: false }));
  const saved = vi.fn();
  function Kept() { const [list, setList] = useState(three); return <SnippetPicker snippets={list} ended={false} onPick={() => {}} onSave={(next) => { saved(next.map((s) => s.id).join("")); setList(next); }} onClose={() => {}} />; }
  await act(async () => { render(<Kept />, root); });
  const rows = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
  await press(button("Delete", rows()[1]));
  expect(rows()).toHaveLength(2);
  expect(root.textContent).toContain("Deleted “Snippet b”.");
  await press(button("Undo", root));
  expect(saved.mock.calls.flat()).toEqual(["ac", "abc"]);
  expect(rows()).toHaveLength(3);
  expect(root.textContent).not.toContain("Deleted");
  expect(at().getAttribute("aria-label")).toBe("Search snippets");
});

const profile: Profile = { id: "p", name: "Node", shell: "node", args: [], cwd: "", env: {}, scheme: "" };
const name = () => document.querySelector<HTMLInputElement>(".pform input");
const dialogs = () => document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length;

it("keeps a profile with Enter, once it has a name", async () => {
  const save = vi.fn();
  await act(async () => { render(<ProfileDialog profiles={[]} onSave={save} onClose={() => {}} />, root); });
  await press(button("New profile"));
  await key("Enter");
  expect(name()).not.toBeNull();
  await type(name(), "Build");
  await key("Enter", { isComposing: true });
  expect(name()).not.toBeNull();
  await key("Enter");
  expect(name()).toBeNull();
  expect(document.querySelector(".plist")?.textContent).toContain("Build");
  await press(button("Save"));
  expect(save).toHaveBeenCalledWith([expect.objectContaining({ name: "Build" })]);
});

it("asks before Escape loses what was changed in profiles, and only then", async () => {
  const close = vi.fn();
  await act(async () => { render(<ProfileDialog profiles={[profile]} onSave={() => {}} onClose={close} />, root); });
  await press(button("Edit"));
  await type(name(), "Node 22");
  await key("Escape");
  expect(close).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Leave without saving?");
  await press(button("Keep editing"));
  expect([name()?.value, dialogs()]).toEqual(["Node 22", 1]);
  // As it was: nothing is lost, so nothing is asked.
  await type(name(), "Node");
  await key("Escape");
  expect(close).toHaveBeenCalledOnce();
});

const entry = (n: number, command: string, exit = 0): CmdEntry => ({ n, command, exit, running: false, startedAt: 1, endedAt: 2, cwd: "/w" }) as unknown as CmdEntry;
const panel = (over: Partial<CommandsPanelProps>) => act(async () => { render(<CommandsPanel entries={Array.from({ length: 10 }, (_, i) => entry(i + 1, `echo ${i + 1}`))} shell="ready" over={false} focus onGo={() => {}} onCopyCommand={() => {}} onCopyOutput={() => {}} onCopyBoth={() => {}} onPutAtPrompt={() => {}} onSaveSnippet={() => true} onCopySteps={() => {}} onClose={() => {}} {...over} />, root); });

it("empties the search in Commands with Escape before it closes the list, and offers every command when none match", async () => {
  const close = vi.fn();
  await panel({ onClose: close });
  const field = root.querySelector<HTMLInputElement>('[aria-label="Search commands in this session"]'), rows = () => root.querySelectorAll("[data-prow]");
  await type(field, "echo 7");
  expect(rows()).toHaveLength(1);
  await key("ArrowDown");
  expect(at()).toBe(rows()[0]);
  field?.focus();
  await key("Escape");
  expect([field?.value, rows().length, close.mock.calls.length]).toEqual(["", 10, 0]);
  await type(field, "nothing");
  await press(button("Show all commands"));
  expect([field?.value, rows().length, at()]).toEqual(["", 10, field]);
  await key("Escape");
  expect(close).toHaveBeenCalledOnce();
});
