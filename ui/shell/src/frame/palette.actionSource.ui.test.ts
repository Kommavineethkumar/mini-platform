// @vitest-environment happy-dom
// A plugin's action reaches the palette with its kind as a badge in the row, and the badge is searchable.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo } from "@mini/types";

vi.mock("../state/launcher", async (orig) => {
  const real = await orig<typeof import("../state/launcher")>();
  const { signal } = await import("@preact/signals");
  const apps = signal([
    { id: "dev.mini.notes", kind: "app", manifest: { name: "Notes", views: [] } },
    { id: "dev.acme.vim", kind: "plugin", manifest: { name: "Notes", views: [] } },
  ]);
  return { ...real, launcherApps: apps };
});

const action = (id: string, appId: string): ActionInfo =>
  ({ id, title: "Add a note", sideEffect: "none", handler: "worker", appId, appName: "Notes" }) as unknown as ActionInfo;

describe("palette action rows", () => {
  it("badge an Add-on's action, so it cannot pass for the app it is named after", async () => {
    const { buildItems } = await import("./Palette");
    const items = buildItems([action("dev.mini.notes.add", "dev.mini.notes"), action("dev.acme.vim.add", "dev.acme.vim")]);
    const own = items.find((i) => i.id === "action:dev.mini.notes.add");
    const addon = items.find((i) => i.id === "action:dev.acme.vim.add");
    expect(own?.sub).toBe("dev.mini.notes.add");
    expect(addon?.sub).toBe("Add-on · dev.acme.vim.add");
    expect(addon?.keywords).toContain("Add-on");
    expect(own?.keywords).not.toContain("Add-on");
  });
});
