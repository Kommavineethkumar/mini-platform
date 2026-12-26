// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { SettingsPage, sectionOf } from "./index";
import { SECTIONS, SETTINGS_NAV } from "./nav";
import { RECENT_KEY } from "./settingsRecent";
import { must } from "../../testSupport";

let root: HTMLElement;
const navigate = vi.fn();
const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Search settings"]')!;
async function type(text: string) {
  const el = field();
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const key = (k: string) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

beforeEach(() => {
  localStorage.removeItem(RECENT_KEY);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(SettingsPage, { params: { section: "general" }, navigate, toast: vi.fn() } as never), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });


it("keeps navigation selected and navigable", () => {
  const rows = [...root.querySelectorAll<HTMLButtonElement>(".set-layout nav button.row")];
  // Ten items, no group headings; an item with several sections shows them as tabs on its page (Shortcuts is General's second).
  expect(rows.map((row) => row.textContent)).toEqual(["General", "Appearance", "Notifications", "Voice", "Agent", "Privacy and security", "Accounts", "Devices and remote access", "Advanced", "About"]);
  expect(root.querySelector(".set-layout nav .sec")).toBeNull();
  expect(rows.find((row) => row.textContent === "General")?.getAttribute("aria-current")).toBe("page");
  act(() => must(rows.find((row) => row.textContent === "Notifications")).click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "notifications" });
  expect(rows.find((row) => row.textContent === "Notifications")?.getAttribute("aria-current")).toBe("page");
});

it("finds a renamed section by search, by its old name too", async () => {
  await type("mini relay");
  const opts = [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')];
  expect(opts[0]?.textContent).toContain("Use Mini remotely");
  await type("lasso");
  expect(root.querySelector<HTMLElement>('#set-hits [role="option"]')?.textContent).toContain("Selection shortcuts");
});

it("filters sections as you type and opens one with the keyboard", async () => {
  expect(root.textContent).toContain("Notifications");
  await type("recovery");
  const f = field();
  expect(f.getAttribute("role")).toBe("combobox");
  expect(f.getAttribute("aria-expanded")).toBe("true");
  const opts = [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')];
  if (!opts[0]) throw new Error("Expected a recovery key search result");
  expect(opts[0].textContent).toContain("Privacy and security › Privacy and data");
  expect(must(opts[0]).textContent).toContain("Recovery key");
  expect(f.getAttribute("aria-activedescendant")).toBe(must(opts[0]).id);
  // The section list gives way to the results while searching.
  expect(root.querySelector("nav button.row")).toBeNull();
  expect(must(root.querySelector('[role="status"][aria-live="polite"]')).textContent).toMatch(/settings? match/);
  key("Enter");
  expect(navigate).toHaveBeenCalledWith("settings", { section: "privacy", row: "recovery-key" });
  expect(field().value).toBe("");
});

it("says when nothing matches and Escape clears", async () => {
  await type("qqqzzz");
  expect(root.textContent).toContain('No settings match "qqqzzz".');
  // The empty state is not an option: no listbox holds it, the field says it has nothing to show, and it offers a next step.
  expect(root.querySelector('[role="listbox"]')).toBeNull();
  expect(field().getAttribute("aria-expanded")).toBe("false");
  expect(field().hasAttribute("aria-controls")).toBe(false);
  expect(root.querySelector(".set-hits")?.textContent).toMatch(/Try a shorter word, or search all of Mini with .+K\./);
  // The section list stays out of the way while the search is open, as it does with results.
  expect(root.querySelector("nav button.row")).toBeNull();
  key("Escape");
  expect(field().value).toBe("");
  expect(root.querySelector("nav button.row")).not.toBeNull();
});

it("offers the closest settings for a typing slip, picked like any result", async () => {
  await type("passwrod");
  expect(root.querySelector(".set-near")?.textContent).toBe("No setting is called “passwrod”. Did you mean:");
  const opts = [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')];
  expect(must(opts[0]).textContent).toContain("Password");
  expect(new Set(opts.map((o) => o.id)).size).toBe(opts.length);
  expect(field().getAttribute("aria-activedescendant")).toBe(must(opts[0]).id);
  expect(must(root.querySelector('[role="status"][aria-live="polite"]')).textContent).toBe(`Nothing matches exactly. ${opts.length} close settings.`);
  key("Enter");
  expect(navigate).toHaveBeenCalledWith("settings", { section: "accounts", row: "account-password" });
  await type("password");
  expect(root.querySelector(".set-near")).toBeNull();
});

const slash = (target: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(e); });
  return e;
};

it("jumps to the search on /, but not from a field, a dialog or another part of the window", () => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  expect(root.querySelector(".set-search-k")?.textContent).toBe("/");
  expect(slash().defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field());
  expect(slash(field()).defaultPrevented).toBe(false); // typed in the search it is a character
  field().blur();
  const other = document.createElement("button"); document.body.appendChild(other); other.focus();
  slash(other);
  expect(document.activeElement).toBe(other);
  other.remove();
  const dialog = document.createElement("div"); dialog.setAttribute("aria-modal", "true"); document.body.appendChild(dialog);
  slash();
  expect(document.activeElement).not.toBe(field());
  dialog.remove();
});

it("shows no / hint in a section with a search of its own, or once something is typed", async () => {
  await type("theme");
  expect(root.querySelector(".set-search-k")).toBeNull();
  await type("");
  open("vault");
  expect(root.querySelector(".set-search-k")).toBeNull();
  open("voice");
  expect(root.querySelector(".set-search-k")).not.toBeNull();
});

it("lists the settings opened from it lately when the empty field has the keyboard, over the section list", async () => {
  const recents = () => [...root.querySelectorAll<HTMLElement>('#set-recents [role="option"]')];
  act(() => field().focus());
  expect(root.querySelector(".set-recent")).toBeNull(); // nothing opened yet: nothing to show
  await type("recovery"); key("Enter");
  await type("text size"); key("Enter");
  navigate.mockClear();
  act(() => field().blur());
  act(() => field().focus());
  expect(recents().map((r) => r.querySelector(".a")?.textContent)).toEqual(["Text size", "Recovery key"]);
  expect(root.querySelector("nav button.row")).not.toBeNull(); // the sections stay where they were
  // Return does nothing until one is chosen.
  key("Enter");
  expect(navigate).not.toHaveBeenCalled();
  key("ArrowDown"); key("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).toBe(must(recents()[1]).id);
  key("Enter");
  expect(navigate).toHaveBeenCalledWith("settings", { section: "privacy", row: "recovery-key" });
  expect(root.querySelector(".set-recent")).toBeNull();
});

it("closes the recent settings on Escape, gives way to typing, and Clear forgets them", async () => {
  await type("recovery"); key("Enter");
  act(() => field().blur());
  act(() => field().focus());
  expect(root.querySelector(".set-recent")).not.toBeNull();
  key("Escape");
  expect(root.querySelector(".set-recent")).toBeNull();
  key("ArrowDown");
  expect(root.querySelector(".set-recent")).not.toBeNull();
  await type("theme");
  expect(root.querySelector(".set-recent")).toBeNull();
  await type("");
  act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Clear settings opened lately"]')).click());
  expect(root.querySelector(".set-recent")).toBeNull();
  expect(localStorage.getItem(RECENT_KEY)).toBeNull();
});

it("lists them again on ⌘F or a press when a pick left the keyboard in the field", async () => {
  act(() => field().focus());
  await type("recovery"); key("Enter");
  expect(root.querySelector(".set-recent")).toBeNull();
  act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "f", metaKey: true, bubbles: true, cancelable: true })); });
  expect(root.querySelector(".set-recent")).not.toBeNull();
  key("Escape");
  act(() => field().click());
  expect(root.querySelector(".set-recent")).not.toBeNull();
});

it("moves through results with the arrow keys", async () => {
  await type("key");
  const opts = () => [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')];
  expect(opts().length).toBeGreaterThan(1);
  key("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).toBe(must(opts()[1]).id);
  key("ArrowUp"); key("ArrowUp");
  expect(field().getAttribute("aria-activedescendant")).toBe(must(opts()[opts().length - 1]).id);
});

it("lists ten items, each section id still reachable", () => {
  expect(SETTINGS_NAV.map((g) => g.label)).toEqual(["General", "Appearance", "Notifications", "Voice", "Agent", "Privacy and security", "Accounts", "Devices and remote access", "Advanced", "About"]);
  const ids = [...SECTIONS].sort();
  expect(ids).toEqual(["about", "accounts", "agent", "agents", "appearance", "apps", "changes", "channels", "developer", "diagnostics", "engine", "general", "handoff", "labs", "lasso", "mcp-servers", "menubar", "models", "notifications", "privacy", "relay", "running", "shortcuts", "tabs", "vault", "voice", "workspaces"]);
  // Old links keep landing somewhere sensible.
  for (const old of ["notification", "alerts", "agent-access", "mcp", "mcp-client", "providers", "browser", "diagnose", "services", "background", "privacy-and-data", "organisation", "dev"]) expect(ids).toContain(sectionOf(old));
  expect(sectionOf("text-size")).toBe("appearance");
  expect(sectionOf("keyboard-shortcuts")).toBe("shortcuts");
  expect(sectionOf("hyper")).toBe("shortcuts");
  expect(sectionOf("menu-bar")).toBe("menubar");
  expect(sectionOf("tray")).toBe("menubar");
  expect(sectionOf("nonsense")).toBe("general");
});

it("jumps to the row a result names and lights it up", async () => {
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await type("text size");
    const first = root.querySelector<HTMLElement>('#set-hits [role="option"]')!;
    expect(first.textContent).toContain("Appearance");
    expect(first.textContent).toContain("Text size");
    key("Enter");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "appearance", row: "text-size" });
    // The section loads first (its own act), then the page looks for the row on its next tick.
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const row = root.querySelector<HTMLElement>('[data-setting="text-size"]');
    expect(row).not.toBeNull();
    expect(must(row).classList.contains("set-flash")).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(must(row).classList.contains("set-flash")).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("jumps to a row in a section that loads late, whichever of the eighteen sections it is in", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await type("add rule");
    const first = root.querySelector<HTMLElement>('#set-hits [role="option"]')!;
    expect(first.textContent).toContain("Agent › Access");
    expect(first.textContent).toContain("Add rule");
    key("Enter");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "agent", row: "add-rule" });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const row = root.querySelector<HTMLElement>('[data-setting="add-rule"]');
    expect(row).not.toBeNull();
    expect(must(row).classList.contains("set-flash")).toBe(true);
  } finally { vi.useRealTimers(); }
});

const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('.set-head [role="tab"]')];
const open = (section: string) => act(() => render(h(SettingsPage, { params: { section }, navigate, toast: vi.fn() } as never), root));

it("titles the page with the item's name once, and shows no tabs for an item with one section", () => {
  expect([...root.querySelectorAll("h1")].map((x) => x.textContent)).toEqual(["General"]);
  // General holds Shortcuts as its second tab, which keeps the side list within ten items.
  expect(tabs().map((t) => t.textContent)).toEqual(["General", "Tabs", "Shortcuts", "Changes"]);
  open("shortcuts");
  expect(root.querySelector(".set-layout nav button.row[aria-current]")?.textContent).toBe("General");
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toBe("Shortcuts");
  open("tabs");
  expect(root.querySelector(".set-layout nav button.row[aria-current]")?.textContent).toBe("General");
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toBe("Tabs");
  open("notifications");
  expect([...root.querySelectorAll("h1")].map((x) => x.textContent)).toEqual(["Notifications"]);
  expect(tabs()).toHaveLength(0);
});

it("opens a section on its item and its tab, by whatever address", () => {
  open("models");
  expect(root.querySelector(".set-layout nav button.row[aria-current]")?.textContent).toBe("Agent");
  expect([...root.querySelectorAll("h1")].map((x) => x.textContent)).toEqual(["Agent"]);
  expect(tabs().map((t) => t.textContent)).toEqual(["Access", "Models", "Selection shortcuts", "Connected agents", "Tools for the agent"]);
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toBe("Models");
  // The less-used tabs start after a divider.
  expect(tabs().filter((t) => t.querySelector(".set-tab-adv")).map((t) => t.textContent)).toEqual(["Connected agents"]);
  open("mcp");
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toBe("Connected agents");
  open("vault");
  expect(root.querySelector(".set-layout nav button.row[aria-current]")?.textContent).toBe("Privacy and security");
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toBe("Vault");
});

it("moves between an item's sections with its tabs, and opens an item on its first tab", () => {
  open("appearance");
  expect(tabs().map((t) => t.textContent)).toEqual(["Look", "Menu bar"]);
  const menuBar = tabs()[1];
  if (!menuBar) throw new Error("Expected the Menu bar tab");
  act(() => menuBar.click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "menubar" });
  expect(tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toBe("Menu bar");
  expect(root.querySelector(".set-layout nav button.row[aria-current]")?.textContent).toBe("Appearance");
  const rows = [...root.querySelectorAll<HTMLButtonElement>(".set-layout nav button.row")];
  const advanced = rows.find((row) => row.textContent === "Advanced");
  if (!advanced) throw new Error("Expected the Advanced settings row");
  act(() => advanced.click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "engine" });
  expect(tabs().map((t) => t.textContent)).toEqual(["Browser engine", "Background tasks", "Diagnostics", "Developer", "Labs"]);
});

it("lists Hand-off as a tab only while it is the section shown (the Cairn lab is off)", () => {
  open("relay");
  expect(tabs().map((t) => t.textContent)).toEqual(["Use Mini remotely", "Channels"]);
  open("handoff");
  expect(tabs().map((t) => t.textContent)).toEqual(["Use Mini remotely", "Channels", "Hand-off"]);
});

it("finds a section by its tab's name and by its item's name", async () => {
  await type("devices and remote");
  const opts = [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')].map((o) => o.textContent);
  expect(opts.slice(0, 2)).toEqual(["Devices and remote access › Use Mini remotely", "Devices and remote access › Channels"]);
});

it("shows a result by the row's own name, whatever word found it", async () => {
  await type("dark");
  expect(root.querySelector('#set-hits [role="option"] .a')?.textContent).toBe("Theme");
});

it("says in one line when Mini has no such setting, with the closest ones to pick", async () => {
  await type("language");
  expect(root.querySelector(".set-near")?.textContent).toBe("Mini has no language setting yet. It is in English.");
  expect(root.querySelector('[role="listbox"]')).toBeNull();
  expect(root.querySelector("nav button.row")).toBeNull();
  await type("battery");
  expect(root.querySelector(".set-near")?.textContent).toMatch(/^Mini has no battery setting/);
  key("Enter");
  expect(navigate).toHaveBeenCalledWith("settings", { section: "tabs", row: "tab-sleep" });
});
