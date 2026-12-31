// @vitest-environment happy-dom
// UPD-07, Settings › About › Where your data lives, and Privacy's line pointing to it. The folder is the host's own report
// (status.profile); Copy path copies exactly it; Show in folder exists only for the log folder, whose reveal route the host
// already has; there is no Delete button because the host has no delete-data endpoint; with no path, the page says so.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { DataDetails, DataFolder, type DataLocationDeps } from "./AboutData";
import { DataLocationLink } from "./Privacy";
import { SettingsPage } from "./index";
import { status } from "../../state/store";

let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const q = (sel: string) => root.querySelector<HTMLElement>(sel);
const text = (sel: string) => q(sel)?.textContent ?? "";
const click = (sel: string) => q(sel)?.click();
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const buttonsIn = (row: string) => [...root.querySelectorAll<HTMLElement>(`[data-setting="${row}"] button`)].map((b) => b.textContent?.trim());
const setStatus = (profile: string | undefined, relaySession?: string) => {
  status.value = { version: "1.4.2", role: "desktop", profile, uptimeMs: 1, portals: [], relaySession } as never;
};
let deps: DataLocationDeps & { copied: string[]; revealed: number };

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  const copied: string[] = [];
  deps = {
    copied, revealed: 0,
    logDir: vi.fn(async () => "/home/ana/.local/state/mini/logs"),
    revealLogs: vi.fn(async () => { deps.revealed++; }),
    copy: vi.fn(async (t: string) => { copied.push(t); }),
    shellOs: () => "linux",
  };
});
afterEach(() => { act(() => render(null, root)); root.remove(); status.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shows the profile folder the host reports, where it came from, and the log folder", async () => {
  setStatus("/home/ana/.local/share/mini");
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  expect(text('[data-path="profile"]')).toBe("/home/ana/.local/share/mini");
  expect(text('[data-setting="data-location"]')).toContain("one folder on this computer");
  expect(text('[data-setting="data-location"]')).not.toContain("This is the usual place");
  act(() => click('[data-setting="data-location"] .set-help-btn'));
  expect(text('[data-setting="data-location"]')).toContain("This is the usual place");
  expect(text('[data-path="logs"]')).toBe("/home/ana/.local/state/mini/logs");
});

it("says a folder outside the usual place was chosen at start", async () => {
  setStatus("/srv/mini-home");
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  act(() => click('[data-setting="data-location"] .set-help-btn'));
  expect(text('[data-setting="data-location"]')).toContain("MINI_HOME or --profile");
});

it("copies exactly the reported path and says so", async () => {
  setStatus("/Users/ana/Library/Application Support/Mini");
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  const said = root.querySelector('[role="status"]');
  expect(said?.textContent).toBe("");
  await act(async () => { click('[data-setting="data-location"] button:not(.set-help-btn)'); });
  await settle();
  expect(deps.copied).toEqual(["/Users/ana/Library/Application Support/Mini"]);
  expect(text('[role="status"]')).toBe("Copied the profile folder path.");
  expect(root.querySelector('[role="status"]')).toBe(said); // there before its words, or they are not read out
  // A Mac path gets Mac words, whatever the shell said.
  expect(text('[data-setting="data-location"]')).toContain("this Mac");
  expect(text("[data-steps]")).toContain("Go to Folder");
});

it("says when copying fails", async () => {
  setStatus("/home/ana/.local/share/mini");
  deps.copy = vi.fn(async () => { throw new Error("blocked"); });
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  await act(async () => { click('[data-setting="data-location"] button:not(.set-help-btn)'); });
  await settle();
  expect(text('[role="status"]')).toBe("Mini could not copy the profile folder path.");
});

it("offers Show in folder only for the log folder, through the host's existing reveal route", async () => {
  setStatus("/home/ana/.local/share/mini");
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  expect(buttonsIn("data-location")).toEqual(["?", "Copy path"]);
  expect(buttonsIn("data-logs")).toEqual(["Copy path", "Show in folder"]);
  await act(async () => { button("Show in folder")?.click(); });
  await settle();
  expect(deps.revealed).toBe(1);
  await act(async () => { root.querySelectorAll<HTMLButtonElement>('[data-setting="data-logs"] button')[0]?.click(); });
  await settle();
  expect(deps.copied).toEqual(["/home/ana/.local/state/mini/logs"]);
});

it("shows the host's message when the folder cannot be opened", async () => {
  setStatus("/home/ana/.local/share/mini");
  deps.revealLogs = vi.fn(async () => { throw new Error("This computer cannot open a folder window from Mini."); });
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  await act(async () => { button("Show in folder")?.click(); });
  await settle();
  expect(text('[data-setting="data-logs"] [role="status"]')).toContain("cannot open a folder window");
});

it("leaves the log row out when the host reports no log folder, and the steps do not mention one", async () => {
  setStatus("/home/ana/.local/share/mini");
  deps.logDir = vi.fn(async () => { throw new Error("no"); });
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  expect(root.querySelector('[data-setting="data-logs"]')).toBeNull();
  expect(text("[data-steps]")).not.toContain("log folder");
});

it("explains uninstall and removal by hand, with no Delete data button", async () => {
  setStatus("/home/ana/.local/share/mini");
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  expect(text('[data-setting="data-uninstall"]')).toContain("Uninstalling Mini keeps this folder");
  const del = text('[data-setting="data-delete"]');
  expect(del).toContain("Mini has no Delete data button");
  expect(del).toContain("cannot be undone");
  expect(root.querySelectorAll("[data-steps] li").length).toBe(5);
  expect([...root.querySelectorAll("button")].some((b) => /delete/i.test(b.textContent ?? ""))).toBe(false);
  expect(root.querySelector("input")).toBeNull();
});

it("says so, and guesses nothing, when the host reports no path", async () => {
  setStatus(undefined);
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  expect(root.textContent).toContain("Mini did not report where it keeps its data");
  expect(root.textContent).not.toContain(".local/share");
  expect(root.textContent).not.toContain("Application Support");
  expect(root.querySelector("button")).toBeNull();
  expect(deps.logDir).not.toHaveBeenCalled();
  setStatus("   ");
  await settle();
  expect(root.textContent).toContain("did not report");
});

it("over Relay names the computer Mini runs on and offers no window on it", async () => {
  setStatus("/home/ana/.local/share/mini", "rs_1");
  act(() => render(h("div", null, h(DataFolder, { deps }), h(DataDetails, { deps })), root));
  await settle();
  expect(text('[data-setting="data-location"]')).toContain("the computer Mini runs on");
  expect(button("Show in folder")).toBeUndefined();
});

it("Privacy points to the section in About", () => {
  const navigate = vi.fn();
  act(() => render(h(DataLocationLink, { navigate }), root));
  expect(text('[data-setting="data-location-link"]')).toContain("Where your data lives");
  act(() => button("Show in About")?.click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "about", row: "data-location" });
  act(() => render(h(DataLocationLink, { navigate: undefined }), root));
  expect(root.textContent).toContain("Settings › About");
});

it("Settings lights the row a link names when the route changes, not only on a search pick", async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  setStatus("/home/ana/.local/share/mini");
  const navigate = vi.fn();
  act(() => render(h(SettingsPage, { params: { section: "privacy" }, navigate, toast: vi.fn() } as never), root));
  await settle();
  act(() => render(h(SettingsPage, { params: { section: "about", row: "data-location" }, navigate, toast: vi.fn() } as never), root));
  await settle();
  const row = root.querySelector('[data-setting="data-location"]');
  expect(row).not.toBeNull();
  expect(row?.classList.contains("set-flash")).toBe(true);
});
