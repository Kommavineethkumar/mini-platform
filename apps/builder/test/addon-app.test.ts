// Pure tests for Mini Add-ons (`kind: "plugin"`) built in Builder: contract validation (`checkManifest`),
// extension point discovery, context-menu (`editor.command`) & command bar (`palette.commands`) manifests,
// live sandbox testing, draft revival, and `.minipkg` zip packaging.
import { checkManifest } from "@mini/sdk/vite";
import { satisfies } from "@mini/sdk/link";
import { menuItemsOf } from "@mini/types/extensionPoints";
import { describe, expect, it } from "vitest";
import {
  ADDON_PRESETS,
  COMMAND_BAR_TARGET,
  EDITOR_TARGET,
  addonActionId,
  addonSurfaceNotes,
  buildAddonDraft,
  discoverExtensionTargets,
  testAddonCommand,
} from "../src/core/addonApp";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { validateDraft } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

describe("Builder Add-on (plugin) builder", () => {
  it("builds contract-valid plugin manifests and packages for every built-in preset", () => {
    for (const preset of ADDON_PRESETS) {
      const draft = buildAddonDraft(
        {
          name: preset.name,
          description: preset.description,
          icon: preset.icon,
          target: preset.target,
          commands: preset.commands,
          capabilities: preset.capabilities,
          sampleInput: preset.sampleInput,
        },
        draftOf("focus"),
        `p-${preset.id}`,
      );
      expect(draft.addon).toBeDefined();
      expect(validateDraft(draft).filter((i) => i.severity === "error")).toEqual([]);
      const manifest = draftToManifest(draft);
      expect(manifest.kind).toBe("plugin");
      expect(manifest.views).toBeUndefined();
      expect(checkManifest(manifest)).toEqual([]);

      const files = unzipStored(installPackage(draft));
      expect(Object.keys(files).sort()).toEqual(["icon.svg", "manifest.json", "worker.js"]);
      expect(files["worker.js"]).toContain("export default {");
      for (const cmd of draft.addon!.commands) {
        expect(files["worker.js"]).toContain(addonActionId(draft.id, cmd.id));
      }
    }
  });

  it("produces Editor context-menu contributions accepted by menuItemsOf", () => {
    const preset = ADDON_PRESETS.find((p) => p.id === "sort-lines")!;
    const draft = buildAddonDraft(
      { name: preset.name, description: preset.description, target: EDITOR_TARGET, commands: preset.commands },
      draftOf("focus"),
      "p-sort",
    );
    const manifest = draftToManifest(draft);
    const items = menuItemsOf(manifest, "dev.mini.editor", { id: "editor.command", version: "1.0.0" }, satisfies);
    expect(items.map((i) => i.title)).toEqual(["Sort lines A to Z", "Remove duplicate lines"]);
    expect(addonSurfaceNotes(draft.addon!).join(" ")).toContain("Editor");
  });

  it("discovers extension points dynamically from installed Mini apps alongside Command bar and Editor", () => {
    const targets = discoverExtensionTargets([
      {
        id: "dev.mini.editor",
        name: "Editor",
        enabled: true,
        manifest: {
          extensionPoints: [{ id: "editor.command", version: "1.0.0", title: "Commands in the More menu", ui: { slot: "context-menu" } }],
        },
      },
      {
        id: "com.acme.notespro",
        name: "Notes Pro",
        enabled: true,
        manifest: {
          extensionPoints: [{ id: "notespro.transform", version: "2.1.0", title: "Note transforms", ui: { slot: "context-menu" } }],
        },
      },
    ]);
    expect(targets.map((t) => `${t.app}:${t.point}`)).toEqual([
      "mini.shell:palette.commands",
      "dev.mini.editor:editor.command",
      "com.acme.notespro:notespro.transform",
    ]);
    expect(targets[2]?.range).toBe("^2.0.0");
  });

  it("tests Editor and Command bar add-on commands safely in memory", async () => {
    const sortPreset = ADDON_PRESETS.find((p) => p.id === "sort-lines")!;
    const sortDraft = buildAddonDraft(
      { name: sortPreset.name, target: EDITOR_TARGET, commands: sortPreset.commands },
      draftOf("focus"),
      "p-1",
    );
    const res = await testAddonCommand(sortDraft.addon!.commands[0]!, sortDraft.addon!, "pear\napple\nbanana");
    expect(res.ok).toBe(true);
    expect(res.text).toBe("apple\nbanana\npear");
    expect(res.message).toContain("Sorted 3 lines");

    const counterPreset = ADDON_PRESETS.find((p) => p.id === "quick-counter")!;
    const counterDraft = buildAddonDraft(
      { name: counterPreset.name, target: COMMAND_BAR_TARGET, commands: counterPreset.commands, capabilities: counterPreset.capabilities },
      draftOf("focus"),
      "p-2",
    );
    const cRes = await testAddonCommand(counterDraft.addon!.commands[0]!, counterDraft.addon!, "");
    expect(cRes.ok).toBe(true);
    expect(cRes.message).toContain("Counter is now 1");
    expect(cRes.toasts).toEqual(["Counter is now 1."]);
  });

  it("rejects syntax errors and revives stored Add-on drafts cleanly", () => {
    expect(() =>
      buildAddonDraft(
        {
          name: "Broken",
          target: EDITOR_TARGET,
          commands: [{ id: "bad", title: "Bad", code: "const x = (;" }],
        },
        draftOf("focus"),
      ),
    ).toThrow(/syntax error/i);

    const valid = buildAddonDraft(
      {
        name: "Quick slug",
        target: COMMAND_BAR_TARGET,
        commands: ADDON_PRESETS.find((p) => p.id === "quick-slug")!.commands,
      },
      draftOf("focus"),
      "p-slug",
    );
    const revived = revive(JSON.parse(JSON.stringify(valid)), "focus");
    expect(revived.addon).toEqual(valid.addon);
    expect(revived.app).toBeUndefined();
    expect(revived.visual).toBeUndefined();
  });
});
