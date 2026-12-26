import { afterEach, expect, it, vi } from "vitest";
import { copyRich } from "./clipboardRich";
const doc = document as unknown as { execCommand?: unknown };
const had = doc.execCommand;
afterEach(() => { doc.execCommand = had; vi.restoreAllMocks(); document.body.innerHTML = ""; });

it("puts the plain and the rich text on the clipboard together, and keeps what was selected", async () => {
  document.body.innerHTML = "<p>kept selection</p>";
  const s = document.getSelection() as Selection;
  s.selectAllChildren(document.querySelector("p") as Element);
  const got: Record<string, string> = {};
  doc.execCommand = () => {
    const e = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { setData: (t: string, v: string) => { got[t] = v; } } });
    document.dispatchEvent(e);
    return true;
  };
  expect(await copyRich({ text: "> a", html: "<blockquote>a</blockquote>" })).toBe(true);
  expect(got).toEqual({ "text/plain": "> a", "text/html": "<blockquote>a</blockquote>" });
  expect(document.querySelector("textarea")).toBeNull();
  expect(document.getSelection()?.toString()).toBe("kept selection");
});

it("falls back to the plain text alone, and copies nothing once the page changed", async () => {
  doc.execCommand = undefined;
  vi.stubGlobal("ClipboardItem", undefined);
  const write = vi.fn(async (_t: string) => {});
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText: write } as unknown as Clipboard);
  expect(await copyRich({ text: "> a", html: "<b>a</b>" })).toBe(true);
  expect(write).toHaveBeenCalledExactlyOnceWith("> a");
  expect(await copyRich({ text: "> b", html: "" }, () => false)).toBe(false);
  expect(write).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});
