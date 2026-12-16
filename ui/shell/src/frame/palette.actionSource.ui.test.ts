// @vitest-environment happy-dom
// A plugin's action reaches the palette with its kind as a badge in the row, and the badge is searchable.
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";

const action = (id: string, appId: string, appName = "Notes", title = "Add a note"): ActionInfo =>
  ({ id, title, sideEffect: "none", handler: "worker", appId, appName }) as unknown as ActionInfo;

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
    const items = buildItems([action("dev.mini.notes.add", "dev.mini.notes"), action("dev.acme.vim.add", "dev.acme.vim", "Vim")]);
    const own = items.find((i) => i.id === "action:dev.mini.notes.add");
    const addon = items.find((i) => i.id === "action:dev.acme.vim.add");
    expect(own?.sub).toBe("Notes");
    expect(addon?.sub).toBe("Add-on · Vim");
    expect(addon?.keywords).toContain("Add-on");
    expect(own?.keywords).not.toContain("Add-on");
  }, 30_000);

  it("show the name a plugin gives its own action, keep the badge, and still run the real action", async () => {
    await seed();
    const { recordPluginCommands, keepPluginCommands } = await import("../state/contributions");
    const { buildItems } = await import("./Palette");
    recordPluginCommands("dev.acme.vim", {
      extends: [{ app: "mini.shell", point: "palette.commands", range: "^1.0.0" }],
      actions: [{ id: "dev.acme.vim.add" }],
      contributes: { "palette.commands": [{ id: "jot", title: "Jot in Vim", description: "Quick jot", action: "dev.acme.vim.add" }] },
    });
    try {
      const a = action("dev.acme.vim.add", "dev.acme.vim", "Vim");
      const item = buildItems([a]).find((i) => i.id === "action:dev.acme.vim.add");
      expect(item?.title).toBe("Jot in Vim");
      expect(item?.sub).toBe("Add-on · Vim");
      expect(item?.keywords).toEqual(expect.arrayContaining(["Quick jot", "Add a note", "Add-on"]));
      expect(item?.data).toBe(a);
      // Another plugin's action of the same id is not renamed.
      expect(buildItems([action("dev.acme.vim.add", "dev.mini.notes")])[0]?.title).toBe("Add a note");
    } finally {
      keepPluginCommands(new Set());
    }
  });

  it("name the app under an action, not its id, and still find it by its words or its id", async () => {
    await seed();
    const { buildItems } = await import("./Palette");
    const { rankItems } = await import("../state/rank");
    const mute = action("browser.site.mute.v1", "dev.mini.browser", "Browser", "Mute or unmute this site");
    const items = buildItems([mute, action("dev.mini.notes.add", "dev.mini.notes")]);
    const row = items.find((i) => i.id === "action:browser.site.mute.v1");
    expect(row?.sub).toBe("Browser");
    expect(row?.sub).not.toContain("browser.site.mute.v1");
    expect(rankItems(items, "mute")[0]?.id).toBe("action:browser.site.mute.v1");
    expect(rankItems(items, "browser.site.mute").map((i) => i.id)).toContain("action:browser.site.mute.v1");
    // An action whose app has no name falls back to the app id, never to an empty line.
    expect(buildItems([action("x.go", "dev.x", "")])[0]?.sub).toBe("dev.x");
  });
});
