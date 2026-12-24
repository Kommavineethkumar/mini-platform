// @vitest-environment happy-dom
// Hide parts of a site, on screen: the bar while pointing, the mark, and the list.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { HiddenPart } from "../core/hideParts";
import { HIDDEN_ITEM, toolbarItems, toolbarMenu, type ToolbarInput } from "../core/toolbar";

const said: { text: string; run?: () => void }[] = [];
const f = vi.hoisted(() => ({ parts: [] as unknown[], paused: false, showAgain: vi.fn(), setPaused: vi.fn(), undo: vi.fn(), step: vi.fn(), only: vi.fn(), key: vi.fn(), stop: vi.fn() }));
vi.mock("../hideParts", () => ({ siteParts: () => f.parts, isPaused: () => f.paused, lookNow: async () => {}, setPaused: f.setPaused, showAgain: async (...a: unknown[]) => { f.showAgain(...a); return () => {}; } }));
const hiding = signal<unknown>(null);
vi.mock("../hidePartsPick", () => ({ hiding, lastName: () => "Winter sale", undoHide: f.undo, stepHide: f.step, setOnly: f.only, pressKey: f.key, stopHiding: f.stop }));
vi.mock("../live", () => ({ quietToast: (text: string, a?: { run(): void }) => said.push({ text, run: a?.run }) }));
vi.mock("../state", () => ({ settings: signal({ labsHideParts: true }) }));
vi.mock("../mini", () => ({ mini: {}, viewInstance: () => "v" }));
vi.mock("./common", () => ({ Popup: ({ children, label }: { children: preact.ComponentChildren; label: string }) => <div role="dialog" aria-label={label}>{children}</div> }));
const { pageParts } = await import("../hidePartsLab");
const { HidePartsBar } = await import("./HidePartsBar");
const { HiddenPanel, HiddenSection } = await import("./HiddenParts");
const { HiddenMark } = await import("./HiddenMark");

const tab = { id: "a", url: "https://news.example/today", private: false };
const part = (n: number, words: string, extra: Partial<HiddenPart> = {}): HiddenPart => ({ id: `p${String(n).padStart(12, "0")}`, d: { tag: "div", id: "", cls: [], stems: [], attrs: [], role: "", name: "", head: "", words, src: "", nth: 1, up: [], lay: "flow", one: false }, kind: "box", at: n, box: { x: 0, y: 0, w: 1, h: 0.05 }, ...extra });
let root: HTMLElement;
const show = (v: preact.ComponentChild) => act(() => { render(v, root); });
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLButtonElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); f.parts = []; f.paused = false; pageParts.value = {}; said.length = 0; vi.clearAllMocks(); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

it("the bar says what went, for which pages, and why a part stays", () => {
  const h = { tabId: "a", private: false, host: "news.example", done: [], wide: 0, only: false };
  hiding.value = h; show(<HidePartsBar front="a" />);
  expect(root.textContent).toContain("Press a part of the page and it goes away."); expect(button("Undo")).toBeUndefined();
  act(() => { hiding.value = { ...h, done: [part(1, "Winter sale")], note: { text: "This is the page itself, so it stays.", n: 1 } }; });
  expect(root.textContent).toContain("Winter sale"); expect(root.querySelector("[role=status]")?.textContent).toContain("so it stays"); expect(button("Narrower")).toBeUndefined();
  act(() => button("Wider").click()); expect(f.step).toHaveBeenCalledWith(1);
  act(() => button("Only this page").click()); expect(f.only).toHaveBeenCalledWith(true);
  act(() => { hiding.value = { ...h, private: true }; }); expect(root.textContent).toContain("until this private tab closes"); expect(button("Only this page")).toBeUndefined();
});
it("the arrow keys in the bar move the outline on the page, and Enter follows them", () => {
  hiding.value = { tabId: "a", private: false, host: "news.example", done: [part(1, "x")], wide: 0, only: false }; show(<HidePartsBar front="a" />);
  const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  press(button("Wider"), "Enter"); expect(f.key).not.toHaveBeenCalled();
  press(button("Wider"), "ArrowUp"); press((document.activeElement as Element), "Enter"); expect(f.key.mock.calls).toEqual([["ArrowUp"], ["Enter"]]);
  press((document.activeElement as Element), "Escape"); expect(f.stop).toHaveBeenCalled();
});
it("goes with its tab", () => { hiding.value = { tabId: "a", private: false, host: "x", done: [], wide: 0, only: false }; show(<HidePartsBar front="b" />); expect(f.stop).toHaveBeenCalled(); expect(root.querySelector("section")).toBeNull(); });
it("the list has each part by its words, says what became of it, and shows it again with a way back", async () => {
  f.parts = [part(1, "Winter sale"), part(2, "Chat with us"), part(3, "Old offer", { page: "/else" })];
  pageParts.value = { a: { host: "news.example", mode: "on", parts: { p000000000001: { state: "hidden" }, p000000000002: { state: "missing" } } } };
  show(<HiddenPanel tab={tab} x={0} y={0} onClose={() => {}} onMore={() => {}} />);
  expect([...root.querySelectorAll("li")].map((l) => l.querySelector(".hp-what")?.textContent)).toEqual(["Chat with usNot on this page", "Winter saleAt the top", "Old offerOnly on another page"]);
  await act(async () => { button("Show Winter sale again").click(); });
  expect(f.showAgain).toHaveBeenCalledWith(tab, ["p000000000001"]); expect(said[0]).toMatchObject({ text: "Winter sale shows again" }); expect(said[0]?.run).toBeTypeOf("function");
  await act(async () => { button("Show everything").click(); }); expect(f.showAgain.mock.calls.at(-1)?.[1]).toHaveLength(3);
});
it("Site information has nothing about it while nothing is hidden", () => { show(<HiddenSection tab={tab} />); expect(root.innerHTML).toBe(""); });
it("the mark counts what is hidden, says when it is paused, and is a page item in Mini's own bar", () => {
  show(<HiddenMark tabId="a" onOpen={() => {}} />); expect(root.querySelector("button")).toBeNull();
  act(() => { pageParts.value = { a: { host: "news.example", mode: "on", parts: { p000000000001: { state: "hidden" }, p000000000002: { state: "missing" } } } }; });
  expect(root.querySelector("button")?.textContent).toBe("1 hidden"); expect(root.querySelector("button")?.title).toBe("You hid 1 part of this page");
  act(() => { pageParts.value = { a: { host: "news.example", mode: "off", parts: { p000000000001: { state: "missing" } } } }; });
  expect(root.querySelector("button")?.textContent).toBe("Paused");
  const i = (x: Partial<ToolbarInput>) => ({ url: tab.url, web: true, zoom: 1, engineName: "", snoozed: [], ...x }) as unknown as ToolbarInput;
  expect(toolbarItems(i({ hiddenParts: { title: "t", text: "1 hidden" } })).find((x) => x.id === HIDDEN_ITEM)).toMatchObject({ text: "1 hidden", icon: "eyeoff", default: "band" });
  expect(toolbarItems(i({})).some((x) => x.id === HIDDEN_ITEM)).toBe(false);
  expect(toolbarMenu(i({ hideParts: true })).find((x) => x.id === "menu:hideParts")?.label).toBe("Hide parts of this page…"); expect(toolbarMenu(i({})).some((x) => x.id === "menu:hideParts")).toBe(false);
});
