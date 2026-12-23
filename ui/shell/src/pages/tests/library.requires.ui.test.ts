// @vitest-environment happy-dom
// An app that says it cannot work without something this computer does not offer: the details say what and why, and Install
// steps back to "Install anyway". On a computer that has it, nothing is said and Install is the one primary button.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps } from "../../state";
import { status } from "../../state/store";
import { AppDetail } from "../library/AppDetail";
import type { RichEntry } from "../library/logic";

const lathe = {
  packageId: "fixture.shell", version: "1.0.0", name: "Lathe", publisher: "Fixture", description: "", icon: "", category: "developer",
  scopeKind: "public", availability: "available", source: "local", kind: "app", installed: false, updateAvailable: false,
  manifest: { requires: ["host.pty"], capabilities: [{ id: "host.pty", reason: "Run shells" }], views: [], actions: [] },
} as unknown as RichEntry;

describe("an app that needs what this computer lacks", () => {
  let root: HTMLElement;
  const onGet = vi.fn();
  const open = async (available: boolean) => {
    status.value = { capabilityAvailability: { "host.pty": available ? { available } : { available, reason: "desktop_only" } } } as never;
    await act(async () => render(h(AppDetail, { entry: lathe, all: [], tree: undefined, onGet, onSettings: vi.fn(), onUpdate: vi.fn(), onClose: vi.fn() }), root));
  };
  const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  beforeEach(() => { apps.value = []; root = document.createElement("div"); document.body.append(root); onGet.mockClear(); });
  afterEach(() => { act(() => render(null, root)); root.remove(); status.value = null; });

  it("says what is needed and why, and still lets the person install it", async () => {
    await open(false);
    expect(document.querySelector('[data-testid="app-missing"]')?.textContent).toContain("Needs a terminal. That works only in Mini on a computer.");
    expect(document.querySelector('[data-tag="missing"]')?.textContent?.trim()).toBe("Not on this computer");
    expect(button("Install")).toBeUndefined();
    await act(async () => button("Install anyway")!.click());
    expect(onGet).toHaveBeenCalledTimes(1);
  });

  it("says nothing where the computer offers it, only that the app uses the computer", async () => {
    await open(true);
    expect(document.querySelector('[data-testid="app-missing"]')).toBeNull();
    expect(document.querySelector('[data-tag="computer"]')?.textContent?.trim()).toBe("Uses this computer");
    expect(button("Install")).toBeDefined();
  });
});
