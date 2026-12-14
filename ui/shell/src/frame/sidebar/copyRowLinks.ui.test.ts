// @vitest-environment happy-dom
// Copy links for the Cmd-clicked rows: the row menu offers "Copy N links" once two or more plain Browser tabs are picked, writes
// their addresses one per line in sidebar order, and says so. Rows that cannot be copied never reach the text or the count.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { EntryMenu, EntryRow, type MenuAt } from "./rows";
import { apps, toasts } from "../../state/store";
import { entries, sidebarEntries } from "../../state/sidebar";
import { clearPicked, makeStackAsk, pickedRows } from "../../state/makeStack";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { politeText, resetAnnouncements } from "../../state/announce";
import { sidebarCommand } from "./commands";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

function Host() {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  return h(Fragment, null,
    ...entries.value.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: setMenu })),
    menu ? h(EntryMenu, { m: menu, onClose: () => setMenu(null), onSnooze: () => {} }) : null);
}

const B = "dev.mini.browser";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, ...extra });
const cmd = vi.mocked(sidebarCommand);
const write = vi.fn<(text: string) => Promise<void>>();
let root: HTMLElement;
beforeEach(() => {
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
  sidebarEntries.value = [tab("a", { state: { active: true } }), tab("b"), tab("c"), tab("pin", { pinned: true })];
  toasts.value = []; resetAnnouncements();
  write.mockReset(); write.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Host, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearPicked(); makeStackAsk.value = null; sidebarEntries.value = []; apps.value = []; resetAnnouncements(); vi.clearAllMocks(); });

function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.sb-r")].find((b) => b.querySelector(".t")?.textContent === title), title);
const itemOf = (title: string) => must(row(title).closest(".sb-item"), `${title} item`);
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(text));
const rightClick = (title: string) => act(() => { itemOf(title).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
const pick = (title: string, key: "metaKey" | "ctrlKey" = "metaKey") => act(() => { row(title).dispatchEvent(new MouseEvent("click", { bubbles: true, [key]: true })); });
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const set = (list: SbEntry[]) => act(() => { sidebarEntries.value = list; });
const lastToast = () => toasts.value.at(-1);

it("offers Copy 3 links on a picked row and writes the addresses in sidebar order, then clears the picks", async () => {
  pick("Tab c"); pick("Tab a", "ctrlKey"); pick("Tab b");
  expect(cmd).not.toHaveBeenCalled();
  rightClick("Tab b");
  expect(menuItem("Make a stack of 3 tabs…")).toBeDefined();
  act(() => { must(menuItem("Copy 3 links"), "copy item").click(); });
  await flush();
  expect(write).toHaveBeenCalledWith("https://a.example/\nhttps://b.example/\nhttps://c.example/");
  expect(lastToast()?.text).toBe("Copied 3 links.");
  expect(politeText.value).toBe("Copied 3 links.");
  expect(pickedRows.value.size).toBe(0);
  expect(cmd).not.toHaveBeenCalled();
});

it.each(["added a row", "cleared and reselected"] as const)("keeps newer picks after a clipboard receipt when the user %s", async change => {
  pick("Tab a"); pick("Tab b");
  const original = pickedRows.peek();
  let finish!: () => void;
  write.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  rightClick("Tab a");
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  expect(write).toHaveBeenCalledExactlyOnceWith("https://a.example/\nhttps://b.example/");
  if (change === "added a row") pick("Tab c");
  else {
    act(() => clearPicked());
    pick("Tab a"); pick("Tab b");
  }
  const newer = pickedRows.peek();
  expect(newer).not.toBe(original);
  await act(async () => { finish(); await Promise.resolve(); });
  await flush();
  expect(lastToast()?.text).toBe("Copied 2 links.");
  expect(pickedRows.peek()).toBe(newer);
  expect(cmd).not.toHaveBeenCalled();
});

it("offers nothing on an unpicked row, or with only one tab picked", () => {
  pick("Tab a"); pick("Tab b");
  rightClick("Tab c");
  expect(menuItem("Copy 2 links")).toBeUndefined();
  act(() => { clearPicked(); });
  pick("Tab a");
  rightClick("Tab a");
  expect(menuItem("links")).toBeUndefined();
});

it("does not widen picking: a Cmd-click on a pinned, grouped, private or agent row opens it", () => {
  set([tab("a"), tab("pin", { pinned: true }), tab("g", { group: { id: "g1", title: "G" } as never }), tab("p", { private: true }),
    tab("r", { redacted: true }), tab("ag", { state: { agent: true } as never })]);
  for (const t of ["Tab pin", "Tab g", "Tab p", "Tab r", "Tab ag"]) pick(t);
  expect(pickedRows.value.size).toBe(0);
  expect(cmd).toHaveBeenCalledTimes(5);
});

it("drops tabs that changed after picking, and the label count follows", async () => {
  pick("Tab a"); pick("Tab b"); pick("Tab c");
  set([tab("a"), tab("b"), tab("c", { private: true })]);
  expect(pickedRows.value.size).toBe(3);
  rightClick("Tab a");
  expect(menuItem("Copy 3 links")).toBeUndefined();
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  await flush();
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith("https://a.example/\nhttps://b.example/");
  expect(lastToast()?.text).toBe("Copied 2 links.");
});

it("drops an agent-owned tab the same way", async () => {
  pick("Tab a"); pick("Tab b"); pick("Tab c");
  set([tab("a"), tab("b"), tab("c", { state: { agent: true } as never })]);
  rightClick("Tab a");
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  await flush();
  expect(write).toHaveBeenCalledWith("https://a.example/\nhttps://b.example/");
});

it("offers nothing when fewer than two picked tabs can still be copied", () => {
  pick("Tab a"); pick("Tab b"); pick("Tab c");
  set([tab("a"), tab("b", { private: true }), tab("c", { state: { agent: true } as never })]);
  rightClick("Tab a");
  expect(menuItem("links")).toBeUndefined();
  set([tab("a"), tab("b", { pinned: true }), tab("c", { pinned: true }), tab("d")]);
  expect(pickedRows.value.size).toBe(3);
  rightClick("Tab a");
  expect(menuItem("links")).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});

it("offers no copy item on a picked row that has since turned private", () => {
  pick("Tab a"); pick("Tab b"); pick("Tab c");
  set([tab("a"), tab("b"), tab("c", { private: true })]);
  rightClick("Tab c");
  expect(menuItem("links")).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});

it("skips addresses that are not http or https, and counts them out", async () => {
  set([tab("a"), tab("b"), tab("c", { url: "javascript:alert(1)" }), tab("d", { url: "data:text/html,hi" }), tab("e", { url: "file:///etc/hosts" }),
    tab("f", { url: "" }), tab("g", { url: "not a url" }), tab("h", { url: undefined })]);
  for (const t of ["Tab a", "Tab b", "Tab c", "Tab d", "Tab e", "Tab f", "Tab g", "Tab h"]) pick(t);
  rightClick("Tab a");
  expect(menuItem("Copy 2 links")).toBeDefined();
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  await flush();
  expect(write).toHaveBeenCalledWith("https://a.example/\nhttps://b.example/");
});

it("writes a repeated address once, even when only normalisation tells them apart", async () => {
  set([tab("a", { url: "https://same.example" }), tab("b", { url: "https://same.example/" }), tab("c")]);
  pick("Tab a"); pick("Tab b"); pick("Tab c");
  rightClick("Tab a");
  expect(menuItem("Copy 2 links")).toBeDefined();
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  await flush();
  expect(write).toHaveBeenCalledWith("https://same.example/\nhttps://c.example/");
  expect(lastToast()?.text).toBe("Copied 2 links.");
});

it("keeps one line per counted link when an address carries a newline", async () => {
  set([tab("a", { url: "https://a.example/x\nhttps://evil.example" }), tab("b", { url: "https://b.example/\t" })]);
  pick("Tab a"); pick("Tab b");
  rightClick("Tab a");
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  await flush();
  const text = write.mock.calls[0]?.[0] ?? "";
  expect(text).toBe("https://a.example/xhttps://evil.example\nhttps://b.example/");
});

it("warns in a plain sentence and keeps the picks when the clipboard refuses", async () => {
  pick("Tab a"); pick("Tab b");
  write.mockRejectedValue(new Error("denied"));
  rightClick("Tab a");
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  await flush();
  expect(lastToast()?.text).toBe("Mini could not copy those links. Try again.");
  expect(politeText.value).toBe("Mini could not copy those links. Try again.");
  expect(pickedRows.value.size).toBe(2);
  write.mockReset();
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  rightClick("Tab b");
  act(() => { must(menuItem("Copy 2 links"), "copy item").click(); });
  await flush();
  expect(lastToast()?.text).toBe("Mini could not copy those links. Try again.");
  expect(pickedRows.value.size).toBe(2);
});
