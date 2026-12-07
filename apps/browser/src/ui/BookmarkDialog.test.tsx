import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));

const { BookmarkDialog, bookmarkedToast } = await import("./BookmarkDialog");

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
