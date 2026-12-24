// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copyText } from "./copyText";

let copied: string[] = [], allowed = true;
const put = vi.fn(async (_: string) => {});
beforeEach(() => {
  copied = []; allowed = true; put.mockReset();
  vi.stubGlobal("navigator", { clipboard: { writeText: put } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: () => { copied.push((document.activeElement as HTMLTextAreaElement).value); return allowed; } });
});
afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(document, "execCommand"); document.body.innerHTML = ""; });

it("uses the Clipboard API where the frame may", async () => {
  expect(await copyText("a")).toBe(true);
  expect(put).toHaveBeenCalledWith("a");
  expect(copied).toEqual([]);
});

it("copies a selection where it may not, inside the dialog that has the focus, and gives the focus back", async () => {
  put.mockRejectedValue(new Error("not allowed"));
  document.body.innerHTML = '<div role="dialog"><button>Copy</button></div>';
  const button = document.querySelector("button") as HTMLElement, dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  button.focus();
  const added = vi.spyOn(dialog, "append");
  expect(await copyText("two\nlines")).toBe(true);
  expect(copied).toEqual(["two\nlines"]);
  expect(added).toHaveBeenCalledTimes(1);
  expect(document.querySelector("textarea")).toBeNull();
  expect(document.activeElement).toBe(button);
});

it("says so when neither way works", async () => {
  put.mockRejectedValue(new Error("not allowed"));
  allowed = false;
  expect(await copyText("a")).toBe(false);
  Object.defineProperty(document, "execCommand", { configurable: true, value: () => { throw new Error("no"); } });
  expect(await copyText("a")).toBe(false);
  expect(document.querySelector("textarea")).toBeNull();
});

it("does nothing more once the copy is not wanted", async () => {
  expect(await copyText("a", () => false)).toBe(false);
  expect(put).not.toHaveBeenCalled();
  let on = true;
  put.mockImplementation(async () => { on = false; throw new Error("not allowed"); });
  expect(await copyText("a", () => on)).toBe(false);
  expect(copied).toEqual([]);
});
