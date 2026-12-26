// @vitest-environment happy-dom
// Settings search with room beside the list: the results as a page (FoundPane.tsx). The short list has search.ui.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { apps } from "../../state/store";
import { must } from "../../testSupport";
import { SettingsPage } from "./index";
import { RECENT_KEY } from "./settingsRecent";

let root: HTMLElement;
const navigate = vi.fn(), toast = vi.fn();
const manifest = { id: "dev.mini.browser", name: "Browser", version: "1.0.0", settings: [
  { key: "engine", title: "Search engine", type: "enum", options: ["google", "bing"], default: "google" },
  { key: "bar", title: "Bookmarks bar", type: "boolean", default: false, description: "Your bookmarks under the address." },
] };
const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search settings"]'));
const rows = () => [...root.querySelectorAll<HTMLElement>("#set-found [role='row'][id]")];
const names = () => rows().map((r) => r.querySelector(".found-open, .found-direct-t")?.textContent);
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); }
const key = (k: string, more: KeyboardEventInit = {}) => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });

beforeEach(async () => {
  localStorage.removeItem(RECENT_KEY);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1100);
  const info = { id: "dev.mini.browser", version: "1.0.0", enabled: true, manifest };
  vi.spyOn(api, "apps").mockResolvedValue([info] as never);
  vi.spyOn(api, "settings").mockResolvedValue({ engine: "google", bar: false } as never);
  apps.value = [info] as never;
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => render(h(SettingsPage, { params: { section: "general" }, navigate, toast } as never), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("shows the results as a page, by place, and gives the page back when the field is emptied", async () => {
  await type("dark");
  expect(root.querySelector("#set-hits")).toBeNull();
  expect(root.querySelector(".found h1")?.textContent).toBe("Results for “dark”");
  expect(names()).toContain("Theme");
  expect(root.querySelector<HTMLElement>(".set-under")?.hidden).toBe(true);
  const places = [...root.querySelectorAll<HTMLButtonElement>(".found-place")];
  expect(places.map((p) => p.querySelector(".t")?.textContent)).toEqual(expect.arrayContaining(["All results", "Appearance", "Labs"]));
  await act(async () => must(places.find((p) => p.textContent?.includes("Labs"))).click());
  expect([...root.querySelectorAll(".found-card-t")].map((t) => t.textContent)).toEqual(["Labs"]);
  await key("Escape");
  expect(root.querySelector(".found")).toBeNull();
  expect(root.querySelector<HTMLElement>(".set-under")?.hidden).toBe(false);
});

it("keeps the keyboard in the field: arrows choose, Return opens the row, and the results can be had back", async () => {
  await type("dark");
  expect(field().getAttribute("aria-controls")).toBe("set-found");
  expect(field().getAttribute("aria-activedescendant")).toBe(must(rows()[0]).id);
  await key("ArrowDown");
  expect(must(rows()[1]).getAttribute("aria-selected")).toBe("true");
  await key("ArrowUp"); await key("Enter");
  expect(navigate).toHaveBeenCalledWith("settings", { section: "appearance", row: "theme" });
  expect(field().value).toBe("");
  await act(async () => must(root.querySelector<HTMLButtonElement>(".found-back button")).click());
  expect(field().value).toBe("dark");
});

it("finds an app's own settings, changes one where it stands and opens one on the app's page", async () => {
  const now = { engine: "google", bar: false };
  vi.mocked(api.settings).mockImplementation((async () => ({ ...now })) as never);
  const kept = vi.spyOn(api, "saveSettings").mockImplementation((async (_id: string, v: object) => Object.assign(now, v)) as never);
  await type("bookmarks bar");
  const bar = must(rows().find((r) => r.querySelector(".found-open")?.textContent === "Bookmarks bar"));
  const flip = must(bar.querySelector<HTMLButtonElement>('[role="switch"]'));
  expect(flip.getAttribute("aria-checked")).toBe("false");
  await act(async () => flip.click()); await settle();
  expect(kept).toHaveBeenCalledWith("dev.mini.browser", { bar: true });
  expect(bar.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
  await type("search engine"); await key("Enter");
  expect(navigate).toHaveBeenCalledWith("library", expect.objectContaining({ appId: "dev.mini.browser", section: "settings", row: "engine" }));
});

it("offers the setting and the value typed out, in one press", async () => {
  await type("text size large");
  expect(names()[0]).toBe("Text size: Large");
  expect(root.querySelector(".found-direct button")?.textContent).toBe("Set it");
});

it("says so when nothing matches, with words that do", async () => {
  await type("qqqzzz");
  expect(root.querySelector(".found")?.textContent).toContain("No settings match “qqqzzz”.");
  expect(field().getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelector("nav button.row")).not.toBeNull();
  for (const w of [...root.querySelectorAll<HTMLButtonElement>(".found-try button")].map((b) => b.textContent ?? "")) {
    await type(w);
    expect(rows().length, w).toBeGreaterThan(0);
  }
});
