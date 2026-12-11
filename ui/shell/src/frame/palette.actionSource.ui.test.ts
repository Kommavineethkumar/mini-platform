// @vitest-environment happy-dom
// A plugin's action reaches the palette with its kind as a badge in the row, and the badge is searchable.
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";

const action = (id: string, appId: string): ActionInfo =>
  ({ id, title: "Add a note", sideEffect: "none", handler: "worker", appId, appName: "Notes" }) as unknown as ActionInfo;

// Real store, real manifests: a plugin has no views and no `entry.ui`, so it is not in `launcherApps`.
async function seed() {
  const { apps } = await import("../state/store");
  apps.value = [
    { id: "dev.mini.notes", kind: "app", enabled: true, scope: { kind: "user" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], entry: { ui: "ui/index.html" } } },
    { id: "dev.acme.vim", kind: "plugin", enabled: true, scope: { kind: "user" }, manifest: { name: "Vim", views: [], entry: { worker: "worker.js" } } },
  ] as unknown as typeof apps.value;
}

describe("palette action rows", () => {
  it("badge an Add-on's action, so it cannot pass for the app it is named after", async () => {
    await seed();
    const { buildItems } = await import("./Palette");
    const items = buildItems([action("dev.mini.notes.add", "dev.mini.notes"), action("dev.acme.vim.add", "dev.acme.vim")]);
    const own = items.find((i) => i.id === "action:dev.mini.notes.add");
    const addon = items.find((i) => i.id === "action:dev.acme.vim.add");
    expect(own?.sub).toBe("dev.mini.notes.add");
    expect(addon?.sub).toBe("Add-on · dev.acme.vim.add");
    expect(addon?.keywords).toContain("Add-on");
    expect(own?.keywords).not.toContain("Add-on");
  }, 30_000);
});
