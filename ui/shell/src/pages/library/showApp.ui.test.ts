// @vitest-environment happy-dom
// `library {tab: "apps", show: <package id>}`: Settings' "Add Platform tools" lands on that app's details in the Library.
// The details open; nothing is installed until the person presses Install there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { LibraryPage } from ".";
import { api } from "../../api/client";
import type { RichEntry } from "./logic";

const ID = "dev.mini.platform";
const entry = (packageId: string, name: string, o: Partial<RichEntry> = {}): RichEntry => ({
  packageId, version: "1.0.0", name, publisher: "Mini", description: `${name} does one thing`,
  category: "productivity", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const show = async (params: Record<string, unknown>) => {
  const navigate = vi.fn();
  await act(async () => render(h(LibraryPage, { params, navigate, openApp: vi.fn(), toast: vi.fn() }), root));
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return navigate;
};
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');

describe("the Library opened at one app", () => {
  it("opens that app's details and installs nothing", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry("dev.test.notes", "Notes"), entry(ID, "Platform tools")], uncheckedUpdates: [] });
    const install = vi.spyOn(api, "install").mockRejectedValue(new Error("No installation expected"));
    await show({ tab: "apps", show: ID });
    await vi.waitFor(() => expect(sheet()?.textContent).toContain("Platform tools"));
    expect(install).not.toHaveBeenCalled();
  });

  it("shows the Apps tab as usual when the catalogue does not have it, or no app was named", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry("dev.test.notes", "Notes")], uncheckedUpdates: [] });
    await show({ tab: "apps", show: ID });
    await vi.waitFor(() => expect(root.textContent).toContain("Notes"));
    expect(sheet()).toBeNull();
  });

  it("does not open details for an app that is already installed", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry(ID, "Platform tools", { installed: true })], uncheckedUpdates: [] });
    await show({ tab: "apps", show: ID });
    await vi.waitFor(() => expect(root.textContent).toContain("Platform tools"));
    expect(sheet()).toBeNull();
  });

  it("an app's own page asked for with `show` gives its details instead when it is not installed", async () => {
    vi.spyOn(api, "apps").mockResolvedValue([] as never);
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry(ID, "Platform tools")], uncheckedUpdates: [] });
    await show({ appId: ID, section: "data", show: ID });
    await vi.waitFor(() => expect(sheet()?.textContent).toContain("Platform tools"));
  });
});
