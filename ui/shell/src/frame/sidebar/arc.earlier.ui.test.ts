// @vitest-environment happy-dom
// The Browser layout folds older chats like older tabs: a few stay in sight, the rest wait behind one "Earlier" row that
// opens in place, and a chat that is working or waiting on the person never folds.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, sidebarSheet, winW } from "../../state/store";
import { DEFAULT_LAYOUT, folded, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { Sidebar } from "../Sidebar";
import { must } from "../../testSupport";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const AGENT = "dev.mini.agent";
const MIN = 60_000;
const at = (hour: number) => new Date(2026, 10, 10, hour).getTime();
const chat = (id: string, ago: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title: id, lastActiveAt: at(15) - ago * MIN, ...extra });
const tab = (id: string, hour: number): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, lastActiveAt: at(hour) });
const FRESH = ["Chat 1", "Chat 2", "Chat 3"];
const FOLDED = ["Chat 4", "Chat 5", "Chat 6", "Chat 7", "Chat 8", "Chat 9"];

let root: HTMLElement;
let rects: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  // happy-dom lays nothing out; the kit's trap only counts controls that have a box.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [
    { id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } },
    { id: AGENT, enabled: true, scope: { kind: "local" }, manifest: { name: "Agent", capabilities: [] } },
  ] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  winW.value = 1200; sidebarSheet.value = false; folded.value = new Set(); now.value = at(15);
  sidebarLayout.value = "browser";
  sidebarEntries.value = [
    tab("Docs", 14), tab("Old mail", 9), tab("Old spec", 10),
    ...[2, 10, 30, 60, 90, 180, 300, 24 * 60, 26 * 60].map((ago, i) => chat(`Chat ${i + 1}`, ago)),
    chat("Waiting", 25 * 60, { state: { unread: true } }),
    chat("Working", 27 * 60, { state: { agent: true } }),
    { appId: AGENT, id: "Working run", kind: "run", parentId: "Working", title: "Working run", lastActiveAt: at(15) - 27 * 60 * MIN },
  ];
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); document.body.innerHTML = "";
  sidebarEntries.value = []; sidebarLayout.value = DEFAULT_LAYOUT; sidebarSheet.value = false;
  rects.mockRestore(); vi.resetAllMocks(); vi.unstubAllGlobals();
});

const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const shown = () => [...root.querySelectorAll(".sb-item[data-entry] .sb-r .t")].map((el) => el.textContent ?? "");
const chatFold = () => must([...root.querySelectorAll<HTMLButtonElement>("button[aria-label]")].find((b) => /^Earlier.*chats$/.test(b.getAttribute("aria-label") ?? "")), "chat fold");

it("keeps five chats in sight, the working and waiting ones first, and folds the rest closed", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  const chats = shown().filter((t) => t.startsWith("Chat ") || t === "Waiting" || t === "Working");
  expect(chats).toHaveLength(5);
  expect(chats).toEqual(expect.arrayContaining([...FRESH, "Waiting", "Working"]));
  expect(shown()).toContain("Working run");
  for (const t of FOLDED) expect(shown()).not.toContain(t);
  const fold = chatFold();
  expect(fold.getAttribute("aria-label")).toBe("Earlier, 6 chats");
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  act(() => fold.click());
  expect(chatFold().getAttribute("aria-expanded")).toBe("true");
  expect(shown()).toEqual(expect.arrayContaining(FOLDED));
  expect(folded.value.has("open:earlier:chat")).toBe(true);
});

it("unfolds and folds the chat fold from the keyboard", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  act(() => chatFold().focus());
  press(chatFold(), "ArrowRight");
  expect(chatFold().getAttribute("aria-expanded")).toBe("true");
  expect(shown()).toContain("Chat 9");
  press(chatFold(), "ArrowLeft");
  expect(chatFold().getAttribute("aria-expanded")).toBe("false");
  expect(shown()).not.toContain("Chat 9");
});

it("hides the chat rows and their fold with the section, and keeps the tab fold as it was", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  expect(root.querySelector('[aria-label="Earlier today, 2 tabs"]')?.getAttribute("aria-expanded")).toBe("true");
  act(() => { folded.value = new Set(["chat"]); });
  expect(shown()).not.toContain("Chat 1");
  expect([...root.querySelectorAll("button[aria-label]")].some((b) => /^Earlier.*chats$/.test(b.getAttribute("aria-label") ?? ""))).toBe(false);
  expect(root.querySelector('[aria-label="Earlier today, 2 tabs"]')?.getAttribute("aria-expanded")).toBe("true");
  expect(shown()).toContain("Old mail");
});

it("restores a remembered-open chat fold on first render", () => {
  folded.value = new Set(["open:earlier:chat"]);
  act(() => render(h(Sidebar, { sheet: false }), root));
  expect(chatFold().getAttribute("aria-expanded")).toBe("true");
  expect(shown()).toContain("Chat 9");
});

it("keeps the chat fold open after the sidebar is remounted, and stores it on this device", () => {
  act(() => render(h(Sidebar, { sheet: false }), root));
  act(() => chatFold().click());
  act(() => render(null, root));
  act(() => render(h(Sidebar, { sheet: false }), root));
  expect(chatFold().getAttribute("aria-expanded")).toBe("true");
  expect(shown()).toContain("Chat 9");
  expect(JSON.stringify(Object.values(localStorage))).toContain("open:earlier:chat");
});
