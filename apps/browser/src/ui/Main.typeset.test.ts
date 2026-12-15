// Typeset Reader (Labs): with the Browser's switch on, Reader reads the article for typesetting and shows the typeset page;
// with it off, Reader reads and shows the article exactly as before.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { activeTab, boot, dispatch, settings } from "../state";
import { ensurePage, fetchArticle, findIn, pages } from "../pages";
import { mini } from "../mini";
import { KV } from "../core/types";
import { DEFAULT_READER } from "./Reader";

vi.mock("../pages", async (orig) => ({ ...await orig<typeof import("../pages")>(), fetchArticle: vi.fn(), findIn: vi.fn(async () => ({ found: false, count: 0 })) }));

const A = "https://typeset-fixture.invalid/essay";
const article = {
  url: A, title: "On the measure", text: "", byline: "", siteName: "", words: 500, minutes: 2, typeset: true as const, lang: "en",
  notes: [{ id: "n1", label: "1", text: "Bringhurst, 1992.", kind: "footnote" as const }],
  blocks: [{ t: "p" as const, text: "A line of sixty-six characters is widely regarded as ideal.", refs: [{ at: 10, note: "n1" }] }, { t: "p" as const, text: "More words." }],
};
let root: HTMLElement;
let tabId: string;
let sequence = 0;
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
// Reader mode waits under More… at rest; the bar only shows "Leave reader mode" while Reader is on.
const moreRow = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find((el) => el.textContent?.includes(text));
const startReader = async () => {
  await act(async () => { root.querySelector<HTMLButtonElement>('.br-bar button[aria-label="More"]')?.click(); });
  await act(async () => { moreRow("More…")?.click(); });
  const row = moreRow("Reader mode");
  expect(row, "Reader mode row").toBeTruthy();
  expect(row?.disabled, "Reader mode row").toBe(false);
  await act(async () => { row?.click(); });
};
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

beforeEach(async () => {
  vi.mocked(fetchArticle).mockReset();
  await init(); await boot({ wipePrivate: false });
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); });
  tabId = `typeset-test-${++sequence}`;
  await act(async () => { await dispatch({ type: "open", id: tabId, url: A, private: false, agent: false, activate: true, now: Date.now() }); });
  const tab = activeTab.peek();
  if (tab?.id !== tabId) throw new Error("Expected the new Reader tab to be active");
  await act(async () => { await ensurePage(tab); });
  await act(async () => { pages.value = { ...pages.peek(), [tabId]: { ...pages.peek()[tabId], loading: false, loadStart: 10 } }; });
});
afterEach(() => { render(null, root); root.remove(); settings.value = { ...settings.peek(), labsTypeset: false, labsZoom: false }; vi.restoreAllMocks(); });

it("reads the article for typesetting and shows the typeset page with its notes in the margin", async () => {
  settings.value = { ...settings.peek(), labsTypeset: true };
  vi.mocked(fetchArticle).mockResolvedValueOnce(article);
  await startReader();
  expect(fetchArticle).toHaveBeenCalledWith(tabId, { typeset: true });
  await vi.waitFor(() => expect(root.querySelector(".reader.typeset")).not.toBeNull());
  expect(root.querySelector(".ts-side")?.textContent).toContain("Bringhurst, 1992.");
  expect(root.querySelector(".reader-in")).toBeNull();
});

it("leaves Reader as it was with the switch off", async () => {
  vi.mocked(fetchArticle).mockResolvedValueOnce({ ...article, typeset: undefined, notes: undefined });
  await startReader();
  expect(fetchArticle).toHaveBeenCalledWith(tabId);
  await vi.waitFor(() => expect(root.querySelector(".reader-in")).not.toBeNull());
  expect(root.querySelector(".reader.typeset")).toBeNull();
});

it("scales the typeset page with the tab's zoom, as Cmd + does", async () => {
  settings.value = { ...settings.peek(), labsTypeset: true };
  vi.mocked(fetchArticle).mockResolvedValueOnce(article);
  await startReader();
  await vi.waitFor(() => expect(root.querySelector(".reader.typeset")).not.toBeNull());
  const base = () => must(root.querySelector<HTMLElement>(".reader.typeset"), "typeset page").style.getPropertyValue("--ts-base");
  expect(base()).toBe("19px");
  await act(async () => { await dispatch({ type: "update", id: tabId, patch: { zoom: 1.5 } }); });
  await vi.waitFor(() => expect(base()).toBe("28.5px"));
  await act(async () => { await dispatch({ type: "update", id: tabId, patch: { zoom: 1 } }); });
  await vi.waitFor(() => expect(base()).toBe("19px"));
});

it("gives the typeset page Pinch to shorten when that switch is on too", async () => {
  settings.value = { ...settings.peek(), labsTypeset: true, labsZoom: true };
  vi.mocked(fetchArticle).mockResolvedValueOnce(article);
  await startReader();
  await vi.waitFor(() => expect(root.querySelector(".reader.typeset")).not.toBeNull());
  expect(root.querySelector(".reader.typeset .ts-zoom")).not.toBeNull();
  settings.value = { ...settings.peek(), labsZoom: false };
  await vi.waitFor(() => expect(root.querySelector(".reader.typeset .ts-zoom")).toBeNull());
});

it("reads the open article again when the switch flips, in the tab in view", async () => {
  vi.mocked(fetchArticle).mockResolvedValueOnce({ ...article, typeset: undefined, notes: undefined });
  await startReader();
  await vi.waitFor(() => expect(root.querySelector(".reader-in")).not.toBeNull());
  vi.mocked(fetchArticle).mockResolvedValueOnce(article);
  await act(async () => { settings.value = { ...settings.peek(), labsTypeset: true }; });
  await vi.waitFor(() => expect(root.querySelector(".reader.typeset .ts-side")).not.toBeNull());
  expect(fetchArticle).toHaveBeenLastCalledWith(tabId, { typeset: true });
  vi.mocked(fetchArticle).mockResolvedValueOnce({ ...article, typeset: undefined, notes: undefined });
  await act(async () => { settings.value = { ...settings.peek(), labsTypeset: false }; });
  await vi.waitFor(() => expect(root.querySelector(".reader-in")).not.toBeNull());
  expect(root.querySelector(".reader.typeset")).toBeNull();
});

it("finds in the typeset article shown, not the page behind it", async () => {
  settings.value = { ...settings.peek(), labsTypeset: true };
  vi.mocked(fetchArticle).mockResolvedValueOnce(article);
  await startReader();
  await vi.waitFor(() => expect(root.querySelector(".reader.typeset")).not.toBeNull());
  vi.mocked(findIn).mockClear();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true })); });
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'), "find field");
  await act(async () => { field.value = "Characters"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 220)); });
  expect(root.querySelector(".find-count")?.textContent).toBe("1 of 1");
  expect(vi.mocked(findIn).mock.calls.filter((c) => c[1] === "Characters")).toEqual([]);
  await act(async () => { must(root.querySelector<HTMLButtonElement>('[aria-label="Close find"]'), "Close find").click(); });
  expect(root.querySelector('input[aria-label="Find in page"]')).toBeNull();
});

it("opens the typeset article as pages when this device was last left on pages", async () => {
  render(null, root);
  await mini.kv.set(KV.readerPrefs, { ...DEFAULT_READER, paged: true });
  await act(async () => { render(h(Main, {}), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  settings.value = { ...settings.peek(), labsTypeset: true };
  vi.mocked(fetchArticle).mockResolvedValueOnce(article);
  await startReader();
  await vi.waitFor(() => expect(root.querySelector(".reader.typeset.paged .ts-pager")).not.toBeNull());
  await mini.kv.set(KV.readerPrefs, DEFAULT_READER);
});

it.each([false, true])("keeps the Find query while Escape belongs to the page number field (composing: %s)", async (composing) => {
  // The fixture does not lay out CSS columns; give the reader measured dimensions so the page-number input is enabled.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".reader.typeset") ? 750 : 0; });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".reader.typeset") ? 600 : 0; });
  render(null, root);
  await mini.kv.set(KV.readerPrefs, { ...DEFAULT_READER, paged: true });
  try {
    await act(async () => { render(h(Main, {}), root); });
    settings.value = { ...settings.peek(), labsTypeset: true };
    vi.mocked(fetchArticle).mockResolvedValueOnce(article);
    await startReader();
    const jumpInput = () => must(root.querySelector<HTMLInputElement>(".ts-jump"), "page-number field");
    const findInput = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]');
    await vi.waitFor(() => expect(jumpInput().disabled).toBe(false));

    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true })); });
    const find = must(findInput(), "find field");
    await act(() => {
      find.value = "Characters";
      find.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(root.querySelector(".find-count")?.textContent).toBe("1 of 1"));

    const jump = jumpInput();
    const page = jump.placeholder;
    const escapeKey = (repeat = false) => new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, repeat });
    jump.focus();
    await act(() => {
      if (composing) jump.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      jump.value = "1.5";
      jump.dispatchEvent(new Event("input", { bubbles: true }));
      if (!composing) jump.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    if (!composing) expect(jump.getAttribute("aria-invalid")).toBe("true");
    const owned = escapeKey(); // A renderer may omit isComposing even after compositionstart.
    await act(() => { jump.dispatchEvent(owned); });
    expect(findInput()).toBe(find);
    expect(find.value).toBe("Characters");
    expect(root.querySelector(".find-count")?.textContent).toBe("1 of 1");
    expect(document.activeElement).toBe(jump);
    expect(jump.placeholder).toBe(page);
    expect(owned.defaultPrevented).toBe(!composing);
    if (composing) {
      expect(jump.value).toBe("1.5");
      await act(() => { jump.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
      await act(() => { jump.dispatchEvent(escapeKey()); });
    }
    expect(jump.value).toBe("");
    expect(jump.hasAttribute("aria-invalid")).toBe(false);
    await act(() => { jump.dispatchEvent(escapeKey(true)); });
    expect(findInput()).toBe(find);

    await act(() => { jump.dispatchEvent(escapeKey()); });
    expect(findInput()).toBeNull();
  } finally {
    await mini.kv.set(KV.readerPrefs, DEFAULT_READER);
  }
});
