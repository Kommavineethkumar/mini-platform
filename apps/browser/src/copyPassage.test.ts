import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
const tabs = signal<{ tabs: Record<string, unknown>[] }>({ tabs: [] });
let same = true;
const read = vi.fn(async () => "picked on the page");
const copyRich = vi.fn(async (_r: { text: string }, _c?: () => boolean) => true), copyAndToast = vi.fn(async (..._a: unknown[]) => true), toast = vi.fn(), quietToast = vi.fn();
vi.mock("./state", () => ({ tabs }));
vi.mock("./integrations", () => ({ capturePageActionSource: (tabId: string) => ({ tabId }), isCurrentPageActionSource: () => same, pageActionChanged: "changed", readPageSelection: read }));
vi.mock("./clipboardRich", () => ({ copyRich }));
vi.mock("./tabActions", () => ({ copyAndToast }));
vi.mock("./live", () => ({ quietToast }));
vi.mock("./mini", () => ({ mini: { ui: { toast, toastError: vi.fn() } } }));
const { copyPassage } = await import("./copyPassage");
beforeEach(() => { vi.clearAllMocks(); same = true; tabs.value = { tabs: [{ id: "t", url: "https://a.example/p", title: "A" }] }; });

it("copies the words with their page, given or read from the page on the press", async () => {
  expect(await copyPassage("t", "source", "Given")).toBe(true);
  expect(read).not.toHaveBeenCalled();
  expect(copyRich.mock.calls[0]?.[0].text).toBe("> Given\n\n> — Source: [A](https://a.example/p)");
  await copyPassage("t", "source");
  expect(copyRich.mock.calls[1]?.[0].text).toContain("> picked on the page");
});

it("copies a link that points at the words", async () => {
  await copyPassage("t", "link", "Given words");
  expect(copyAndToast.mock.calls[0]?.[0]).toBe("https://a.example/p#:~:text=Given%20words");
});

it("copies nothing with no words, for a page that is not on the web, or once the page changed", async () => {
  expect(await copyPassage("t", "source", "  ")).toBe(false);
  tabs.value = { tabs: [{ id: "t", url: "mini://history", title: "History" }] };
  expect(await copyPassage("t", "link", "x")).toBe(false);
  read.mockImplementationOnce(async () => { same = false; return "words of the last page"; });
  expect(await copyPassage("t", "source")).toBe(false);
  expect(quietToast).toHaveBeenLastCalledWith("changed");
  expect(copyRich).not.toHaveBeenCalled();
  expect(copyAndToast).not.toHaveBeenCalled();
});
