// Pins as places from the page (design hub sidebar.html#places: "Scroll the page, click a paragraph, press Pin this place"):
// with Gravity on, the page's right-click menu offers the place steps for the tab it was opened on, and a press runs only
// that step. With the lab off, or on a private tab, the menu is as it was.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const pages = signal<unknown>({ a: { canBack: true, canForward: false } });
const tabs = signal<unknown>({ activeId: "a", tabs: [] });
const press = vi.fn(async () => {});
const pagePlace = vi.fn(async () => ({ press }));
const isCurrentPageActionSource = vi.fn(() => true);
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(), control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("../state", () => ({ tabs, settings: { value: {} } }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", {}, children) }));
vi.mock("./PageActions", () => ({ PageActions: () => null }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../tabActions", () => ({ copyText: vi.fn(), openTab: vi.fn(), splitTab: vi.fn() }));
vi.mock("../integrations", () => ({ isCurrentPageActionSource, pageActionChanged: "changed" }));
vi.mock("../agentReadPages", async (real) => ({ ...(await real<typeof import("../agentReadPages")>()), loadReadPages: vi.fn(async () => {}) }));
vi.mock("../pagePlaceRun", () => ({ pagePlace }));
const { gravityOn } = await import("../gravity");
const { PageContextMenu } = await import("./PageContextMenu");

let root: HTMLDivElement;
const BULK = { id: "a", url: "https://docs.example/bulk", title: "Bulk API", pinned: false, private: false, agent: false, group: null, lastActive: 1 };
const menu = (selectionText = "") => ({ tabId: "a", source: {} as never, x: 0, y: 0, pageX: 140, pageY: 320, hit: { selectionText } as never });
const labels = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
const show = (m = menu()) => act(async () => render(h(PageContextMenu, { menu: m, onClose: vi.fn() }), root));

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  press.mockClear();
  pagePlace.mockReset().mockResolvedValue({ press });
  isCurrentPageActionSource.mockReset().mockReturnValue(true);
  gravityOn.value = true;
  tabs.value = { activeId: "a", tabs: [{ ...BULK }] };
});
afterEach(() => { render(null, root); root.remove(); gravityOn.value = false; });

it("offers Pin this place with the selected words, and a press runs that step for that tab, where the person pointed", async () => {
  await show(menu("Every line must end with a newline"));
  const pin = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Pin this place with the selection") as HTMLButtonElement;
  expect(pin).toBeTruthy();
  await act(async () => { pin.click(); });
  await vi.waitFor(() => expect(press).toHaveBeenCalledExactlyOnceWith("a", "pin", { x: 140, y: 320 }));
});

it("does not pin the replacement page if navigation wins while Pin loads", async () => {
  let ready = () => {};
  pagePlace.mockReturnValueOnce(new Promise(resolve => { ready = () => resolve({ press }); }));
  await show();
  const pin = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Pin this place");
  if (!pin) throw new Error("Missing Pin this place");
  try {
    await act(() => { pin.click(); });
    expect(pagePlace).toHaveBeenCalledOnce();
    isCurrentPageActionSource.mockReturnValue(false);
    await act(async () => ready());
    expect(press).not.toHaveBeenCalled();
  } finally { ready(); }
});

it("on a pinned place with a spot: Pin this place too and Move your spot here", async () => {
  tabs.value = { activeId: "a", tabs: [{ ...BULK, pinned: true, home: { url: BULK.url, title: "Bulk API", spot: { x: 0, y: 10, at: 1 } } }] };
  await show();
  expect(labels()).toEqual(expect.arrayContaining(["Pin this place too", "Move your spot here"]));
  expect(labels()).not.toContain("Pin this place");
});

it("away from the place: Back to it, or Pin this page instead", async () => {
  tabs.value = { activeId: "a", tabs: [{ ...BULK, url: "https://docs.example/refresh", pinned: true, home: { url: BULK.url, title: "Bulk API" } }] };
  await show();
  expect(labels()).toEqual(expect.arrayContaining(["Back to Bulk API", "Pin this page instead"]));
});

it("with Gravity off, or on a private tab, the menu has no place steps", async () => {
  gravityOn.value = false;
  await show();
  expect(labels().some((l) => l.startsWith("Pin this"))).toBe(false);
  gravityOn.value = true;
  tabs.value = { activeId: "a", tabs: [{ ...BULK, private: true }] };
  await show({ ...menu() });
  expect(labels().some((l) => l.startsWith("Pin this"))).toBe(false);
  expect(press).not.toHaveBeenCalled();
});

it("reports the clipboard failure instead of silently leaving the old clipboard content", async () => {
  const { copyText } = await import("../tabActions");
  const { quietToast } = await import("../live");
  vi.mocked(copyText).mockResolvedValueOnce(false);
  await show(menu("Documentation excerpt"));
  const copy = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Copy")!;
  await act(async () => { copy.click(); });
  expect(quietToast).toHaveBeenCalledWith("Browser could not copy to the clipboard.");
  expect(copyText).toHaveBeenCalledWith("Documentation excerpt", expect.any(Function));
});

it("offers a live card from the part under the pointer only when live cards are on, and starts it there", async () => {
  const onLiveCard = vi.fn(), label = "Make a live card from this…";
  await show();
  expect(labels()).not.toContain(label);
  await act(async () => render(h(PageContextMenu, { menu: menu(), onClose: vi.fn(), onLiveCard }), root));
  const row = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  await act(async () => { row?.click(); });
  await vi.waitFor(() => expect(onLiveCard).toHaveBeenCalledExactlyOnceWith({ x: 140, y: 320 }));
});

it("offers to watch the part under the pointer behind More, and starts it there", async () => {
  const onWatchPart = vi.fn(), label = "Watch this part of the page…";
  const press = (l: string) => act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === l)?.click(); });
  await act(async () => render(h(PageContextMenu, { menu: menu(), onClose: vi.fn(), onWatchPart }), root));
  expect(labels()).not.toContain(label);
  await press("More…"); await press(label);
  await vi.waitFor(() => expect(onWatchPart).toHaveBeenCalledExactlyOnceWith({ x: 140, y: 320 }));
});
