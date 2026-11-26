// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { copyText } from "../src/clipboard";

afterEach(() => vi.restoreAllMocks());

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
