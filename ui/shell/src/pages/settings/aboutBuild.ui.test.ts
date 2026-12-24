// @vitest-environment happy-dom
// SET-31 / UPD-03, rendered: Settings › About › This build (Version with Copy version, Build, Host, Engine) and the Updates
// row that says updates are manual and opens the release page. Copy goes to the clipboard only: no request is made for it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { About, BuildRows, ManualUpdates, VersionRow, type BuildDeps } from "./About";
import { status } from "../../state/store";

const SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
let root: HTMLElement;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
let copied: string[];
let deps: BuildDeps;
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const row = (id: string) => root.querySelector<HTMLElement>(`[data-setting="${id}"]`);

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  copied = [];
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this test"))));
  deps = {
    engines: vi.fn(async () => [{ id: "system", family: "webkit" as const, label: "Built-in", builtIn: true, installed: true, downloaded: true, available: true, features: {}, current: true }]),
    copy: vi.fn(async (t: string) => { copied.push(t); }),
    shellOs: () => "mac",
  };
  status.value = { version: "1.4.2", api: "v1", shellBuild: SHA, role: "desktop", profile: "/Users/ana/Secret plan", uptimeMs: 1, portals: [] } as never;
});
afterEach(() => { act(() => render(null, root)); root.remove(); status.value = null; vi.unstubAllGlobals(); });

it("shows Version, Build, Host and Engine from what the shell already knows", async () => {
  act(() => render(h("div", null, h(VersionRow, { deps }), h(BuildRows, { deps })), root));
  await settle();
  expect(row("about-version")?.textContent).toContain("Mini 1.4.2");
  expect(row("about-build")?.textContent).toContain(`Shell ${SHA.slice(0, 12)} · macOS`);
  expect(row("about-host")?.textContent).toContain("mini-host 1.4.2 · API v1 · the desktop app");
  expect(row("about-engine")?.textContent).toContain("System web view");
});

it("Copy details for a report puts the build facts and counts on the clipboard, says so, and sends nothing", async () => {
  act(() => render(h("div", null, h(VersionRow, { deps }), h(BuildRows, { deps })), root));
  await settle();
  await act(async () => { must(row("about-version")?.querySelector("button")).click(); });
  await settle();
  expect(copied).toHaveLength(1);
  expect(copied[0]).toContain("Mini 1.4.2");
  expect(copied[0]).toContain(`shell ${SHA}`);
  expect(copied[0]).toContain("Engine: System web view");
  expect(copied[0]).toMatch(/This window: \d+ panes? · \d+ app frames?/);
  expect(copied[0]?.match(/Engine/g)).toHaveLength(1);
  // Nothing of the person's: not the folder, a workspace or an app's name.
  expect(copied[0]).not.toMatch(/ana|Secret|Users|@/);
  expect(root.querySelector('[role="status"]')?.textContent).toContain("Copied. Versions and counts only");
  expect(fetch).not.toHaveBeenCalled();
});

it("says when the clipboard refused, and hides the Engine row when the host lists no engines", async () => {
  deps.copy = vi.fn(async () => { throw new Error("denied"); });
  deps.engines = vi.fn(async () => { throw new Error("older host"); });
  act(() => render(h("div", null, h(VersionRow, { deps }), h(BuildRows, { deps })), root));
  await settle();
  expect(row("about-engine")).toBeNull();
  await act(async () => { must(row("about-version")?.querySelector("button")).click(); });
  await settle();
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Mini could not copy to the clipboard.");
});

it("starts with one card of three rows, and keeps the rest a press away", async () => {
  act(() => render(h(About, {}), root));
  await settle();
  const first = must(root.querySelector<HTMLElement>(".set-group"));
  expect([...first.querySelectorAll<HTMLElement>(".set-row")].map((r) => r.dataset.setting)).toEqual(["about-version", "app-update", "data-location"]);
  const folds = [...root.querySelectorAll<HTMLDetailsElement>("details[data-more]")];
  expect(folds.map((d) => [d.dataset.more, d.open])).toEqual([["about-more", false], ["about-notices", false]]);
  for (const id of ["app-update-auto", "app-update-manual", "about-build", "about-host", "data-uninstall", "data-delete"]) expect(folds[0]?.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
  for (const id of ["licence", "notice"]) expect(folds[1]?.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
});

it("the Updates row says how updates install and links the release page it already has", () => {
  act(() => render(h(ManualUpdates, { repo: "mini/mini", available: null }), root));
  const a = must(row("app-update-manual")?.querySelector("a"));
  expect(row("app-update-manual")?.textContent).toContain("Mini never downloads or installs an update by itself");
  expect(a.textContent).toBe("Open release page");
  expect(a.getAttribute("href")).toBe("https://github.com/mini/mini/releases");
  expect(a.getAttribute("rel")).toContain("noopener");
});

it("links the newer version's page when there is one, and offers no link when the build names no release page", () => {
  act(() => render(h(ManualUpdates, { repo: "mini/mini", available: { url: "https://github.com/mini/mini/releases/tag/v1.5.0" } }), root));
  expect(must(row("app-update-manual")?.querySelector("a")).getAttribute("href")).toBe("https://github.com/mini/mini/releases/tag/v1.5.0");
  act(() => render(h(ManualUpdates, { repo: undefined, available: null }), root));
  expect(row("app-update-manual")?.querySelector("a")).toBeNull();
  expect(row("app-update-manual")?.textContent).toContain("names no release page");
});
