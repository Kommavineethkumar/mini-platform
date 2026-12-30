// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { CLIPBOARD_CLEAR_MS, clearCopied, copyText } from "../src/clipboard";

afterEach(() => {
  clearCopied();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("uses the clipboard API when it is allowed", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  expect(await copyText("123456")).toBe(true);
  expect(writeText).toHaveBeenCalledWith("123456");
});

it("falls back to a selection copy when the sandbox refuses the clipboard API", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("blocked")) } });
  const exec = vi.fn().mockReturnValue(true);
  (document as unknown as { execCommand: unknown }).execCommand = exec;
  expect(await copyText("123456")).toBe(true);
  expect(exec).toHaveBeenCalledWith("copy");
  expect(document.querySelector("textarea")).toBeNull();
});

it("reports failure when neither way works", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("blocked")) } });
  (document as unknown as { execCommand: unknown }).execCommand = vi.fn().mockReturnValue(false);
  expect(await copyText("x")).toBe(false);
});

it("clears the clipboard once, a minute after a copy", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await copyText("123456");
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS - 1);
  expect(writeText).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(writeText).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenLastCalledWith("");
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  expect(writeText).toHaveBeenCalledTimes(2);
});

it("restarts the wait when a second copy follows", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await copyText("one");
  await vi.advanceTimersByTimeAsync(40_000);
  await copyText("two");
  await vi.advanceTimersByTimeAsync(40_000);
  expect(writeText).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(writeText).toHaveBeenCalledTimes(3);
  expect(writeText).toHaveBeenLastCalledWith("");
});

it("clears at once when asked, and only if a copy is waiting", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  clearCopied();
  expect(writeText).not.toHaveBeenCalled();
  await copyText("123456");
  clearCopied();
  expect(writeText).toHaveBeenLastCalledWith("");
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  expect(writeText).toHaveBeenCalledTimes(2);
});

it("clears through the selection fallback when the API refuses", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("blocked")) } });
  const exec = vi.fn().mockReturnValue(true);
  (document as unknown as { execCommand: unknown }).execCommand = exec;
  const values: string[] = [];
  exec.mockImplementation(() => { values.push(document.querySelector("textarea")?.value ?? "?"); return true; });
  await copyText("123456");
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  expect(values).toEqual(["123456", ""]);
});

const clip = (state: string | null, holds = { text: "" }) => {
  const writeText = vi.fn(async (text: string) => { holds.text = text; });
  vi.stubGlobal("navigator", { clipboard: { writeText, readText: async () => holds.text }, ...(state ? { permissions: { query: async () => ({ state }) } } : {}) });
  return { writeText, holds };
};

it("leaves alone what was copied elsewhere since, where the clipboard may be read", async () => {
  vi.useFakeTimers();
  const { writeText, holds } = clip("granted");
  await copyText("123456");
  holds.text = "a page of notes";
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  expect([holds.text, writeText.mock.calls.length]).toEqual(["a page of notes", 1]);
  await copyText("123456");
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  expect(holds.text).toBe("");
});

it("clears a refused clearing at the next press or return, since a window that is not in front may not write", async () => {
  vi.useFakeTimers();
  const { writeText, holds } = clip(null);
  (document as unknown as { execCommand: unknown }).execCommand = vi.fn().mockReturnValue(false);
  await copyText("123456");
  writeText.mockRejectedValue(new Error("Document is not focused."));
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  expect(holds.text).toBe("123456");
  writeText.mockImplementation(async (text: string) => { holds.text = text; });
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(holds.text).toBe("");
  const n = writeText.mock.calls.length;
  window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("pointerdown"));
  await vi.advanceTimersByTimeAsync(0);
  expect(writeText.mock.calls.length).toBe(n);
});

it("does not clear a newer copy at the return", async () => {
  vi.useFakeTimers();
  const { writeText, holds } = clip(null);
  (document as unknown as { execCommand: unknown }).execCommand = vi.fn().mockReturnValue(false);
  await copyText("one");
  writeText.mockRejectedValueOnce(new Error("Document is not focused."));
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  await copyText("two");
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(holds.text).toBe("two");
});

it("leaves no copy of the secret on the page when the old way throws", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("blocked")) } });
  (document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => { throw new Error("no"); });
  expect(await copyText("123456")).toBe(false);
  expect(document.querySelector("textarea")).toBeNull();
});

it("clears in a window that may read the clipboard but has no way to", async () => {
  vi.useFakeTimers();
  const { writeText, holds } = clip("granted");
  vi.stubGlobal("navigator", { clipboard: { writeText }, permissions: { query: async () => ({ state: "granted" }) } });
  await copyText("123456");
  await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
  expect(holds.text).toBe("");
});
