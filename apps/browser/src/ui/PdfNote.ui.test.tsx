// The line above a PDF, and the rows in the right-click menu and the band's menu.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { toolbarMenu, type ToolbarInput } from "../core/toolbar";

const PDF = "https://example.org/tides.pdf";
const pages = signal<Record<string, unknown>>({ a: { wvId: "wv1", loadCompletion: 1 } });
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const openView = vi.fn();
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(), control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("../state", () => ({ tabs, settings: { value: {} } }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "w" }, actions: { list: async () => [{ id: "x", appId: "dev.mini.reader" }] }, ui: { openView }, on: vi.fn() }, isVisible: () => true }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../orgPolicy", () => ({ blockFor: () => null }));
vi.mock("../tabActions", () => ({ copyText: vi.fn(), openTab: vi.fn(), splitTab: vi.fn() }));
vi.mock("../shell", () => ({ postShell: vi.fn() }));
vi.mock("../siteLayoutLive", () => ({ editSite: vi.fn(), revertSite: vi.fn(), siteEditCount: () => 0 }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", { role: "menu" }, children) }));
const { PageContextMenu } = await import("./PageContextMenu");
const { PdfNote } = await import("./PdfNote");
const { capturePageActionSource } = await import("../integrations");
const { lookForReader, resetOpenPdf } = await import("../openPdf");

let root: HTMLDivElement;
const front = (over = {}) => { const t = { id: "a", url: PDF, title: "Tides", private: false, agent: false, ...over }; tabs.value = { activeId: "a", tabs: [t] }; return t; };
beforeEach(async () => { root = document.createElement("div"); document.body.append(root); openView.mockReset(); resetOpenPdf(); front(); await lookForReader(0); });
afterEach(() => { render(null, root); root.remove(); });
const labels = () => [...root.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() ?? "");
const press = (label: string) => act(async () => { [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === label)?.click(); await Promise.resolve(); });
const menu = async (linkUrl?: string) => {
  const source = capturePageActionSource("a") as NonNullable<ReturnType<typeof capturePageActionSource>>;
  await act(async () => { render(h(PageContextMenu, { menu: { tabId: "a", source, x: 1, y: 1, pageX: 1, pageY: 1, hit: linkUrl ? { linkUrl } : {} }, onClose: vi.fn() }), root); });
};

it("one line, one press, and it can be put away", async () => {
  const t = front();
  await act(async () => { render(h(PdfNote, { tab: t as never }), root); });
  expect(root.textContent).toContain("This page is a PDF.");
  expect(labels()).toEqual(["Open in Reader", "Dismiss"]);
  await press("Dismiss");
  expect(root.textContent).toBe("");
  expect(openView).not.toHaveBeenCalled();
});

it("the right-click menu offers the page that is a PDF, or the PDF behind the link, never both", async () => {
  await menu();
  expect(labels()).toContain("Open in Reader");
  await menu("https://example.org/other.pdf");
  expect(labels().filter((l) => l.includes("Reader"))).toEqual(["Open PDF in Reader"]);
  await press("Open PDF in Reader");
  await vi.waitFor(() => { expect(openView).toHaveBeenCalledTimes(1); });
  expect(openView.mock.calls[0]?.[0].params.web.url).toBe("https://example.org/other.pdf");
});

it("a private tab has none of it", async () => {
  const t = front({ private: true });
  await menu("https://example.org/other.pdf");
  expect(labels().some((l) => l.includes("Reader"))).toBe(false);
  await act(async () => { render(h(PdfNote, { tab: t as never }), root); });
  expect(root.textContent).toBe("");
});

it("the band's menu has the row only for a PDF", () => {
  const input = { url: PDF, title: "A", isPrivate: false, agentHeld: false, agentDriving: false, web: true, loading: false, engineName: "Built-in", tabCount: 1, bookmarked: false, reader: "off", zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 0, inspectable: false, standalone: false, canShare: true, walkthroughOn: false, canSnooze: true, snoozed: [], hasPrivateTabs: false, hosted: true, hostedTabs: false } as ToolbarInput;
  expect(toolbarMenu({ ...input, openPdf: true }).filter((m) => m.label === "Open in Reader")).toHaveLength(1);
  expect(toolbarMenu(input).some((m) => m.label === "Open in Reader")).toBe(false);
});
