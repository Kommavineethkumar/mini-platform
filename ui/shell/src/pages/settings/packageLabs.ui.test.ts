// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CatalogEntry } from "@mini/types";
import { api, type ShellApp } from "../../api/client";
import { apps, catalogVersion } from "../../state/store";
import { PackageLabs } from "./PackageLabs";

const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const root = document.createElement("div");
const entry: CatalogEntry = {
  packageId: "test.example.quote", name: "Quote", source: "portal:team", category: "labs",
  description: "Format text", version: "1.0.0", installed: false, updateAvailable: false,
  publisher: "Example", availability: "available", scopeKind: "user",
};
const local = { id: entry.packageId, version: "1.0.0", enabled: false, source: entry.source, manifest: entry } as unknown as ShellApp;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { act(() => render(h(PackageLabs, props), root)); await settle(); };
const buttons = () => Array.from(root.querySelectorAll("button"), (b) => b.textContent);

beforeEach(() => { props.navigate.mockReset(); apps.value = []; });
afterEach(() => { act(() => render(null, root)); apps.value = []; vi.restoreAllMocks(); });

it("opens the exact offer in Library and drops withdrawn entries", async () => {
  const catalog = vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry] });
  await mount();
  expect(buttons()).toEqual(["Review"]);
  root.querySelector("button")?.click();
  expect(props.navigate).toHaveBeenCalledWith("library", { tab: "apps", offerKey: "portal:team:test.example.quote", at: expect.any(Number) });
  catalog.mockResolvedValue({ entries: [] });
  act(() => { catalogVersion.value++; });
  await settle();
  expect(root.textContent).toBe("");
});

it("honours explicit channels over categories and ignores ordinary packages", async () => {
  vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [
    { ...entry, releaseChannel: "stable" },
    { ...entry, packageId: "com.other", name: "Other", category: "tools" },
    { ...entry, packageId: "com.beta", name: "Beta Preview", category: "tools", releaseChannel: "beta" },
  ] });
  await mount();
  expect(root.textContent).toContain("Beta Preview");
  expect(root.textContent).not.toMatch(/Other|Quote/);
  expect(buttons()).toEqual(["Review"]);
});

it("keeps disabled installs manageable offline and never offers an unrelated publisher's update", async () => {
  apps.value = [local];
  const catalog = vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [{ ...entry, updateAvailable: true, source: "portal:other" }] });
  await mount();
  expect(buttons()).toEqual(["Manage"]);
  catalog.mockRejectedValue(new Error("offline"));
  act(() => { catalogVersion.value++; });
  await settle();
  expect(root.textContent).toContain("1.0.0 · Off");
  expect(buttons()).toEqual(["Retry", "Manage"]);
  root.querySelectorAll("button")[1].click();
  expect(props.navigate).toHaveBeenCalledWith("library", { appId: entry.packageId });
});

it("allows reviewing an installed experiment's promotion to stable", async () => {
  apps.value = [local];
  vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [
    { ...entry, installed: true, version: "2.0.0", releaseChannel: "stable", updateAvailable: true },
  ] });
  await mount();
  expect(buttons()).toEqual(["Review update", "Manage"]);
  expect(root.textContent).toContain("stable 2.0.0 available");
});
