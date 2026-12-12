// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { GROUPS, MORE_SECTIONS, SettingsPage, sectionOf, visibleNav } from "./index";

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
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(SettingsPage, { params: { section: "general" }, navigate, toast: vi.fn() } as never), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.removeItem("mini.settings.more"); });

const navRows = () => [...root.querySelectorAll<HTMLButtonElement>(".set-layout nav button.row")];
const moreToggle = () => root.querySelector<HTMLButtonElement>(".set-layout nav button.set-more");

it("keeps navigation selected and navigable", () => {
  const rows = navRows();
  // Simple first: the everyday sections show; the other eleven wait under "More settings".
  expect(rows).toHaveLength(23 - MORE_SECTIONS.size + 1); // Hand-off is listed only with its lab on
  expect(rows.find((row) => row.textContent === "Use Mini remotely")).toBeUndefined();
  expect(rows.find((row) => row.textContent === "General")?.getAttribute("aria-current")).toBe("page");
  act(() => rows.find((row) => row.textContent === "Notifications")!.click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "notifications" });
  expect(rows.find((row) => row.textContent === "Notifications")?.getAttribute("aria-current")).toBe("page");
});

it("shows every section once More settings is open, and remembers it", () => {
  const toggle = moreToggle();
  if (!toggle) throw new Error("no More settings toggle");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.textContent).toBe("More settings");
  act(() => toggle.click());
  const rows = navRows();
  expect(rows).toHaveLength(23);
  expect(rows.find((row) => row.textContent === "Use Mini remotely")).toBeDefined();
  expect(rows.find((row) => row.textContent === "Channels")).toBeDefined();
  expect(moreToggle()?.getAttribute("aria-expanded")).toBe("true");
  expect(moreToggle()?.textContent).toBe("Fewer settings");
  expect(localStorage.getItem("mini.settings.more")).toBe("1");
  act(() => moreToggle()?.click());
  expect(navRows()).toHaveLength(23 - MORE_SECTIONS.size + 1);
  expect(localStorage.getItem("mini.settings.more")).toBeNull();
});

it("lists a More section while it is open, even with More settings closed", () => {
  act(() => render(null, root));
  act(() => render(h(SettingsPage, { params: { section: "labs" }, navigate, toast: vi.fn() } as never), root));
  expect(navRows().find((row) => row.textContent === "Labs")?.getAttribute("aria-current")).toBe("page");
  // Nothing to close while Labs is open, so the toggle stays out of the way.
  expect(moreToggle()).toBeNull();
});

it("keeps every section reachable: the drawn list with More open covers them all", () => {
  const ids = (open: boolean) => visibleNav(true, open).flatMap((n) => ("group" in n ? [] : [n.value]));
  expect(ids(true).sort()).toEqual(GROUPS.flatMap((g) => g.items.map((i) => i.value)).sort());
  for (const id of MORE_SECTIONS) expect(ids(false)).not.toContain(id);
});

it("finds a section under More settings by search, by its old name too", async () => {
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
  expect(opts[0]!.textContent).toContain("Privacy and data");
  expect(opts[0]!.textContent).toContain("Recovery key");
  expect(f.getAttribute("aria-activedescendant")).toBe(opts[0]!.id);
  // The section list gives way to the results while searching.
  expect(root.querySelector("nav button.row")).toBeNull();
  expect(root.querySelector('[role="status"][aria-live="polite"]')!.textContent).toMatch(/sections? match/);
  key("Enter");
  expect(navigate).toHaveBeenCalledWith("settings", { section: "privacy", row: "recovery-key" });
  expect(field().value).toBe("");
});

it("says when nothing matches and Escape clears", async () => {
  await type("qqqzzz");
  expect(root.textContent).toContain('No settings match "qqqzzz".');
  key("Escape");
  expect(field().value).toBe("");
  expect(root.querySelector("nav button.row")).not.toBeNull();
});

it("moves through results with the arrow keys", async () => {
  await type("key");
  const opts = () => [...root.querySelectorAll<HTMLElement>('#set-hits [role="option"]')];
  expect(opts().length).toBeGreaterThan(1);
  key("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).toBe(opts()[1]!.id);
  key("ArrowUp"); key("ArrowUp");
  expect(field().getAttribute("aria-activedescendant")).toBe(opts()[opts().length - 1]!.id);
});

it("groups the sections into eight, each section id still reachable", () => {
  expect(GROUPS.map((g) => g.label)).toEqual(["Appearance", "General", "Notifications", "Voice", "Agent", "Workspace", "Privacy and security", "System"]);
  const ids = GROUPS.flatMap((g) => g.items.map((i) => i.value)).sort();
  expect(ids).toEqual(["about", "accounts", "agent", "agents", "appearance", "channels", "developer", "diagnostics", "engine", "general", "handoff", "labs", "lasso", "mcp-servers", "menubar", "models", "notifications", "privacy", "relay", "running", "shortcuts", "vault", "voice", "workspaces"]);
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
    expect(row!.classList.contains("set-flash")).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(row!.classList.contains("set-flash")).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("jumps to a row in a section that loads late, whichever of the eighteen sections it is in", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await type("add rule");
    const first = root.querySelector<HTMLElement>('#set-hits [role="option"]')!;
    expect(first.textContent).toContain("Agent and access");
    expect(first.textContent).toContain("Add rule");
    key("Enter");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "agent", row: "add-rule" });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const row = root.querySelector<HTMLElement>('[data-setting="add-rule"]');
    expect(row).not.toBeNull();
    expect(row!.classList.contains("set-flash")).toBe(true);
  } finally { vi.useRealTimers(); }
});
