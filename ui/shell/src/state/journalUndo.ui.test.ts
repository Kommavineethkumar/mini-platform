// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toasts } from "../frame/Overlays";
import { contexts, toasts } from "./store";
import { forgetJournal, flushJournal, journal, journalKey, keepJournalEntry, notThisEntry } from "./journalStore";

const root = document.createElement("div");
function enter(workspace: string) {
  act(() => { contexts.value = { active: { workspace } } as never; });
}
function seed(workspace: string, id: string) {
  const at = Date.now();
  const line = { id, at, until: at, kind: "open", panes: [{ app: "dev.mini.notes", view: "main", appName: "Notes", title: "Plan" }], sig: id, sentence: "You opened Notes", state: "draft" };
  localStorage.setItem(journalKey(workspace), JSON.stringify({ v: 1, entries: [line], quiet: [] }));
}
beforeEach(() => {
  vi.useFakeTimers();
  document.body.append(root);
  localStorage.clear();
  seed("one", "first");
  seed("two", "second");
  enter("one");
  act(() => { render(h(Toasts, {}), root); });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  flushJournal();
  toasts.value = [];
  contexts.value = null;
  localStorage.clear();
  vi.useRealTimers();
});

function undo() {
  const button = Array.from(root.querySelectorAll("button")).find(b => b.textContent?.trim() === "Undo");
  if (!button) throw new Error("Missing Undo button");
  act(() => { button.click(); });
  flushJournal();
}
it.each(["Forget", "Not this"])("%s: Undo in another workspace leaves that journal untouched", (action) => {
  act(() => { expect(action === "Forget" ? forgetJournal() : notThisEntry("first")).toBe(true); });
  enter("two");
  const original = localStorage.getItem(journalKey("two"));
  expect(journal.peek().entries.map(e => e.id)).toEqual(["second"]);
  undo();
  expect(journal.peek().entries.map(e => e.id)).toEqual(["second"]);
  expect(localStorage.getItem(journalKey("two"))).toBe(original);
});
it("Undo restores a forgotten journal in its original workspace", () => {
  act(() => { expect(forgetJournal()).toBe(true); });
  undo();
  expect(journal.peek().entries.map(e => e.id)).toEqual(["first"]);
});
it("Undo after Forget does not overwrite a newer journal from another window", () => {
  act(() => { expect(forgetJournal()).toBe(true); });
  seed("one", "newer");
  const key = journalKey("one");
  const original = localStorage.getItem(key);
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key, newValue: original })); });
  expect(journal.peek().entries.map(e => e.id)).toEqual(["newer"]);
  undo();
  expect(journal.peek().entries.map(e => e.id)).toEqual(["newer"]);
  expect(localStorage.getItem(key)).toBe(original);
});

it("Undo of Keep does not undo a later Keep of the same entry in another window", () => {
  act(() => { expect(keepJournalEntry("first")).toBe(true); });
  flushJournal();
  const key = journalKey("one");
  const newer = JSON.stringify({ ...journal.peek(), entries: journal.peek().entries.map(e => ({ ...e, keptAt: Date.now() + 1 })) });
  localStorage.setItem(key, newer);
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key, newValue: newer })); });
  expect(journal.peek().entries[0]?.keptAt).toBe(Date.now() + 1);
  undo();
  expect(journal.peek().entries[0]?.state).toBe("kept");
  expect(localStorage.getItem(key)).toBe(newer);
});
it("Undo of Keep still restores a draft for the current entry", () => {
  act(() => { expect(keepJournalEntry("first")).toBe(true); });
  undo();
  expect(journal.peek().entries[0]?.state).toBe("draft");
});
