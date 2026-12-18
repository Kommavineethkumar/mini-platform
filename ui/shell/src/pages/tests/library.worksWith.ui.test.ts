// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type ShellApp } from "../../api/client";
import { apps } from "../../state";
import { AppDetail } from "../library/AppDetail";
import type { RichEntry } from "../library/logic";

const exactHost = "fixture.writing-desk";
const addon: RichEntry = {
  packageId: "fixture.markup", version: "1.0.0", name: "Markup Preview", publisher: "Fixture",
  description: "", icon: "", category: "writing", scopeKind: "public", availability: "available",
  source: "local", kind: "plugin", installed: false, updateAvailable: false,
  extends: [{ app: exactHost, point: "markup.preview", range: "*" }],
};
const installed = (id: string, name: string): ShellApp => ({
  id, version: "1.0.0", enabled: true, required: false, source: "fixture", sha256: "0".repeat(64),
  scope: { kind: "user" }, installedAt: 1, dir: "/fixture/app",
  manifest: { id, name, version: "1.0.0", publisher: { id: "fixture", name: "Fixture" }, entry: {}, actions: [], capabilities: [], views: [] },
});

describe("Library add-on dependency disclosure", () => {
  let root: HTMLElement;
  const fetch = vi.fn(async () => { throw new Error("Unexpected direct request"); });
  const onGet = vi.fn();
  const onSettings = vi.fn();
  const onUpdate = vi.fn();
  const onClose = vi.fn();
  const details = async (all: RichEntry[]) => {
    await act(async () => render(h(AppDetail, { entry: addon, all, tree: undefined, onGet, onSettings, onUpdate, onClose }), root));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };
  const dependency = () => document.querySelector('[data-testid="works-with"] li')?.textContent;
  const diagram = () => document.querySelector('[data-testid="addon-diagram"] figcaption')?.textContent;

  beforeEach(() => {
    apps.value = [];
    root = document.createElement("div");
    document.body.append(root);
    fetch.mockClear();
    onGet.mockClear();
    onSettings.mockClear();
    onUpdate.mockClear();
    onClose.mockClear();
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(api, "portal");
    vi.spyOn(api, "shellApps");
  });
  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    apps.value = [];
    expect(api.portal).not.toHaveBeenCalled();
    expect(api.shellApps).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(onGet).not.toHaveBeenCalled();
    expect(onSettings).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses the exact installed host's name even when that host has no catalog listing", async () => {
    apps.value = [installed("fixture.neighbour", "Writing Desk (other app)"), installed(exactHost, "Writing Desk")];
    await details([addon, { ...addon, packageId: "fixture.neighbour", kind: "app", name: "Writing Desk (other app)", extends: [] }]);
    expect(diagram()).toBe("Markup Preview adds to Writing Desk");
    expect(dependency()).toBe("Needs Writing Desk · markup.preview");
  });

  it("keeps a catalog host's name and part without turning that dependency into an installation check", async () => {
    await details([addon, { ...addon, packageId: exactHost, kind: "app", name: "Listed Desk", extends: [] }]);
    expect(diagram()).toContain("Markup Preview adds to Listed Desk");
    expect(dependency()).toBe("Needs Listed Desk · markup.preview");
  });

  it("shows the exact declared host ID when no name for it has been loaded", async () => {
    apps.value = [installed("fixture.neighbour", "Writing Desk")];
    await details([addon]);
    expect(dependency()).toBe("Needs fixture.writing-desk · markup.preview");
  });
});
