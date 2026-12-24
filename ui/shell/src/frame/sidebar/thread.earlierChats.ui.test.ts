// @vitest-environment happy-dom
// The Thread layout (Thread.tsx) folds older chats, tasks and sessions into "Earlier", like the Browser layout's sections: the
// Day and Stacks lenses inside an open stack, the Tabs lens in its one Earlier fold. Model: state/sidebarModel.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { folded, lensByApp, now, sidebarEntries } from "../../state/sidebar";
import { SECTION_FRESH_MAX, type SbEntry } from "../../state/sidebarModel";
import { ThreadHeader, ThreadList, tabTools } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const at = (hour: number, minute = 0) => new Date(2026, 10, 10, hour, minute).getTime();
const chat = (title: string, lastActiveAt: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id: title, kind: "chat", title, lastActiveAt, ...extra });
/** Nine chats a few minutes apart this afternoon, newest first, and one from two days ago that waits on the person. */
const CHATS = [...Array.from({ length: 9 }, (_, i) => chat(`Chat ${i + 1}`, at(14, 50 - i * 5))), chat("Waiting", at(9) - 2 * 86_400_000, { state: { unread: true } })];

const Both = () => h("div", {}, h(ThreadHeader, {}), h(ThreadList, { onMenu: vi.fn() }));

let root: HTMLElement;
beforeEach(() => {
  tabTools.from = 0;
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = [{ appId: "browser", id: "Docs", kind: "tab", title: "Docs", lastActiveAt: at(14, 55), state: { active: true } }, ...CHATS];
  lensByApp.value = {}; folded.value = new Set();
  now.value = at(15, 0);
});
afterEach(() => { tabTools.from = 8; act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });

const titles = () => [...root.querySelectorAll(".sb-item[data-entry] .sb-r .t")].map((el) => el.textContent);
const fold = () => [...root.querySelectorAll<HTMLButtonElement>(".sb-item > .sb-r[aria-expanded]")].find((b) => b.getAttribute("aria-label")?.startsWith("Earlier"));
const press = (el: HTMLElement | null | undefined) => { if (!el) throw new Error("Missing button"); act(() => el.click()); };

/** The open "Chats and runs" stack shows the waiting chat and the newest after it, five rows (SECTION_FRESH_MAX) in all, in list
 * order; the fold holds the other five, closed until pressed. */
const expectFolded = () => {
  const chats = () => titles().filter((t) => t !== "Docs");
  const button = fold();
  expect(chats()).toEqual(["Chat 1", "Chat 2", "Chat 3", "Chat 4", "Waiting"]);
  expect(chats()).toHaveLength(SECTION_FRESH_MAX);
  expect(button?.getAttribute("aria-expanded")).toBe("false");
  expect(button?.getAttribute("aria-label")).toBe("Earlier today, 5 chats");
  press(button);
  expect(chats()).toEqual(["Chat 1", "Chat 2", "Chat 3", "Chat 4", "Waiting", "Chat 5", "Chat 6", "Chat 7", "Chat 8", "Chat 9"]);
  expect(fold()?.getAttribute("aria-expanded")).toBe("true");
  expect(folded.value.has("open:earlier:chat")).toBe(true);
};

describe("chats fold into Earlier in the Thread layout", () => {
  it("Stacks lens: an open stack of chats keeps the newest five and the one waiting in sight", () => {
    lensByApp.value = { browser: "stacks" };
    act(() => render(h(Both, {}), root));
    const head = [...root.querySelectorAll<HTMLButtonElement>(".th-ghead")].find((b) => b.textContent?.includes("Chats and runs"));
    expect(head?.querySelector(".sb-meta")?.textContent).toBe(String(CHATS.length));
    if (head?.getAttribute("aria-expanded") !== "true") press(head);
    expectFolded();
  });

  it("Day lens: the same, through the stack's card", () => {
    lensByApp.value = { browser: "day" };
    act(() => render(h(Both, {}), root));
    const card = [...root.querySelectorAll<HTMLButtonElement>(".th-card")].find((b) => b.textContent?.includes("Chats and runs"));
    press(card);
    expectFolded();
  });

  it("remembers the fold across lenses, by the same id the Browser layout uses", () => {
    folded.value = new Set(["open:earlier:chat"]);
    lensByApp.value = { browser: "stacks" };
    act(() => render(h(Both, {}), root));
    const head = [...root.querySelectorAll<HTMLButtonElement>(".th-ghead")].find((b) => b.textContent?.includes("Chats and runs"));
    if (head?.getAttribute("aria-expanded") !== "true") press(head);
    expect(fold()?.getAttribute("aria-expanded")).toBe("true");
    expect(titles()).toContain("Chat 9");
  });

  it("Tabs lens: a sixth recent chat sits in the Earlier fold, and the filter still finds it", () => {
    sidebarEntries.value = [{ appId: "browser", id: "Docs", kind: "tab", title: "Docs", lastActiveAt: at(14, 55), state: { active: true } }, ...CHATS.slice(0, 6)];
    lensByApp.value = { browser: "tabs" };
    act(() => render(h(Both, {}), root));
    expect(titles()).not.toContain("Chat 6");
    expect(fold()?.getAttribute("aria-label")).toBe("Earlier today, 1 item");
    const field = root.querySelector<HTMLInputElement>(".sb-filter input");
    if (!field) throw new Error("Missing filter field");
    act(() => { field.value = "Chat 6"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(titles()).toEqual(["Chat 6"]);
  });
});

it("an app's open files fold past the newest five too, under More", () => {
  const file = (n: number): SbEntry => ({ appId: "files", id: `open:${n}`, kind: "item", title: `File ${n}`, lastActiveAt: at(14) - n * 60_000, state: { active: true }, ownerInstance: `v${n}` });
  apps.value = [...apps.value, { id: "files", enabled: true, scope: { kind: "local" }, manifest: { name: "Files", capabilities: [] } }] as never;
  sidebarEntries.value = Array.from({ length: 9 }, (_, i) => file(i + 1));
  lensByApp.value = { browser: "stacks" };
  act(() => render(h(Both, {}), root));
  const head = [...root.querySelectorAll<HTMLButtonElement>(".th-ghead")].find((b) => b.textContent?.includes("Files"));
  if (head?.getAttribute("aria-expanded") !== "true") press(head);
  expect(titles()).toEqual(["File 1", "File 2", "File 3", "File 4", "File 5"]);
  const more = [...root.querySelectorAll<HTMLButtonElement>(".sb-item > .sb-r[aria-expanded]")].find((b) => b.getAttribute("aria-label") === "More, 4 items");
  press(more);
  expect(titles()).toHaveLength(9);
});
