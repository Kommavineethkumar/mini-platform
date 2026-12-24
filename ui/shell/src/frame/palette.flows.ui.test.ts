// @vitest-environment happy-dom
// "The bar knows the pane" (Labs: labs.bar, command.html#bar): the search flows finished around the bar. With the lab on:
// SRC-05 an app opened from the bar brings the workspace back from the launcher strip; SRC-06 an action that sends data
// out or deletes waits for a second press; SRC-15 pinned commands lead and show how often they were used; SRC-16 the text
// selected in the focused pane rides along with Ask, Save as a note and Add as a task; SRC-17 ⌘1 to ⌘9 pick a row and
// Escape clears before it closes; SRC-18 no results say so and offer the agent and the web. With it off, none of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { lassoSelection } from "../state/lasso";
import { layoutMode } from "../state/layoutModeModel";
import { shellStageMode, stageRequested } from "../state/stageMode";
import { usageInfo } from "../state/usage";
import { formatShortcut } from "@mini/kit";
import { PINS_KEY, PIN_KEY, palettePins } from "./palette/pins";
import { tapActionsSeen } from "../state/recdoStore";
import { PAGE_ROWS } from "./picker/keys";
import { Palette } from "./Palette";

const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", AGENT = "dev.mini.agent", MAIL = "dev.mini.mail";
const SCHEMA_TEXT = { type: "object", required: ["text"], properties: { text: { type: "string", title: "Text" } } };
const HOST_ACTIONS = [
  { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA_TEXT },
  { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: {} } },
  { id: "teamboard.task.create.v1", title: "Add a task", sideEffect: "local", handler: "worker", appId: BOARD, appName: "Board", input: { type: "object", required: ["title"], properties: { title: { type: "string" } } } },
  { id: "mail.send.v1", title: "Send the digest", sideEffect: "external", handler: "worker", appId: MAIL, appName: "Mail", input: { type: "object", properties: {} } },
  { id: "mail.purge.v1", title: "Purge the outbox", sideEffect: "destructive", handler: "worker", appId: MAIL, appName: "Mail", input: { type: "object", properties: {} } },
];
const invokes: InvokeRequest[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
      invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: {} }; },
      usage: async () => usageInfo.peek() ?? { enabled: false, apps: [] }, usageRecord: async () => ({}),
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string, category = "productivity") => ({
  id, enabled: true, version: "1", scope: { kind: "personal" },
  manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler, input }) => ({ id: aid, title, sideEffect, handler, input })) },
});

let root: HTMLElement;
const flush = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]');
const sections = () => [...root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
const rows = () => [...root.querySelectorAll('[role="option"] .tl .a')].map((s) => s.textContent);
const selected = () => root.querySelector<HTMLElement>('[role="option"][aria-selected="true"] .tl .a')?.textContent;
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
/** The red Run button of a destructive confirm step (focus lands on Back, so tests press Run on purpose). */
const dangerRun = () => {
  const b = root.querySelector<HTMLButtonElement>(".pal-confirm button.danger");
  if (!b) throw new Error("no destructive Run button");
  return b;
};
async function press(key: string, o: KeyboardEventInit = {}) {
  const t = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
    t.dispatchEvent(ev);
    if ((key === "Enter" || key === " ") && !ev.defaultPrevented && t instanceof HTMLButtonElement) t.click();
  });
}
async function type(text: string) {
  const el = field()!;
  act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function arrowTo(text: string) {
  for (let i = 0; i < 40 && selected() !== text; i++) await press("ArrowDown");
  expect(selected()).toBe(text);
}
const mount = async () => { act(() => render(h(Palette, {}), root)); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  palettePins.value = [];
  invokes.length = 0;
  toasts.value = [];
  usageInfo.value = null;
  lassoSelection.value = null;
  apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(AGENT, "Agent", "agent"), app(MAIL, "Mail")] as never;
  const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  layout.value = { ...emptyLayout(), mode: 1, items: [notes] } as never;
  focusedId.value = "n1";
  winW.value = 1400; winH.value = 900;
  labBar.value = true;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labBar.value = false;
  paletteOpen.value = false;
  lassoSelection.value = null;
  stageRequested.value = "full-shell";
  layout.value = emptyLayout();
  apps.value = [];
  localStorage.clear();
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("SRC-17: keyboard only", () => {
  it("⌘1 to ⌘9 run the row with that number, and the window's own ⌘1 never sees the key", async () => {
    await mount();
    const windowKeys = vi.fn();
    window.addEventListener("keydown", windowKeys);
    await type("archive");
    expect(rows()[0]).toBe("Archive old notes");
    await press("1", { code: "Digit1", metaKey: true, ctrlKey: true });
    window.removeEventListener("keydown", windowKeys);
    expect(windowKeys).not.toHaveBeenCalled();
    await flush();
    expect(invokes.map((r) => r.action)).toEqual(["notes.archive.v1"]);
    expect(paletteOpen.value).toBe(false);
  });

  it("a number past the list does nothing; an action with a field to fill is selected for its form", async () => {
    await mount();
    // A query tight enough to leave fewer than nine rows (looser ones fill all nine as the command set grows), so the digit
    // just past the last row exists.
    await type("createnote");
    const past = rows().length + 1;
    expect(rows()).toContain("Create a note");
    expect(past).toBeLessThanOrEqual(9);
    await press(String(past), { code: `Digit${past}`, metaKey: true, ctrlKey: true });
    expect(invokes).toEqual([]);
    expect(paletteOpen.value).toBe(true);
    const at = rows().indexOf("Create a note");
    await press(String(at + 1), { code: `Digit${at + 1}`, metaKey: true, ctrlKey: true });
    expect(selected()).toBe("Create a note");
    expect(invokes).toEqual([]);
    expect(paletteOpen.value).toBe(true);
  });

  it("while the command key is held the first rows show their number, and the foot names the keys", async () => {
    await mount();
    expect(root.querySelector(".pal-foot")?.textContent).toContain("1–9 pick");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Meta", metaKey: true, ctrlKey: true })); });
    const kbds = [...root.querySelectorAll('[role="option"] .kbd, [role="option"] kbd')].map((k) => k.textContent);
    expect(kbds.slice(0, 2).every((k) => /1|2/.test(k ?? ""))).toBe(true);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "Meta" })); });
  });

  it("Escape clears what was typed first, then closes", async () => {
    await mount();
    await type("archive");
    expect(root.querySelector(".pal-foot")?.textContent).toMatch(/esc clear/i);
    await press("Escape");
    expect(paletteOpen.value).toBe(true);
    expect(field()!.value).toBe("");
    expect(document.activeElement).toBe(field());
    await press("Escape");
    expect(paletteOpen.value).toBe(false);
  });

  it("each row says where it sits in the list", async () => {
    await mount();
    const opts = [...root.querySelectorAll('[role="option"]')];
    expect(opts[0]!.getAttribute("aria-posinset")).toBe("1");
    expect(opts[0]!.getAttribute("aria-setsize")).toBe(String(opts.length));
  });
});

describe("SRC-18: nothing matches", () => {
  it("says so, asks the agent first and offers the web; Return on the web row opens the search", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    await mount();
    await type("zzqx flurble");
    // The other apps are still being asked: nothing is said to be missing yet.
    expect(root.querySelector(".pal-nomatch")?.textContent).toBe('Looking for “zzqx flurble” in your apps…');
    await vi.waitFor(() => expect(root.querySelector(".pal-nomatch")?.textContent).toBe('Nothing in Mini matches “zzqx flurble”.'));
    expect(sections().slice(0, 2)).toEqual(["Agent", "Web"]);
    expect(rows().slice(0, 2)).toEqual(['Ask the agent: “zzqx flurble”', 'Search the web for “zzqx flurble”']);
    await arrowTo('Search the web for “zzqx flurble”');
    await press("Enter");
    expect(open).toHaveBeenCalledWith("https://duckduckgo.com/?q=zzqx%20flurble", "_blank", "noopener,noreferrer");
    expect(paletteOpen.value).toBe(false);
  });

  it("offers the web even with no agent installed, and nothing at all when something matches", async () => {
    apps.value = apps.value.filter((a) => (a as { id: string }).id !== AGENT);
    await mount();
    await type("zzqx");
    expect(rows()).toContain('Search the web for “zzqx”');
    await type("archive");
    expect(root.querySelector(".pal-nomatch")).toBeNull();
    expect(rows().some((r) => r?.startsWith("Search the web"))).toBe(false);
  });

  it("with the lab off, the empty state is today's", async () => {
    labBar.value = false;
    apps.value = apps.value.filter((a) => (a as { id: string }).id !== AGENT);
    await mount();
    await type("zzqx");
    expect(rows().some((r) => r?.startsWith("Search the web"))).toBe(false);
    expect(root.querySelector(".pal-nomatch")).toBeNull();
    expect(rows()).toEqual(['Save as a note: "zzqx"', 'Add a board task: "zzqx"']);
  });
});

describe("SRC-06: confirm if risky", () => {
  it("an action that sends data out waits for its own Run; Escape backs out without running", async () => {
    await mount();
    await type("send the digest");
    await arrowTo("Send the digest");
    await press("Enter");
    expect(invokes).toEqual([]);
    const box = root.querySelector('.pal-confirm[role="group"]');
    expect(box?.textContent).toContain("Send the digest sends data out of Mini through Mail. Run it?");
    expect(document.activeElement?.textContent).toBe("Run Send the digest");
    await press("Escape");
    expect(root.querySelector(".pal-confirm")).toBeNull();
    expect(paletteOpen.value).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(invokes).toEqual([]);
  });

  it("a destructive step lands on Back, so a second Return cancels; its own Run runs exactly what it showed", async () => {
    await mount();
    await type("purge");
    await arrowTo("Purge the outbox");
    await press("Enter");
    expect(root.querySelector(".pal-confirm")?.textContent).toContain("may not be undone");
    expect(document.activeElement?.textContent).toBe("Back");
    await press("Enter");
    await flush();
    expect(root.querySelector(".pal-confirm")).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(invokes).toEqual([]);
    await press("Enter");
    await act(async () => { dangerRun().click(); });
    await flush();
    expect(invokes.map((r) => r.action)).toEqual(["mail.purge.v1"]);
    expect(paletteOpen.value).toBe(false);
  });

  it("Recipes by doing hears the confirmed run as a run that asked first, and a local action's run as a plain one", async () => {
    const heard: { id: string; how: unknown }[] = [];
    const off = tapActionsSeen((a, _i, _s, _at, how) => { heard.push({ id: a.id, how }); });
    try {
      await mount();
      await type("purge");
      await arrowTo("Purge the outbox");
      await press("Enter");
      await act(async () => { dangerRun().click(); });
      await flush();
      act(() => render(null, root));
      paletteOpen.value = true;
      await mount();
      await type("archive");
      await arrowTo("Archive old notes");
      await press("Enter");
      await flush();
    } finally { off(); }
    expect(heard).toEqual([{ id: "mail.purge.v1", how: { from: "bar", asked: true } }, { id: "notes.archive.v1", how: { from: "bar" } }]);
  });

  it("moving to another row puts the confirm step away; a local action runs at once", async () => {
    await mount();
    await type("send the digest");
    await arrowTo("Send the digest");
    await press("Enter");
    field()!.focus();
    await type("archive");
    expect(root.querySelector(".pal-confirm")).toBeNull();
    await press("Enter");
    await flush();
    expect(invokes.map((r) => r.action)).toEqual(["notes.archive.v1"]);
  });

  it("with the lab off, a risky action still waits for its confirm step: confirming is the core flow, not the lab's", async () => {
    labBar.value = false;
    await mount();
    await type("send the digest");
    await arrowTo("Send the digest");
    await press("Enter");
    await flush();
    expect(invokes).toEqual([]);
    expect(root.querySelector('.pal-confirm[role="group"]')?.textContent).toContain("Send the digest sends data out of Mini through Mail. Run it?");
    expect(document.activeElement?.textContent).toBe("Run Send the digest");
    await press("Escape");
    expect(root.querySelector(".pal-confirm")).toBeNull();
    expect(paletteOpen.value).toBe(true);
    await press("Enter");
    await press("Enter");
    await flush();
    expect(invokes.map((r) => r.action)).toEqual(["mail.send.v1"]);
  });
});

describe("SRC-15: pinned commands", () => {
  it("Pin to the top moves the row under Pinned, keeps it selected, and remembers it on this device", async () => {
    usageInfo.value = { enabled: true, apps: [{ app: MAIL, opens: 0, actions: [{ action: "mail.send.v1", count: 4 }] }] } as never;
    await mount();
    await type("digest");
    await arrowTo("Send the digest");
    expect(root.querySelector(".pal-pin-line")?.textContent).toContain("Used 4 times on this device");
    act(() => { button("Pin to the top")!.click(); });
    await flush();
    expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual(["action:mail.send.v1"]);
    expect(sections()[0]).toBe("Pinned");
    expect(selected()).toBe("Send the digest");
    expect(root.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain("Pinned Send the digest. It now leads the bar.");
    await type("");
    expect(sections()[0]).toBe("Pinned");
    expect(rows()[0]).toBe("Send the digest");
    expect(rows().filter((r) => r === "Send the digest")).toHaveLength(1);
  });

  it("a pinned row leads a query it matches well, not a loose one; Unpin in the same place puts it back", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1"]));
    await mount();
    await type("arch");
    expect(sections()[0]).toBe("Pinned");
    await type("aon");
    expect(sections()).not.toContain("Pinned");
    await type("");
    expect(rows()[0]).toBe("Archive old notes");
    act(() => { button("Unpin from the top")!.click(); });
    await flush();
    expect(sections()).not.toContain("Pinned");
    expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual([]);
  });

  it("with the lab off, pins are not shown and there is no pin button", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1"]));
    labBar.value = false;
    await mount();
    expect(sections()).not.toContain("Pinned");
    expect(root.querySelector(".pal-pin-line")).toBeNull();
  });

  const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const pinKey = (o: KeyboardEventInit = {}) => press("P", { code: "KeyP", shiftKey: true, metaKey: true, ctrlKey: true, ...o });

  it("the pin key pins the selected row and pins it again off, and the window never sees the key", async () => {
    await mount();
    await type("digest");
    await arrowTo("Send the digest");
    const windowKeys = vi.fn();
    window.addEventListener("keydown", windowKeys);
    await pinKey();
    window.removeEventListener("keydown", windowKeys);
    expect(windowKeys).not.toHaveBeenCalled();
    await flush();
    expect(palettePins.value).toEqual(["action:mail.send.v1"]);
    expect(sections()[0]).toBe("Pinned");
    expect(selected()).toBe("Send the digest");
    expect(document.activeElement).toBe(field());
    await pinKey();
    await flush();
    expect(palettePins.value).toEqual([]);
    expect(sections()).not.toContain("Pinned");
    expect(root.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain("Unpinned Send the digest.");
  });

  it("the pin key needs Shift and the command key, and leaves rows that cannot be pinned alone", async () => {
    await mount();
    await type("digest");
    await arrowTo("Send the digest");
    await press("p", { code: "KeyP", metaKey: true, ctrlKey: true });
    await pinKey({ altKey: true });
    await flush();
    expect(palettePins.value).toEqual([]);
    await type("2+3");
    expect(rows()[0]).not.toBe("Send the digest");
    await pinKey();
    await flush();
    expect(palettePins.value).toEqual([]);
  });

  it("Shift+F10 opens the selected row's menu; its Pin entry pins the row and the field keeps the keys", async () => {
    await mount();
    await type("archive");
    expect(selected()).toBe("Archive old notes");
    await press("F10", { shiftKey: true });
    await flush();
    expect(menuItems().map((b) => b.querySelector(".t")?.textContent)).toEqual(["Pin “Archive old notes” to the top"]);
    expect(menuItems()[0]?.querySelector(".mi-k")?.textContent).toBe(formatShortcut(PIN_KEY));
    expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("Archive old notes options");
    act(() => { menuItems()[0]?.click(); });
    await flush();
    expect(menuItems()).toHaveLength(0);
    expect(palettePins.value).toEqual(["action:notes.archive.v1"]);
    expect(sections()[0]).toBe("Pinned");
  });

  it("a right click on a pinned row offers Unpin, which takes it out from under Pinned", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1"]));
    await mount();
    const row = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.querySelector(".tl .a")?.textContent === "Archive old notes");
    expect(row).toBeTruthy();
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 150 });
    act(() => { row?.dispatchEvent(ev); });
    await flush();
    expect(ev.defaultPrevented).toBe(true);
    expect(menuItems()[0]?.querySelector(".t")?.textContent).toBe("Unpin “Archive old notes”");
    expect(document.activeElement === field() || document.querySelector('[role="menu"]')?.contains(document.activeElement)).toBe(true);
    act(() => { menuItems()[0]?.click(); });
    await flush();
    expect(palettePins.value).toEqual([]);
    expect(sections()).not.toContain("Pinned");
  });

  it("rows that cannot be pinned keep the ordinary right click, and typing puts an open menu away", async () => {
    await mount();
    await type("2+3");
    const calc = root.querySelector<HTMLElement>('[role="option"]');
    expect(calc).toBeTruthy();
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => { calc?.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(false);
    expect(menuItems()).toHaveLength(0);
    await type("archive");
    await press("ContextMenu");
    await flush();
    expect(menuItems()).toHaveLength(1);
    await type("archive o");
    expect(menuItems()).toHaveLength(0);
  });

  it("with the lab off, the pin key and the menu key do nothing", async () => {
    labBar.value = false;
    await mount();
    await type("archive");
    await pinKey();
    await press("F10", { shiftKey: true });
    await flush();
    expect(palettePins.value).toEqual([]);
    expect(menuItems()).toHaveLength(0);
  });
});

describe("SRC-16, next step: what the selection can become", () => {
  const select = (text = "Ship the release on Thursday") => { lassoSelection.value = { app: NOTES, appName: "Notes", kind: "text", text, rect: { x: 0, y: 0, w: 10, h: 10 }, item: "n1" }; };
  const extra = [
    { id: "notes.quote.v1", title: "Quote it", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA_TEXT },
    { id: "notes.share.v1", title: "Share it", sideEffect: "external", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA_TEXT },
    { id: "teamboard.quote.v1", title: "Quote on the board", sideEffect: "local", handler: "worker", appId: BOARD, appName: "Board", input: SCHEMA_TEXT },
  ];
  afterEach(() => { for (const a of extra) { const i = HOST_ACTIONS.indexOf(a); if (i >= 0) HOST_ACTIONS.splice(i, 1); } });

  it("after Ask, Save and Add, offers finding the text in Mini and on the web; Find only fills the field", async () => {
    select();
    await mount();
    expect(rows().slice(0, 5)).toEqual(["Ask the agent about the selected text", "Save the selected text as a note", "Add the selected text as a board task", "Find the selected text in Mini", "Search the web for the selected text"]);
    await arrowTo("Find the selected text in Mini");
    expect(root.textContent).toContain("Nothing runs.");
    await press("Enter");
    await flush();
    expect(invokes).toEqual([]);
    expect(paletteOpen.value).toBe(true);
    expect(field()?.value).toBe("Ship the release on Thursday");
    expect(root.querySelector(".pal-seed")).toBeNull();
    expect(rows()).not.toContain("Find the selected text in Mini");
  });

  it("offers the focused pane's own local actions that take the text, and runs one only on the press", async () => {
    HOST_ACTIONS.push(...extra);
    apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(AGENT, "Agent", "agent"), app(MAIL, "Mail")] as never;
    select();
    await mount();
    expect(rows()).toContain('Quote it: "Ship the release on Thursday"');
    // Not one that sends data out, and not another app's.
    expect(rows().some((r) => r?.startsWith("Share it:"))).toBe(false);
    expect(rows().some((r) => r?.startsWith("Quote on the board:"))).toBe(false);
    expect(invokes).toEqual([]);
    await arrowTo('Quote it: "Ship the release on Thursday"');
    expect(root.textContent).toContain("Runs as you, with the selected text.");
    await press("Enter");
    await flush();
    expect(invokes).toEqual([{ action: "notes.quote.v1", input: { text: "Ship the release on Thursday" } }]);
  });

  it("a lone web address can be opened; typing puts these rows away; a long passage is not offered as a search", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    select("https://harbour.dev/blog/launch");
    await mount();
    expect(rows()).toContain("Open the selected address");
    expect(rows()).not.toContain("Search the web for the selected text");
    await type("why");
    expect(rows()).not.toContain("Open the selected address");
    expect(rows()).not.toContain("Find the selected text in Mini");
    await type("");
    await arrowTo("Open the selected address");
    await press("Enter");
    await flush();
    expect(open).toHaveBeenCalledWith("https://harbour.dev/blog/launch", "_blank", "noopener,noreferrer");
    open.mockRestore();
    act(() => render(null, root));
    select("word ".repeat(40));
    await mount();
    expect(rows()).not.toContain("Find the selected text in Mini");
    expect(rows()).not.toContain("Search the web for the selected text");
  });
});

describe("SRC-16: seed the bar from a selection", () => {
  const select = () => { lassoSelection.value = { app: NOTES, appName: "Notes", kind: "text", text: "Ship the release on Thursday", rect: { x: 0, y: 0, w: 10, h: 10 }, item: "n1" }; };

  it("opens with the focused pane's selection as an attachment and offers Ask, Save as a note and Add as a task", async () => {
    select();
    await mount();
    expect(field()!.value).toBe("");
    expect(root.querySelector(".pal-seed")?.textContent).toContain('Selected in Notes: "Ship the release on Thursday"');
    expect(sections()[0]).toBe("With the selected text");
    expect(rows().slice(0, 3)).toEqual(["Ask the agent about the selected text", "Save the selected text as a note", "Add the selected text as a board task"]);
    await arrowTo("Save the selected text as a note");
    await press("Enter");
    await flush();
    expect(invokes).toEqual([{ action: "notes.create.v1", input: { text: "Ship the release on Thursday" } }]);
  });

  it("a typed question goes to the agent with the selection quoted under it", async () => {
    select();
    await mount();
    await type("what day");
    expect(rows()).not.toContain('Ask the agent: “what day”');
    await arrowTo('Ask the agent: “what day”, with the selected text');
    await press("Enter");
    await flush();
    const agent = layout.value.items.find((i) => i.appId === AGENT);
    expect(agent?.params).toMatchObject({ prompt: "what day\n\nSelected in Notes:\n> Ship the release on Thursday", source: "palette" });
  });

  it("Backspace in the empty field, or the chip's ×, takes the selection off", async () => {
    select();
    await mount();
    await press("Backspace");
    expect(root.querySelector(".pal-seed")).toBeNull();
    expect(sections()).not.toContain("With the selected text");
    act(() => render(null, root));
    await mount();
    act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Remove the selected text"]')!.click(); });
    await flush();
    expect(root.querySelector(".pal-seed")).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it("a selection in another pane is not taken, and with the lab off nothing is attached", async () => {
    lassoSelection.value = { app: NOTES, appName: "Notes", kind: "text", text: "elsewhere", rect: { x: 0, y: 0, w: 1, h: 1 }, item: "other" };
    await mount();
    expect(root.querySelector(".pal-seed")).toBeNull();
    act(() => render(null, root));
    select();
    labBar.value = false;
    await mount();
    expect(root.querySelector(".pal-seed")).toBeNull();
  });

  it("the lab going off while the bar is open takes the attachment away", async () => {
    select();
    await mount();
    expect(root.querySelector(".pal-seed")).not.toBeNull();
    act(() => { labBar.value = false; });
    await flush();
    expect(root.querySelector(".pal-seed")).toBeNull();
    expect(sections()).not.toContain("With the selected text");
  });
});

describe("SRC-05: open an app from the launcher strip", () => {
  it("picking an app that is already open brings the workspace back", async () => {
    layoutMode.value = "shell";
    stageRequested.value = "launcher-strip";
    expect(shellStageMode.value).toBe("launcher-strip");
    await mount();
    await type("notes");
    await arrowTo("Notes");
    await press("Enter");
    await flush();
    expect(shellStageMode.value).toBe("full-shell");
  });
});

it("a typed web address leads with a row that opens it", async () => {
  await mount();
  await type("https://example.com/plans/");
  expect(sections()[0]).toBe("Address");
  expect(rows()[0]).toBe("Open example.com/plans");
  expect(root.querySelector(".pal-nomatch")).toBeNull();
});

it("Page Down and Page Up go a screenful and stop at either end", async () => {
  await mount();
  const first = selected(), all = rows();
  await press("PageDown");
  expect(selected()).toBe(all[Math.min(PAGE_ROWS, all.length - 1)]);
  await press("PageUp");
  expect(selected()).toBe(first);
  await press("PageUp");
  expect(selected()).toBe(first);
});
