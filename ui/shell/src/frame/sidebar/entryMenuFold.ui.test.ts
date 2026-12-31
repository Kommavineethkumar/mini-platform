// @vitest-environment happy-dom
// A calm row and a short row menu (docs/dev/SIMPLE_FIRST.md): a row draws one mark at rest and names the others in its
// tooltip; its menu keeps about 10 rows, the app's own rows wait behind More…, and no row says Snooze or Close twice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { labKeptOnHome, labSiteCards } from "../../state/labSignals";
import type { SbEntry } from "../../state/sidebarModel";
import { MENU_BUDGET, MORE_LABEL, lateRows } from "../menuFold";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })) }));

import { sidebarCommand } from "./commands";
import { EntryMenu, EntryRow } from "./rows";

/** The rows the Browser publishes for an ordinary tab (apps/browser/src/core/sidebar.ts `tabActions`), destructive last. */
const BROWSER_TAB_ACTIONS: NonNullable<SbEntry["actions"]> = [
  { id: "pin", label: "Pin tab" },
  { id: "spot", label: "Remember this spot" },
  { id: "snooze:tonight", label: "Snooze until tonight" },
  { id: "snooze:tomorrow", label: "Snooze until tomorrow" },
  { id: "snooze:nextweek", label: "Snooze until next week" },
  { id: "group:new", label: "Add to new group" },
  { id: "copyLink", label: "Copy link" },
  { id: "copyMarkdownLink", label: "Copy as Markdown link" },
  { id: "bookmarkTabs:window", label: "Bookmark all tabs" },
  { id: "splitTab", label: "Open in Split Pane" },
  { id: "windowTab", label: "Open in New Window" },
  { id: "mute", label: "Mute Tab" },
  { id: "duplicate", label: "Duplicate" },
  { id: "sleep", label: "Put to sleep" },
  { id: "close", label: "Close tab", destructive: true },
];

const tab = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Design doc", url: "https://doc.example/", actions: BROWSER_TAB_ACTIONS, ...extra });
const root = document.createElement("div");
document.body.appendChild(root);
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const rows = () => [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
const words = () => rows().map((r) => r.querySelector(".t")?.firstChild?.textContent ?? "");
const row = (w: string) => rows().find((r) => r.querySelector(".t")?.firstChild?.textContent === w);
const open = (e: SbEntry) => act(() => render(h(EntryMenu, { m: { e, x: 10, y: 10 }, onClose: () => {}, onSnooze: () => {} }), root));

beforeEach(() => { vi.mocked(sidebarCommand).mockClear(); });
afterEach(() => { act(() => render(null, root)); });

describe("a Browser tab's row menu", () => {
  it("keeps the rows at rest within the budget: what to do, how to organise, More…, then Close", () => {
    open(tab());
    expect(rows().length).toBeLessThanOrEqual(MENU_BUDGET);
    expect(words()).toEqual(["Open", "Make a group…", "Snooze…", MORE_LABEL, "Close"]);
  });

  it("offers no Snooze on the Browser's private tab, which is gone when Mini closes", () => {
    open(tab({ private: true, actions: BROWSER_TAB_ACTIONS.filter((a) => !a.id.startsWith("snooze:")) }));
    act(() => row(MORE_LABEL)?.click());
    expect(words().filter((w) => /snooze/i.test(w))).toEqual([]);
  });

  it("More… shows every one of the app's rows in place, and the menu stays open", () => {
    open(tab());
    act(() => row(MORE_LABEL)?.click());
    expect(menu()).not.toBeNull();
    expect(row(MORE_LABEL)).toBeUndefined();
    const shown = words();
    for (const a of BROWSER_TAB_ACTIONS.filter((x) => !x.id.startsWith("snooze:") && x.id !== "close" && x.id !== "group:new")) expect(shown, a.label).toContain(a.label);
    expect(shown.at(-1)).toBe("Close");
  });

  it("offers a new group once: the shell's own row, or the app's on a tab the shell's row does not take", () => {
    open(tab());
    act(() => row(MORE_LABEL)?.click());
    expect(words()).toContain("Make a group…");
    expect(words()).not.toContain("Add to new group");
    act(() => render(null, root));
    open(tab({ group: { id: "g1", title: "Trip" } }));
    act(() => row(MORE_LABEL)?.click());
    expect(words()).not.toContain("Make a group…");
    expect(words()).toContain("Add to new group");
  });

  it("after More…, the keyboard lands on the first row it showed, not on the page", () => {
    open(tab());
    const more = row(MORE_LABEL);
    more?.focus();
    act(() => more?.click());
    expect(document.activeElement).toBe(row("Pin tab"));
  });

  it("says Snooze and Close once: the app's own snooze times and Close tab are behind the shell's rows", () => {
    open(tab());
    act(() => row(MORE_LABEL)?.click());
    const shown = words();
    expect(shown.filter((w) => /^snooze/i.test(w))).toEqual(["Snooze…"]);
    expect(shown.filter((w) => /^close/i.test(w))).toEqual(["Close"]);
  });

  it("an app row that is the menu's only extra is not folded, and a destructive app row stays last at rest", () => {
    open(tab({ actions: [{ id: "pin", label: "Pin tab" }, { id: "closeGroup", label: "Close group", destructive: true }] }));
    expect(words()).toEqual(["Open", "Make a group…", "Snooze…", "Pin tab", "Close", "Close group"]);
  });

  it("a row the app publishes still runs from behind More…", () => {
    open(tab());
    act(() => row(MORE_LABEL)?.click());
    act(() => row("Duplicate")?.click());
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), "action", expect.objectContaining({ action: "duplicate" }));
  });

  it("folds again when it opens again", () => {
    open(tab());
    act(() => row(MORE_LABEL)?.click());
    act(() => render(null, root));
    open(tab());
    expect(row(MORE_LABEL)).toBeDefined();
  });
});

describe("with many labs on at once", () => {
  const kin = { shown: false, run: () => {} };
  const DANGER = ["Close group", "Close tabs below", "Close other tabs", "Forget this site"].map((label, i) => ({ id: `d${i}`, label, destructive: true }));
  const openWith = (e: SbEntry) => act(() => render(h(EntryMenu, { m: { e, x: 10, y: 10, kin } as never, onClose: () => {}, onSnooze: () => {} }), root));
  beforeEach(() => { labSiteCards.value = true; labKeptOnHome.value = true; });
  afterEach(() => { labSiteCards.value = false; labKeptOnHome.value = false; });

  it("keeps to the budget: the rows used least wait behind More… with the app's own, and none is lost", () => {
    const e = tab({ actions: [...BROWSER_TAB_ACTIONS.filter((a) => a.id !== "close"), ...DANGER] });
    openWith(e);
    expect(rows().length).toBeLessThanOrEqual(MENU_BUDGET);
    expect(words()).not.toContain("Live card…");
    expect(words()).toContain("Make a group…");
    act(() => row(MORE_LABEL)?.click());
    for (const w of ["Live card…", "Keep on Home", "Pin tab", ...DANGER.map((d) => d.label)]) expect(words().filter((x) => x === w), w).toEqual([w]);
    expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull();
  });

  it("leaves them at rest while the menu has room", () => {
    openWith(tab({ actions: [{ id: "pin", label: "Pin tab" }] }));
    expect(words()).toContain("Live card…");
    expect(words()).toContain("Keep on Home");
  });

  it("moves only as many as the budget asks for", () => {
    expect([lateRows(9, 4), lateRows(10, 4), lateRows(12, 4), lateRows(20, 4)]).toEqual([0, 1, 3, 4]);
  });
});

describe("a row's marks", () => {
  const session = (state: SbEntry["state"]): SbEntry => ({ appId: "dev.mini.terminal", id: "s1", kind: "session", title: "zsh", subtitle: "~/code", state });
  const draw = (e: SbEntry, snooze?: boolean) => act(() => render(h(EntryRow, { node: { entry: e, children: [] }, onMenu: () => {}, snooze }), root));
  const btn = () => root.querySelector<HTMLButtonElement>(".sb-r");

  it("draws only the most important mark at rest and lists the others in the tooltip", () => {
    draw(session({ loading: true, audible: true, badge: 3 }));
    expect(root.querySelector(".sb-right .sb-run[data-run=working]")).not.toBeNull();
    expect(root.querySelector(".sb-dot")).toBeNull();
    expect(root.querySelector('[title="Playing audio"]')).toBeNull();
    expect(root.querySelector(".sb-right .sb-meta.num")).toBeNull();
    expect(btn()?.title).toBe("zsh\n~/code\nPlaying audio, Badge 3");
    // An unread row with a badge has no dot (the dot gives way to the badge), so the tooltip does not name one either.
    draw(session({ unread: true, audible: true }));
    expect(root.querySelector(".sb-dot")).not.toBeNull();
    expect(root.querySelector('[title="Playing audio"]')).toBeNull();
    expect(btn()?.title).toBe("zsh\n~/code\nPlaying audio");
  });

  it("with one mark, the tooltip is the name and the detail only", () => {
    draw(session({ unread: true }));
    expect(root.querySelector('.sb-dot[aria-label="Unread"]')).not.toBeNull();
    expect(btn()?.title).toBe("zsh\n~/code");
  });

  it("the accessible name still says every mark", () => {
    draw(session({ loading: true, unread: true, audible: true, badge: 3 }));
    expect(btn()?.getAttribute("aria-label")).toBe("zsh, ~/code, playing audio, loading, unread, badge 3");
  });

  it("the Snooze and Close buttons wait for hover or focus on their row", () => {
    draw({ ...tab(), actions: [] }, true);
    const item = root.querySelector(".sb-item");
    expect(item?.hasAttribute("data-rest-scope")).toBe(true);
    expect([...root.querySelectorAll(".sb-hov .sb-x")].map((b) => [b.getAttribute("aria-label"), b.getAttribute("data-rest")])).toEqual([["Snooze Design doc", "hover"], ["Close Design doc", "hover"]]);
  });
});

describe("a key hint on an app's own row", () => {
  it("draws the key the app sent beside its row, and nothing beside a row without one", () => {
    open(tab({ actions: [{ id: "pin", label: "Pin tab", hint: "⌘D" }, { id: "copyLink", label: "Copy link" }] }));
    act(() => { (row(MORE_LABEL) as HTMLElement | undefined)?.click(); });
    expect(row("Pin tab")?.textContent).toContain("⌘D");
    expect(row("Copy link")?.textContent).not.toContain("⌘");
  });
});
