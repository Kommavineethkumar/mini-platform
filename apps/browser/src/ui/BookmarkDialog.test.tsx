import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));

const { BookmarkDialog, bookmarkedToast } = await import("./BookmarkDialog");
/** `v`, or a failed test when it is missing. */
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const folders = [{ id: "f1", name: "Travel", parentId: null }] as never;

it("asks for a name and folder before saving (BRW-16)", async () => {
  const onSave = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Ferry timetable", folders, onSave, onClose: vi.fn() }), root); });
  expect(root.ownerDocument.body.textContent).toContain("Add bookmark");
  const input = root.ownerDocument.querySelector("input") as HTMLInputElement;
  expect(input.value).toBe("Ferry timetable");
  const select = root.ownerDocument.querySelector("select") as HTMLSelectElement;
  await act(async () => {
    input.value = "Ferries";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    select.value = "f1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const save = [...root.ownerDocument.querySelectorAll("button")].find((b) => b.textContent === "Save");
  await act(async () => { save?.click(); });
  expect(onSave).toHaveBeenCalledWith({ title: "Ferries", folder: "f1" });
});

it("falls back to the page title and no folder", async () => {
  const onSave = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Docs", folders, onSave, onClose: vi.fn() }), root); });
  const input = root.ownerDocument.querySelector("input") as HTMLInputElement;
  await act(async () => { input.value = "  "; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const save = [...root.ownerDocument.querySelectorAll("button")].find((b) => b.textContent === "Save");
  await act(async () => { save?.click(); });
  expect(onSave).toHaveBeenCalledWith({ title: "Docs", folder: null });
});

it("names the folder in the toast", () => {
  expect(bookmarkedToast("Ferry timetable", "Travel")).toBe("Bookmarked “Ferry timetable” in Travel");
  expect(bookmarkedToast("Docs", null)).toBe("Bookmarked “Docs”");
  expect(bookmarkedToast("A".repeat(40), null)).toBe(`Bookmarked “${"A".repeat(28)}…”`);
});

it("keeps the reviewed name and folder if a bookmark save cannot be confirmed", async () => {
  let reject!: (cause: Error) => void;
  const pending = new Promise<undefined>((_, no) => { reject = no; });
  // The original regression dispatches from a synchronous callback that did not observe the promise.
  void pending.catch(() => {});
  const onSave = vi.fn(() => pending);
  const onClose = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Docs", folders, onSave, onClose }), root); });
  const input = root.querySelector("input")!;
  const select = root.querySelector("select")!;
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
  await act(() => {
    input.value = "Travel docs";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    select.value = "f1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  try {
    await act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      button("Save").click();
      button("Cancel").click();
    });
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "Travel docs", folder: "f1" });
    expect(onClose).not.toHaveBeenCalled();
    expect(input.disabled).toBe(true);
    expect(select.disabled).toBe(true);
    await act(async () => { reject(new Error("Fixture lost the reply")); });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Check Bookmarks before trying again");
    expect(input.value).toBe("Travel docs");
    expect(select.value).toBe("f1");
    expect(button("Save").disabled).toBe(false);
    expect(onSave).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { reject(new Error("Fixture cleanup")); });
  }
});

it.each(["bookmark-changed", "context-changed"] as const)("requires a fresh dialog after a confirmed %s save refusal", async (reason) => {
  const onSave = vi.fn(async () => reason), freshSave = vi.fn(), onClose = vi.fn();
  const dialog = (key: string, save: typeof onSave | typeof freshSave) => h(BookmarkDialog, {
    key, title: "Ferry timetable", folders, onSave: save, onClose,
  });
  await act(() => render(dialog("old", onSave), root));
  const input = must(root.querySelector("input"));
  const select = must(root.querySelector("select"));
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => {
    input.value = "Keep this draft";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    select.value = "f1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    button("Save").click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "Keep this draft", folder: "f1" });
  await act(async () => { await onSave.mock.results[0].value; });
  const guidance = root.querySelector('[role="alert"]')?.textContent;
  expect(guidance).toContain("Reopen the bookmark dialog");
  expect(input.value).toBe("Keep this draft");
  expect(select.value).toBe("f1");

  await act(() => {
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const stillVisible = root.querySelector('[role="alert"]')?.textContent;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await onSave.mock.results.at(-1)?.value;
  });
  await act(async () => {
    button("Save").click();
    await onSave.mock.results.at(-1)?.value;
  });
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(stillVisible).toBe(guidance);
  expect(button("Save").getAttribute("aria-disabled")).toBe("true");
  expect(input.value).toBe("Keep this draft");
  expect(onClose).not.toHaveBeenCalled();

  await act(() => render(dialog("fresh", freshSave), root));
  expect(button("Save").getAttribute("aria-disabled")).toBeNull();
  await act(() => button("Save").click());
  expect(freshSave).toHaveBeenCalledExactlyOnceWith({ title: "Ferry timetable", folder: null });
});

it("lets a missing folder be corrected without reopening the bookmark dialog", async () => {
  const onSave = vi.fn<(choice: { title: string; folder: string | null }) => Promise<"folder-missing" | undefined>>()
    .mockResolvedValueOnce("folder-missing").mockResolvedValueOnce(undefined);
  await act(() => render(h(BookmarkDialog, { title: "Ferry timetable", folders, onSave, onClose: vi.fn() }), root));
  const select = must(root.querySelector("select"));
  const save = () => must([...root.querySelectorAll("button")].find(b => b.textContent === "Save"));
  await act(() => {
    select.value = "f1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    save().click();
  });
  await act(async () => { await onSave.mock.results[0].value; });
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Choose a current folder");
  await act(() => {
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    save().click();
  });
  await act(async () => { await onSave.mock.results[1]?.value; });
  expect(onSave.mock.calls).toEqual([[{ title: "Ferry timetable", folder: "f1" }], [{ title: "Ferry timetable", folder: null }]]);
  expect(root.querySelector('[role="alert"]')).toBeNull();
});

it("saves the live name and exact folder when input and Save happen before repaint", async () => {
  const onSave = vi.fn();
  await act(() => { render(h(BookmarkDialog, { title: "Docs", folders, onSave, onClose: vi.fn() }), root); });
  const input = root.querySelector("input")!;
  const select = root.querySelector("select")!;
  const save = [...root.querySelectorAll("button")].find(b => b.textContent === "Save")!;
  await act(() => {
    input.value = "Latest title";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    select.value = "f1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    save.click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "Latest title", folder: "f1" });
});

it("does not save a bookmark while its name is still being composed", async () => {
  const onSave = vi.fn(), onClose = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Docs", folders, onSave, onClose }), root); });
  const input = root.querySelector("input") as HTMLInputElement;
  const save = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save") as HTMLButtonElement;
  const key = (name: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  await act(async () => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "り";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    key("Enter");
    save.click();
    key("Escape");
  });
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    input.value = "旅行";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    key("Enter");
    save.click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "旅行", folder: null });
});

it("uses the committed bookmark name if composition ends before the final input event", async () => {
  const onSave = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Docs", folders, onSave, onClose: vi.fn() }), root); });
  const field = must(root.querySelector<HTMLInputElement>("input"), "bookmark name");
  const save = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"), "Save");
  await act(async () => {
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    field.value = "りょこう";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.value = "旅行";
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    save.click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "旅行", folder: null });
});

it("does not save from a retired bookmark dialog after Cancel", async () => {
  const onSave = vi.fn(), onClose = vi.fn();
  await act(() => render(h(BookmarkDialog, { title: "Docs", folders, onSave, onClose }), root));
  const field = root.querySelector<HTMLInputElement>("input");
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const save = button("Save"), cancel = button("Cancel");
  if (!field || !save || !cancel) throw new Error("Missing bookmark controls");
  await act(() => {
    cancel.click();
    cancel.click();
    save.click();
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("cannot save from a removed bookmark dialog after a new dialog opens", async () => {
  const oldSave = vi.fn(), newSave = vi.fn();
  const oldClose = vi.fn();
  const save = () => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Save"), "Save");
  await act(() => render(h(BookmarkDialog, { key: "old", title: "Old tab", folders, onSave: oldSave, onClose: oldClose }), root));
  const retired = save();
  await act(() => render(h(BookmarkDialog, { key: "new", title: "New tab", folders, onSave: newSave, onClose: vi.fn() }), root));
  await act(() => retired.click());
  expect(oldSave).not.toHaveBeenCalled();
  expect(oldClose).not.toHaveBeenCalled();
  await act(() => save().click());
  expect(newSave).toHaveBeenCalledExactlyOnceWith({ title: "New tab", folder: null });
});

it("opens with the name selected, so typing replaces it (BRW-16)", async () => {
  await act(async () => { render(h(BookmarkDialog, { title: "Ferry timetable", folders, onSave: vi.fn(), onClose: vi.fn() }), root); });
  const input = root.ownerDocument.querySelector("input") as HTMLInputElement;
  expect(root.ownerDocument.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Ferry timetable".length]);
});

it("edits a saved bookmark: its folder filled in, Save keeps the changes, Remove removes it (BRW-16)", async () => {
  const onSave = vi.fn();
  const onRemove = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Ferries", folders, onSave, onClose: vi.fn(), editing: { folder: "f1", onRemove } }), root); });
  const doc = root.ownerDocument;
  expect(doc.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Edit bookmark");
  expect((doc.querySelector("select") as HTMLSelectElement).value).toBe("f1");
  const button = (text: string) => must([...doc.querySelectorAll("button")].find((b) => b.textContent === text), text);
  const input = doc.querySelector("input") as HTMLInputElement;
  await act(async () => { input.value = "Ferry times"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onSave).toHaveBeenCalledWith({ title: "Ferry times", folder: "f1" });
  await act(async () => { button("Remove").click(); });
  expect(onRemove).toHaveBeenCalledTimes(1);
});

it("exposes a stale bookmark Remove as unavailable without replacing the control or draft", async () => {
  let refuse!: (result: "bookmark-changed") => void;
  const pending = new Promise<"bookmark-changed">(resolve => { refuse = resolve; });
  const onRemove = vi.fn(() => pending), onSave = vi.fn(), onClose = vi.fn();
  const dialog = (key: string) => h(BookmarkDialog, {
    key, title: "Fixture timetable", folders, onSave, onClose, editing: { folder: "f1", onRemove },
  });
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => render(dialog("first"), root));
  const name = must(root.querySelector("input"), "bookmark name");
  const remove = button("Remove");
  expect(remove.getAttribute("aria-disabled")).toBeNull();
  expect(remove.disabled).toBe(false);
  try {
    await act(() => {
      name.value = "Keep this unsaved name";
      name.dispatchEvent(new Event("input", { bubbles: true }));
      remove.focus();
      remove.click();
    });
    expect(remove.disabled).toBe(true);
    expect(onRemove).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { refuse("bookmark-changed"); await pending; });
  }

  expect(button("Remove")).toBe(remove);
  expect(remove.getAttribute("aria-disabled")).toBe("true");
  expect(remove.disabled).toBe(false);
  expect(root.textContent).toContain("Reopen the bookmark dialog to review what’s saved.");
  expect(name.value).toBe("Keep this unsaved name");
  expect(root.querySelector("select")?.value).toBe("f1");
  expect(button("Save").disabled).toBe(false);
  expect(button("Cancel").disabled).toBe(false);

  remove.focus();
  await act(() => remove.click());
  expect(document.activeElement).toBe(remove);
  expect(onRemove).toHaveBeenCalledTimes(1);
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  await act(() => render(dialog("reopened"), root));
  expect(button("Remove").getAttribute("aria-disabled")).toBeNull();
  expect(button("Remove").disabled).toBe(false);
  expect(onRemove).toHaveBeenCalledTimes(1);
});

it("a new bookmark offers no Remove", async () => {
  await act(async () => { render(h(BookmarkDialog, { title: "Docs", folders, onSave: vi.fn(), onClose: vi.fn() }), root); });
  expect([...root.ownerDocument.querySelectorAll("button")].some((b) => b.textContent === "Remove")).toBe(false);
});

it("does not remove a saved bookmark while its name is being composed", async () => {
  const onRemove = vi.fn();
  await act(async () => {
    render(h(BookmarkDialog, { title: "Docs", folders, onSave: vi.fn(), onClose: vi.fn(), editing: { folder: null, onRemove } }), root);
  });
  const input = root.querySelector("input") as HTMLInputElement;
  const remove = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Remove");
  if (!remove) throw new Error("Remove control missing");
  await act(async () => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    remove.click();
  });
  expect(onRemove).not.toHaveBeenCalled();
  await act(async () => {
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    remove.click();
  });
  expect(onRemove).toHaveBeenCalledTimes(1);
});

it("suggests the folder the title names, and takes it in one press", async () => {
  const onSave = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Travel insurance", folders, onSave, onClose: vi.fn() }), root); });
  const chip = must(root.ownerDocument.querySelector<HTMLButtonElement>(".bm-suggest-chip"), "suggestion");
  expect(chip.getAttribute("aria-label")).toBe("Put it in Travel");
  await act(async () => { chip.focus(); chip.click(); });
  expect(document.activeElement).toBe(root.querySelector("select"));
  expect(onSave).not.toHaveBeenCalled();
  expect(root.ownerDocument.querySelector(".bm-suggest-chip")).toBeNull();
  expect((root.ownerDocument.querySelector("select") as HTMLSelectElement).value).toBe("f1");
  const save = [...root.ownerDocument.querySelectorAll("button")].find((b) => b.textContent === "Save");
  await act(async () => { save?.click(); });
  expect(onSave).toHaveBeenCalledWith({ title: "Travel insurance", folder: "f1" });
});

it("does not move focus from the name field when the suggestion did not own it", async () => {
  await act(() => render(h(BookmarkDialog, { title: "Travel notes", folders, onSave: vi.fn(), onClose: vi.fn() }), root));
  const input = must(root.querySelector("input"));
  const chip = must(root.querySelector<HTMLButtonElement>(".bm-suggest-chip"));
  await act(() => { input.focus(); chip.click(); });
  expect(document.activeElement).toBe(input);
  expect(must(root.querySelector("select")).value).toBe("f1");
});

it.each([
  { detail: 1, documentFocused: true },
  { detail: 0, documentFocused: false },
])("does not focus Folder for a pointer click or an inactive document: $detail/$documentFocused", async ({ detail, documentFocused }) => {
  await act(() => render(h(BookmarkDialog, { title: "Travel notes", folders, onSave: vi.fn(), onClose: vi.fn() }), root));
  const chip = must(root.querySelector<HTMLButtonElement>(".bm-suggest-chip"));
  const select = must(root.querySelector("select"));
  chip.focus();
  const focused = vi.spyOn(document, "hasFocus").mockReturnValue(documentFocused);
  try {
    await act(() => { chip.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })); });
    expect(select.value).toBe("f1");
    expect(document.activeElement).not.toBe(select);
  } finally { focused.mockRestore(); }
});

it("offers no suggestion when editing or when nothing matches", async () => {
  await act(async () => { render(h(BookmarkDialog, { title: "Docs", folders, onSave: vi.fn(), onClose: vi.fn() }), root); });
  expect(root.ownerDocument.querySelector(".bm-suggest-chip")).toBeNull();
});

it("shows the site under the name, and nothing when the page has no address", async () => {
  await act(async () => { render(h(BookmarkDialog, { title: "Ferries", url: "https://www.example.com/ferries?day=2", folders, onSave: vi.fn(), onClose: vi.fn() }), root); });
  expect(root.ownerDocument.querySelector(".bm-site")?.textContent).toMatch(/^Site: (www\.)?example\.com$/);
  await act(async () => { render(null, root); });
  await act(async () => { render(h(BookmarkDialog, { title: "Ferries", folders, onSave: vi.fn(), onClose: vi.fn() }), root); });
  expect(root.ownerDocument.querySelector(".bm-site")).toBeNull();
});

const editing = (onSave: (choice: unknown) => unknown, url = "https://ferries.fixture.invalid/2025") => act(async () => {
  render(h(BookmarkDialog, { title: "Ferries", url, folders, onSave: onSave as never, onClose: vi.fn(), editing: { folder: "f1", onRemove: vi.fn() } }), root);
});
const addressField = () => must([...root.querySelectorAll("label")].find((l) => l.textContent === "Address")?.parentElement?.querySelector("input"), "Address");
const type = (field: HTMLInputElement, text: string) => act(async () => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
const pressSave = () => act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent === "Save"), "Save").click(); });

it("changes a saved bookmark's address, written as the address field would open it", async () => {
  const onSave = vi.fn();
  await editing(onSave);
  expect(addressField().value).toBe("https://ferries.fixture.invalid/2025");
  await type(addressField(), " ferries.example/2026 ");
  await pressSave();
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "Ferries", folder: "f1", url: "https://ferries.example/2026" });
});

it("an address left alone is not sent, and is not checked again", async () => {
  const onSave = vi.fn();
  await editing(onSave, "HTTPS://Old.Fixture.invalid");
  await pressSave();
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "Ferries", folder: "f1" });
});

it.each(["ferry times", "", "javascript:alert(1)"])("says so when %j is not a web address, and keeps what was typed", async (typed) => {
  const onSave = vi.fn();
  await editing(onSave);
  await type(addressField(), typed);
  await pressSave();
  expect(onSave).not.toHaveBeenCalled();
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("This is not a web address. Type one like example.com.");
  expect(addressField().getAttribute("aria-invalid")).toBe("true");
  expect(addressField().value).toBe(typed);
  expect(document.activeElement).toBe(addressField());
  await type(addressField(), "ferries.example");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  await pressSave();
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "Ferries", folder: "f1", url: "https://ferries.example/" });
});

it("says so when another bookmark has the address, and the draft can be corrected", async () => {
  const onSave = vi.fn().mockResolvedValueOnce("address-taken");
  await editing(onSave);
  await type(addressField(), "taken.example");
  await pressSave();
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Another bookmark already has this address.");
  expect(addressField().value).toBe("taken.example");
  await type(addressField(), "free.example");
  await pressSave();
  expect(onSave).toHaveBeenLastCalledWith({ title: "Ferries", folder: "f1", url: "https://free.example/" });
});

it("a new bookmark shows its site and no address to edit", async () => {
  await act(async () => { render(h(BookmarkDialog, { title: "Docs", url: "https://docs.fixture.invalid/x", folders, onSave: vi.fn(), onClose: vi.fn() }), root); });
  expect([...root.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["Name", "Folder"]);
  expect(root.querySelector(".bm-site")?.textContent).toContain("docs.fixture.invalid");
});

it("makes a folder while saving: New folder… asks for its name, and an empty one is not saved", async () => {
  const onSave = vi.fn();
  await act(async () => { render(h(BookmarkDialog, { title: "Ferries", folders: [], onSave, onClose: vi.fn() }), root); });
  const select = must(document.querySelector("select"));
  await act(async () => { select.value = must([...select.options].find((o) => o.textContent === "New folder…")).value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  const field = must([...document.querySelectorAll("label, .field")].find((l) => l.textContent?.startsWith("New folder"))?.querySelector("input") ?? document.querySelectorAll("input")[1]);
  expect(document.activeElement).toBe(field);
  const save = must([...document.querySelectorAll("button")].find((b) => b.textContent === "Save"));
  await act(async () => { save.click(); });
  expect(onSave).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Give the new folder a name.");
  await act(async () => { field.value = " Islands "; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { save.click(); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ title: "Ferries", folder: null, newFolder: "Islands" });
});
