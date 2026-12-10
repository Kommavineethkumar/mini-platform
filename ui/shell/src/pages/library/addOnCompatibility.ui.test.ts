// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { api } from "../../api/client";
import { apps } from "../../state/store";
import { AppDetail } from "./AppDetail";
import { AppSettings } from "./AppSettings";
import { InstallFlow, ReadyDialog } from "./InstallFlow";
import { affectedAddOns, dataLinks, matchPoint } from "./extensionMatches";
import type { RichEntry } from "./logic";

const link = { app: "dev.test.reader", point: "reader.tools", range: "^1.0.0" };
const point = { id: link.point, title: "Tools", version: "1.1.0", ui: { slot: "toolbar-item", mode: "data" }, calls: [{ id: "format" }] } as const;
const fixture = (id: string, name: string, extra: object, kind = "app") => ({
  id, version: "7.0.0", kind, scope: { kind: "user" }, source: "local", enabled: true, required: false, settings: {}, grants: [],
  uninstallReview: { keep: "keep", purge: "purge" },
  manifest: { id, name, version: "7.0.0", publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [], ...extra },
}) as unknown as Awaited<ReturnType<typeof api.app>>;
const host = fixture(link.app, "Reader", { extensionPoints: [point] });
const plugin = fixture("dev.test.quote", "Quote", {
  extends: [link], contributes: { [link.point]: [{ id: "quote", title: "Quote", handlers: { format: "quote.format" } }] },
}, "plugin");
const listing = (a: InstalledApp) => ({
  packageId: a.id, name: a.manifest.name, version: a.version, kind: a.kind, manifest: a.manifest, source: "local", category: "Tools", installed: false,
}) as RichEntry;
const update = listing(fixture(host.id, "Reader", { extensionPoints: [{ ...point, version: "2.0.0" }] }));
let root: HTMLElement;
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label)!;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "apps").mockImplementation(async () => apps.value as InstalledApp[]);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove(); apps.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("compares the point's own range and calls, independently of app version and legacy pack links", () => {
  expect(dataLinks({ extends: [link] })).toHaveLength(0);
  expect(matchPoint(plugin.manifest, link, host)).toBe("compatible");
  expect(matchPoint(plugin.manifest, link, fixture(host.id, "Reader", {}))).toBe("point");
  expect(matchPoint(plugin.manifest, link, fixture(host.id, "Reader", { extensionPoints: [{ ...point, calls: [{ id: "other" }] }] }))).toBe("calls");
  expect(affectedAddOns(update, [host, plugin])).toEqual(["Quote"]);
  expect(affectedAddOns(listing(host), [host, plugin])).toEqual([]);
  expect(affectedAddOns(update, [host, { ...plugin, enabled: false }])).toEqual([]);
});

it("offers to review the missing host separately without installing either package", async () => {
  const onRelated = vi.fn(), onGet = vi.fn(), install = vi.spyOn(api, "install");
  act(() => render(h(AppDetail, { entry: listing(plugin), all: [listing(host)], tree: undefined, onClose: vi.fn(), onRelated, onGet, onSettings: vi.fn(), onUpdate: vi.fn() }), root));
  await settle();
  expect(document.querySelector('[data-match="missing"]')?.textContent).toContain("Dormant");
  act(() => button("Review Reader").click());
  expect(onRelated).toHaveBeenCalledWith(listing(host));
  expect(onGet).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
});

it("shows an installed add-on as dormant while the host is off, then rechecks on re-enable and upgrade", async () => {
  apps.value = [plugin, { ...host, enabled: false }];
  act(() => render(h(ReadyDialog, { app: plugin, reach: [], name: "Quote", tree: undefined, onDone: vi.fn() }), root));
  await settle();
  const match = () => document.querySelector("[data-match]")?.getAttribute("data-match");
  expect(match()).toBe("disabled");
  act(() => { apps.value = [plugin, host]; });
  await settle();
  expect(match()).toBe("compatible");
  act(() => { apps.value = [plugin, { ...host, manifest: update.manifest! as InstalledApp["manifest"] }]; });
  await settle();
  expect(match()).toBe("version");
  act(() => { apps.value = [plugin]; });
  await settle();
  expect(match()).toBe("missing");
});

it("warns before even an update that needs no permission review and lets the user keep the current version", async () => {
  apps.value = [plugin, host];
  const updateApp = vi.spyOn(api, "updateApp"), onClose = vi.fn();
  const target = { entry: update, name: "Reader", appId: host.id, updating: host, source: {} };
  act(() => render(h(InstallFlow, { target, tree: undefined, onClose, onDone: vi.fn(), toast: vi.fn() }), root));
  await settle();
  expect(document.body.textContent).toContain("Quote");
  act(() => button("Keep current version").click());
  expect(onClose).toHaveBeenCalled();
  expect(updateApp).not.toHaveBeenCalled();
});

it("lists the affected add-on during uninstall without removing or disabling it", async () => {
  apps.value = [plugin, host];
  vi.spyOn(api, "app").mockResolvedValue(host);
  const uninstall = vi.spyOn(api, "uninstallReviewed").mockResolvedValue({ ok: true }), enable = vi.spyOn(api, "enable");
  act(() => render(h(AppSettings, { appId: host.id, tree: undefined, onBack: vi.fn(), openApp: vi.fn(), toast: vi.fn(), onGone: vi.fn() }), root));
  await settle();
  act(() => button("Uninstall").click());
  expect(document.querySelector('[data-testid="addon-removal"]')?.textContent).toContain("Quote");
  const dialog = document.querySelector('[role="dialog"]')!;
  act(() => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Uninstall")!.click());
  await settle();
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(host.id, "user", "keep", false);
  expect(enable).not.toHaveBeenCalled();
});

it("checks for lost features before applying the host update only on Continue", async () => {
  apps.value = [plugin, host];
  const updateApp = vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: host });
  const target = { entry: update, name: "Reader", appId: host.id, updating: host, source: {} };
  const done = vi.fn();
  act(() => render(h(InstallFlow, { target, tree: undefined, onClose: vi.fn(), onDone: done, toast: vi.fn() }), root));
  await settle();
  expect(updateApp).not.toHaveBeenCalled();
  act(() => button("Continue update").click());
  await settle();
  expect(updateApp).toHaveBeenCalledExactlyOnceWith(host.id, { scope: host.scope });
  expect(done).toHaveBeenCalledWith(host);
});

it("enables and disables only the chosen copy, leaving managed and unrelated installs untouched", async () => {
  const local = { scope: { kind: "workspace", id: "local:test" }, version: "1.0.0", enabled: false, required: false } as const;
  const managed = { ...local, scope: { kind: "org", id: "org:test" }, enabled: true, required: true } as const;
  const other = { ...local, scope: { kind: "workspace", id: "local:other" } } as const;
  apps.value = [host, { ...plugin, installs: [local, managed] }];
  vi.spyOn(api, "app").mockResolvedValue({ ...plugin, installs: [local, managed, other] });
  const enable = vi.spyOn(api, "enable").mockResolvedValue({});
  act(() => render(h(AppSettings, { appId: plugin.id, tree: undefined, onBack: vi.fn(), openApp: vi.fn(), toast: vi.fn(), onGone: vi.fn() }), root));
  await settle();
  const switches = () => [...root.querySelectorAll<HTMLButtonElement>('[role="switch"][aria-label^="Enable Quote"]')];
  expect(switches()).toHaveLength(2);
  act(() => switches()[0]!.click());
  await settle();
  expect(enable).toHaveBeenCalledExactlyOnceWith(plugin.id, false, "user");
  act(() => switches()[1]!.click());
  await settle();
  expect(enable).toHaveBeenLastCalledWith(plugin.id, true, "workspace:local:test");
  expect(enable).toHaveBeenCalledTimes(2);
});
