// @vitest-environment happy-dom
// Keyboard behaviour of kit parts in a real DOM: menu typeahead, table rows as a keyboard list, the toast live region
// and the scrim that screen readers skip.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { Dialog, MenuItem, Popover, Portal, Table, ToastStack, setOverlayHold, setOverlayReady } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

let root: HTMLElement;
let tick = 0;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_800_000_000_000 + ++tick * 5000); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { vi.useRealTimers(); act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); });

const key = (k: string, target: EventTarget = document.activeElement ?? document.body) => {
  const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(ev); });
  return ev;
};
const focused = () => (document.activeElement as HTMLElement | null)?.textContent?.trim();
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("menu typeahead", () => {
  const menu = (extra?: ComponentChildren) => act(() => {
    render(
      <Popover x={10} y={10} onClose={() => {}} label="Actions">
        {extra}
        <MenuItem>Open</MenuItem>
        <MenuItem disabled>Save</MenuItem>
        <MenuItem shortcut="⌘,">Settings</MenuItem>
        <MenuItem>Share</MenuItem>
        <MenuItem>Sign out</MenuItem>
      </Popover>, root);
  });

  it("moves to the next item whose title starts with the typed letter, and cycles on the same letter", () => {
    menu();
    expect(focused()).toBe("Open");
    expect(key("s").defaultPrevented).toBe(true);
    expect(focused()).toBe("Settings⌘,");
    key("s");
    expect(focused()).toBe("Share");
    key("s");
    expect(focused()).toBe("Sign out");
  });

  it("joins letters typed together, starts over after a pause and skips disabled items", () => {
    menu();
    key("s"); key("h");
    expect(focused()).toBe("Share");
    later(600);
    key("o");
    expect(focused()).toBe("Open");
    later(600);
    key("s"); key("a");
    expect(focused()).toBe("Settings⌘,"); // "Save" is disabled, so "sa" finds nothing and focus stays where "s" put it
  });

  it("starts a new search after an arrow key and leaves a field inside the menu alone", () => {
    menu(<input aria-label="Filter" />);
    key("s");
    expect(focused()).toBe("Settings⌘,");
    key("ArrowDown");
    key("o");
    expect(focused()).toBe("Open");
    const field = present(document.querySelector<HTMLInputElement>('input[aria-label="Filter"]'));
    field.focus();
    expect(key("s", field).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it("does not take shortcuts or Space", () => {
    menu();
    const ev = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
    act(() => { present(document.activeElement).dispatchEvent(ev); });
    expect(focused()).toBe("Open");
    key(" ");
    expect(focused()).toBe("Open");
  });
});

describe("one menu row lit at a time", () => {
  const menu = () => act(() => {
    render(<Popover x={10} y={10} onClose={() => {}} label="Actions"><input aria-label="Filter" /><MenuItem>Open</MenuItem><MenuItem disabled>Save</MenuItem><MenuItem>Share</MenuItem></Popover>, root);
  });
  const el = () => present(document.querySelector<HTMLElement>(".mini-menu"));
  const item = (name: string) => present([...el().querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === name));
  const move = (target: Element, x: number, y: number) => act(() => { target.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y })); });

  it("the row the pointer moves over takes focus; a pointer that has not moved takes nothing", () => {
    menu();
    act(() => item("Open").focus());
    move(item("Share"), 40, 80); // the first report only says where the pointer is
    expect(focused()).toBe("Open");
    move(item("Share"), 40, 80);
    expect(focused()).toBe("Open");
    move(item("Share"), 41, 81);
    expect(focused()).toBe("Share");
  });

  it("a key hands the lead to the keyboard, and the pointer takes it back by moving", () => {
    menu();
    act(() => item("Open").focus());
    move(item("Share"), 40, 80);
    key("ArrowDown");
    expect(el().hasAttribute("data-keys")).toBe(true);
    move(item("Share"), 40, 80);
    expect(el().hasAttribute("data-keys")).toBe(true);
    move(item("Open"), 44, 60);
    expect(el().hasAttribute("data-keys")).toBe(false);
    expect(focused()).toBe("Open");
  });

  it("leaves a disabled row and a filter field the person is typing in alone", () => {
    menu();
    act(() => item("Open").focus());
    move(item("Save"), 40, 70);
    move(item("Save"), 41, 71);
    expect(focused()).toBe("Open");
    const field = present(el().querySelector<HTMLInputElement>("input"));
    act(() => field.focus());
    move(item("Share"), 50, 90);
    expect(document.activeElement).toBe(field);
  });
});

describe("Table rows from the keyboard", () => {
  type P = { id: string; name: string };
  const people: P[] = [{ id: "a", name: "Ada" }, { id: "b", name: "Bo" }, { id: "c", name: "Cy" }];
  const columns = [
    { key: "name", title: "Name", render: (p: P) => p.name },
    { key: "act", title: "", render: (p: P) => <button type="button" aria-label={`Star ${p.name}`}>★</button> },
  ];
  const rows = () => [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];

  it("is one Tab stop on the selected row; arrows, Home and End move between rows", () => {
    act(() => { render(<Table rows={people} columns={columns} onRowClick={() => {}} selected={(p) => p.id === "b"} label="People" />, root); });
    expect(present(root.querySelector("table")).getAttribute("aria-label")).toBe("People");
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    act(() => { present(rows()[1]).focus(); });
    key("ArrowDown", present(rows()[1]));
    expect(document.activeElement).toBe(rows()[2]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
    key("ArrowDown", present(rows()[2]));
    expect(document.activeElement).toBe(rows()[2]);
    key("Home", present(rows()[2]));
    expect(document.activeElement).toBe(rows()[0]);
    key("End", present(rows()[0]));
    expect(document.activeElement).toBe(rows()[2]);
    key("ArrowUp", present(rows()[2]));
    expect(document.activeElement).toBe(rows()[1]);
  });

  it("opens the focused row with Enter or Space; keys on a control inside a cell stay with it", () => {
    const open = vi.fn();
    act(() => { render(<Table rows={people} columns={columns} onRowClick={open} />, root); });
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    expect(key("Enter", present(rows()[0])).defaultPrevented).toBe(true);
    expect(key(" ", present(rows()[1])).defaultPrevented).toBe(true);
    expect(open.mock.calls.map(([p]) => p.id)).toEqual(["a", "b"]);
    const star = present(root.querySelector<HTMLButtonElement>('button[aria-label="Star Cy"]'));
    act(() => { star.focus(); });
    expect(key("Enter", star).defaultPrevented).toBe(false);
    expect(key("ArrowDown", star).defaultPrevented).toBe(false);
    expect(open).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(star);
  });

  it("leaves rows out of the Tab order when they open nothing", () => {
    act(() => { render(<Table rows={people} columns={columns} />, root); });
    expect(rows().every((r) => !r.hasAttribute("tabindex"))).toBe(true);
  });
});

describe("toast live region", () => {
  it("stays mounted while empty, so the first toast is announced, and is named only when it holds toasts", () => {
    act(() => { render(<ToastStack items={[]} onDismiss={() => {}} />, root); });
    const region = present(root.querySelector<HTMLElement>("section.mini-toasts"));
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.hasAttribute("aria-label")).toBe(false);
    act(() => { render(<ToastStack items={[{ id: 1, text: "Installed Notes" }]} onDismiss={() => {}} />, root); });
    expect(root.querySelector("section.mini-toasts")).toBe(region);
    expect(region.getAttribute("aria-label")).toBe("Notifications");
    expect(region.textContent).toContain("Installed Notes");
  });
});

describe("Scrim", () => {
  it("is hidden from screen readers; Escape closes the dialog instead", () => {
    const close = vi.fn();
    act(() => { render(<Dialog title="Rename" onClose={close}><input aria-label="Name" /></Dialog>, root); });
    expect(present(root.querySelector(".mini-scrim")).getAttribute("aria-hidden")).toBe("true");
    key("Escape");
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("Dialog", () => {
  it("Escape closes only the dialog opened last; the one under it takes the next Escape", () => {
    const under = vi.fn(), over = vi.fn();
    act(() => { render(<><Dialog title="Under" onClose={under}>a</Dialog><Dialog title="Over" onClose={over}>b</Dialog></>, root); });
    key("Escape");
    expect(over).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
    act(() => { render(<Dialog title="Under" onClose={under}>a</Dialog>, root); });
    key("Escape");
    expect(under).toHaveBeenCalledTimes(1);
    expect(over).toHaveBeenCalledTimes(1);
  });

  it("keeps Tab in the dialog opened last, also one drawn outside the one under it; the one under it traps again once it goes", () => {
    const spy = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    try {
      const under = (over: boolean) => (
        <Dialog title="Under" onClose={() => {}} footer={<><button type="button">U1</button><button type="button">U2</button></>}>
          a
          {over && <Portal><Dialog title="Over" onClose={() => {}} footer={<><button type="button">O1</button><button type="button">O2</button></>}>b</Dialog></Portal>}
        </Dialog>
      );
      // Opened over it later, as a layer is (one mounted in the same commit as the one under it registers first, for Escape too).
      act(() => { render(under(false), root); });
      act(() => { render(under(true), root); });
      const over = present([...document.querySelectorAll<HTMLElement>(".mini-dialog")].find((d) => d.getAttribute("aria-label") === "Over"));
      const lower = present(root.querySelector<HTMLElement>(".mini-dialog"));
      expect(lower.contains(over)).toBe(false);
      const [oClose, o1, o2] = [...over.querySelectorAll<HTMLButtonElement>("button")];
      const tab = (shiftKey = false) => { const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }); act(() => { (document.activeElement ?? document.body).dispatchEvent(ev); }); return ev; };
      // In the middle, Tab is the browser's: the dialog under it does not pull the focus out to itself.
      act(() => { present(o1).focus(); });
      expect(tab().defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(o1);
      act(() => { present(o2).focus(); });
      expect(tab().defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(oClose);
      expect(tab(true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(o2);
      // Gone: Tab is the lower dialog's again, and focus that is not in it comes in.
      act(() => { render(under(false), root); });
      const [uClose, , u2] = [...lower.querySelectorAll<HTMLButtonElement>("button")];
      act(() => { present(u2).focus(); });
      tab();
      expect(document.activeElement).toBe(uClose);
    } finally { spy.mockRestore(); }
  });

  it("is a dialog, and an alert dialog when it asks before something that cannot be undone", () => {
    act(() => { render(<Dialog title="Rename" onClose={() => {}}>b</Dialog>, root); });
    expect(present(root.querySelector(".mini-dialog")).getAttribute("role")).toBe("dialog");
    act(() => { render(<Dialog alert title="Delete Scout?" label="Delete Scout" onClose={() => {}}>b</Dialog>, root); });
    const dialog = present(root.querySelector(".mini-dialog"));
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("Delete Scout");
  });
});

describe("toast anatomy", () => {
  it("has an icon, a title, an optional one-line detail, an optional action and a close button", () => {
    const ran: string[] = [];
    const gone: (string | number)[] = [];
    act(() => {
      render(<ToastStack items={[{ id: 7, kind: "danger", text: "Could not save", sub: "The disk is full", actions: [{ label: "Retry", run: () => { ran.push("retry"); } }] }]} onDismiss={(id) => gone.push(id)} />, root);
    });
    const card = root.querySelector<HTMLElement>(".mini-toast");
    if (!card) throw new Error("no toast");
    expect(card.querySelector(".ti svg")).not.toBeNull();
    expect(card.querySelector(".tt")?.firstChild?.textContent).toBe("Could not save");
    expect(card.querySelector(".tt .ts")?.textContent).toBe("The disk is full");
    act(() => { card.querySelector<HTMLButtonElement>(".ta button")?.click(); });
    expect(ran).toEqual(["retry"]);
    expect(card.querySelector<HTMLButtonElement>("button.tx")?.getAttribute("aria-label")).toBe("Dismiss");
  });
  it("shows no detail or action rows when none are given", () => {
    act(() => { render(<ToastStack items={[{ id: 8, text: "Saved" }]} onDismiss={() => {}} />, root); });
    expect(root.querySelector(".mini-toast .ts")).toBeNull();
    expect(root.querySelector(".mini-toast .ta")).toBeNull();
  });
});

/** The name a screen reader reads: the button's text without what is hidden from it (aria-hidden); `.sr-only` text counts. */
const readName = (el: Element): string => {
  const walk = (n: Node): string => {
    if (n.nodeType === 3) return n.textContent ?? "";
    if (n instanceof Element && n.getAttribute("aria-hidden") === "true") return "";
    return [...n.childNodes].map(walk).join("");
  };
  return walk(el).replace(/\s+/g, " ").trim();
};

describe("a menu item's name and shortcut", () => {
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const item = (words: string) => present(items().find((b) => b.textContent?.startsWith(words)));

  it("reads its words, not its shortcut hint, and tells the hint as aria-keyshortcuts", () => {
    act(() => {
      render(
        <Popover x={10} y={10} onClose={() => {}} label="Actions">
          <MenuItem shortcut="K">Show related</MenuItem>
          <MenuItem shortcut="⇧⌘P">Palette</MenuItem>
          <MenuItem shortcut="Ctrl+Shift+P">Snippets</MenuItem>
        </Popover>, root);
    });
    expect(readName(item("Show related"))).toBe("Show related");
    expect(item("Show related").getAttribute("aria-keyshortcuts")).toBe("K");
    expect(readName(item("Palette"))).toBe("Palette");
    expect(item("Palette").getAttribute("aria-keyshortcuts")).toBe("Shift+Meta+P");
    expect(item("Snippets").getAttribute("aria-keyshortcuts")).toBe("Control+Shift+P");
    // On screen nothing changes: the hint is drawn where it was, with the same words.
    expect(item("Show related").querySelector(".mi-k")?.textContent).toBe("K");
    expect(item("Palette").querySelector(".mi-k")?.textContent).toBe("⇧⌘P");
    expect(item("Show related").textContent).toBe("Show relatedK");
  });

  it("reads its muted words after a comma only a screen reader hears", () => {
    act(() => {
      render(
        <Popover x={10} y={10} onClose={() => {}} label="Actions">
          <MenuItem sub="Queues chat">Open the chat that found it</MenuItem>
          <MenuItem sub="What this code does" shortcut="⇧⌘E">Explain</MenuItem>
        </Popover>, root);
    });
    expect(readName(item("Open the chat"))).toBe("Open the chat that found it, Queues chat");
    // The comma is the muted words' own first, hidden from sight: on screen only the margin parts them, as before.
    expect(item("Open the chat").querySelector(".mi-sub")?.textContent).toBe(", Queues chat");
    expect(readName(item("Explain"))).toBe("Explain, What this code does");
    expect(item("Explain").getAttribute("aria-keyshortcuts")).toBe("Shift+Meta+E");
    const comma = present(item("Open the chat").querySelector(".mi-sub > .sr-only"));
    expect(comma.textContent).toBe(", ");
  });

  it("keeps a hint that is not a key as words, after a comma, and gives no aria-keyshortcuts", () => {
    act(() => {
      render(
        <Popover x={10} y={10} onClose={() => {}} label="Actions">
          <MenuItem shortcut="8 PM">Tonight</MenuItem>
          <MenuItem shortcut="50%">Half</MenuItem>
          <MenuItem shortcut="12">Inbox</MenuItem>
        </Popover>, root);
    });
    expect(readName(item("Tonight"))).toBe("Tonight, 8 PM");
    expect(readName(item("Half"))).toBe("Half, 50%");
    expect(readName(item("Inbox"))).toBe("Inbox, 12");
    for (const b of items()) expect(b.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(item("Tonight").querySelector(".mi-k")?.textContent).toBe(", 8 PM");
    expect(item("Tonight").querySelector(".mi-k > .sr-only")?.textContent).toBe(", ");
  });

  it("an item with no shortcut and no muted words is drawn as before", () => {
    act(() => { render(<Popover x={10} y={10} onClose={() => {}} label="Actions"><MenuItem>Open</MenuItem></Popover>, root); });
    const b = item("Open");
    expect(b.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(b.querySelector(".sr-only")).toBeNull();
    expect(b.querySelector(".mi-k")).toBeNull();
    expect(readName(b)).toBe("Open");
  });
});
