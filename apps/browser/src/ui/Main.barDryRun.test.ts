// @vitest-environment happy-dom
// The bar knows the pane, the Browser's dry runs (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`, the Browser
// draws what the action would do in a strip under the page, tells the shell what it drew and takes it away when asked. It opens,
// bookmarks, wakes and reads nothing: no tab is added, no bookmark is written and Reader never reads the page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { activeTab, boot, bookmarks, dispatch, tabs } from "../state";
import { fetchArticle, pages } from "../pages";

vi.mock("../pages", async (orig) => ({ ...await orig<typeof import("../pages")>(), fetchArticle: vi.fn() }));

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const URL_A = "https://dry-fixture.invalid/launch";
let root: HTMLElement;
let handler: Handler | null = null;
let seq = 0;
let tabId = "";

beforeEach(async () => {
  vi.mocked(fetchArticle).mockReset();
  await init(); await boot({ wipePrivate: false });
  handler = null;
  vi.spyOn(mini.bar, "onPreview").mockImplementation((fn) => { handler = fn as unknown as Handler; return () => { if (handler === (fn as unknown)) handler = null; }; });
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); });
  tabId = `dry-test-${++seq}`;
  await act(async () => { await dispatch({ type: "open", id: tabId, url: URL_A, private: false, agent: false, activate: true, now: Date.now() }); });
  await act(async () => { await dispatch({ type: "update", id: tabId, patch: { title: "Launch week: what we learned" } }); });
  await act(async () => { pages.value = { ...pages.value, [tabId]: { ...pages.peek()[tabId], loading: false, loadStart: 1 } }; });
  expect(activeTab.value?.id).toBe(tabId);
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const ask = async (action: string, input: Record<string, string | number | boolean> = {}) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};
const strip = () => root.querySelector(".br > .bar-dry");

it("draws Reader's dry run under the page without reading it, and takes it away", async () => {
  expect(handler).toBeTypeOf("function");
  const drawn = await ask("browser.reader.toggle.v1");
  expect(drawn?.label).toBe("Reader would show “Launch week: what we learned” as an article, if it reads like one");
  expect(strip()?.textContent).toContain("Nothing has run yet.");
  expect(strip()?.textContent).toContain("dry-fixture.invalid");
  expect(strip()?.querySelector("button, a, input")).toBeNull();
  expect(fetchArticle).not.toHaveBeenCalled();
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
});

it("opens no tab and writes no bookmark while drawing them", async () => {
  const count = tabs.value.tabs.length;
  const marks = bookmarks.value;
  const opened = await ask("browser.open.v1", { url: "https://dry-fixture.invalid/other" });
  expect(opened?.label).toContain("A new tab would open at dry-fixture.invalid/other");
  expect(strip()?.getAttribute("data-dry")).toBe("open");
  const marked = await ask("browser.bookmark.add.v1", { url: URL_A, folder: "Reading" });
  expect(marked?.label).toBe("dry-fixture.invalid/launch would be bookmarked in “Reading”");
  expect(strip()?.textContent).toContain("a folder that would be made for it");
  await ask("browser.tab.new.v1");
  expect(strip()?.textContent).toContain("A new tab would open on the start page");
  expect(tabs.value.tabs.length).toBe(count);
  expect(bookmarks.value).toBe(marks);
});

it("answers nothing for an action it does not draw, and stops drawing once unmounted", async () => {
  expect(await ask("browser.click.v1", { ref: "e1" })).toBeNull();
  expect(strip()).toBeNull();
  render(null, root);
  expect(handler).toBeNull();
});
