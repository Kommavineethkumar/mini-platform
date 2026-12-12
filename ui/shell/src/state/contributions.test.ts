import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { COMMAND_DESCRIPTION_MAX, COMMAND_TITLE_MAX, PALETTE_COMMANDS_POINT, PALETTE_COMMANDS_VERSION, commandFor, keepPluginCommands, PALETTE_COMMANDS_MAX, pluginCommands, paletteCommandsOf, recordPluginCommands } from "./contributions";

const manifest = (contributes: unknown, over: Record<string, unknown> = {}) => ({
  kind: "plugin",
  extends: [{ app: "mini.shell", point: "palette.commands", range: "^1.0.0" }],
  actions: [{ id: "vim.open", title: "Open Vim" }, { id: "vim.wipe", title: "Wipe" }],
  contributes: { "palette.commands": contributes },
  ...over,
});

beforeEach(() => keepPluginCommands(new Set()));

describe("paletteCommandsOf", () => {
  it("keeps a well-formed command that names one of the plugin's own actions", () => {
    const got = paletteCommandsOf(manifest([{ id: "open", title: "  Open in Vim ", description: " Edit the file ", action: "vim.open" }]));
    expect(got).toEqual([{ id: "open", title: "Open in Vim", description: "Edit the file", action: "vim.open" }]);
  });
  it("contributes nothing unless extends attaches to the shell's point", () => {
    const c = [{ id: "open", title: "Open", action: "vim.open" }];
    expect(paletteCommandsOf(manifest(c, { extends: [] }))).toEqual([]);
    expect(paletteCommandsOf(manifest(c, { extends: [{ app: "dev.mini.editor", point: "palette.commands", range: "*" }] }))).toEqual([]);
    expect(paletteCommandsOf(manifest(c, { extends: [{ app: "mini.shell", point: "editor.keymap", range: "*" }] }))).toEqual([]);
    expect(paletteCommandsOf(manifest(c, { extends: "mini.shell" }))).toEqual([]);
  });
  it("contributes nothing for a range that leaves out this version of the point, or is not a range", () => {
    const c = [{ id: "open", title: "Open", action: "vim.open" }];
    const at = (range: unknown) => paletteCommandsOf(manifest(c, { extends: [{ app: "mini.shell", point: "palette.commands", range }] }));
    expect(at("^2.0.0")).toEqual([]);
    expect(at(">=1.1.0")).toEqual([]);
    expect(at("junk")).toEqual([]);
    expect(at(undefined)).toEqual([]);
    for (const ok of ["*", "^1.0.0", ">=1.0.0 <2.0.0", "=1.0.0"]) expect(at(ok)).toHaveLength(1);
  });
  it("drops an action the plugin does not declare, so it cannot name another package's action", () => {
    expect(paletteCommandsOf(manifest([{ id: "x", title: "Run", action: "dev.mini.notes.delete" }]))).toEqual([]);
  });
  it("drops malformed entries without repairing them", () => {
    const bad = [
      { id: "A B", title: "Bad id", action: "vim.open" },
      { id: "empty", title: "   ", action: "vim.open" },
      { id: "multi", title: "Two\nlines", action: "vim.open" },
      { id: "long", title: "x".repeat(61), action: "vim.open" },
      { id: "notitle", action: "vim.open" },
      "vim.open",
      null,
    ];
    expect(paletteCommandsOf(manifest(bad))).toEqual([]);
  });
  it("drops a repeated id or a second command for the same action, and a description that is too long", () => {
    const got = paletteCommandsOf(manifest([
      { id: "a", title: "First", action: "vim.open", description: "d".repeat(161) },
      { id: "a", title: "Same id", action: "vim.wipe" },
      { id: "b", title: "Same action", action: "vim.open" },
      { id: "c", title: "Wipe", action: "vim.wipe" },
    ]));
    expect(got).toEqual([{ id: "a", title: "First", action: "vim.open" }, { id: "c", title: "Wipe", action: "vim.wipe" }]);
  });
  it("keeps at most PALETTE_COMMANDS_MAX", () => {
    const actions = Array.from({ length: 20 }, (_, i) => ({ id: `act.${i}`, title: `A${i}` }));
    const entries = actions.map((a, i) => ({ id: `c${i}`, title: `C${i}`, action: a.id }));
    expect(paletteCommandsOf(manifest(entries, { actions }))).toHaveLength(PALETTE_COMMANDS_MAX);
  });
  it("accepts anything that is not a manifest as no contribution", () => {
    for (const m of [null, undefined, 3, "x", [], {}, manifest("nope"), manifest(undefined, { contributes: [] })]) expect(paletteCommandsOf(m)).toEqual([]);
  });
});

describe("the recorded commands", () => {
  const ok = manifest([{ id: "open", title: "Open", action: "vim.open" }]);
  it("are found by plugin and action, replaced on a new manifest and forgotten when the plugin goes", () => {
    recordPluginCommands("dev.acme.vim", ok);
    expect(commandFor("dev.acme.vim", "vim.open")?.title).toBe("Open");
    expect(commandFor("dev.acme.vim", "vim.wipe")).toBeUndefined();
    expect(commandFor("dev.other", "vim.open")).toBeUndefined();
    recordPluginCommands("dev.acme.vim", manifest([{ id: "wipe", title: "Wipe it", action: "vim.wipe" }]));
    expect(commandFor("dev.acme.vim", "vim.open")).toBeUndefined();
    expect(commandFor("dev.acme.vim", "vim.wipe")?.title).toBe("Wipe it");
    recordPluginCommands("dev.acme.vim", manifest([]));
    expect(pluginCommands.value.size).toBe(0);
    recordPluginCommands("dev.acme.vim", ok);
    keepPluginCommands(new Set(["dev.other"]));
    expect(pluginCommands.value.size).toBe(0);
  });
});

// The install check (crates/mini-contract, sdk/types/kinds.ts) and the shell read the same palette.commands entries; the cases they
// share (sdk/js/contract/kinds.cases.json) are run here too, so the shell's limits cannot drift from the install's without this failing.
describe("the shared install cases, read by the shell", () => {
  type Case = { name: string; kind?: string; error?: string; manifest?: Record<string, unknown> };
  const doc = JSON.parse(readFileSync(new URL("../../../../sdk/js/contract/kinds.cases.json", import.meta.url), "utf8")) as { cases: Case[] };
  const palette = doc.cases.filter((c) => c.manifest && JSON.stringify(c.manifest.extends ?? []).includes(PALETTE_COMMANDS_POINT));
  const listed = (c: Case): unknown[] => {
    const l = (c.manifest?.contributes as Record<string, unknown> | undefined)?.[PALETTE_COMMANDS_POINT];
    return Array.isArray(l) ? l : [];
  };

  it("has palette cases to run", () => {
    expect(palette.length).toBeGreaterThanOrEqual(8);
  });

  for (const c of palette) {
    it(c.name, () => {
      const got = paletteCommandsOf(c.manifest);
      if (c.kind) {
        expect(got.map((g) => g.id)).toEqual(listed(c).map((e) => (e as { id: string }).id));
        return;
      }
      // What the install refuses, the shell never shows: it keeps fewer entries than the plugin listed (or none). A description that
      // is too long is the one thing it can repair by leaving out: the command stays, without that text.
      for (const g of got) {
        expect(g.title.length).toBeLessThanOrEqual(COMMAND_TITLE_MAX);
        expect((g.description ?? "").length).toBeLessThanOrEqual(COMMAND_DESCRIPTION_MAX);
      }
      if (!c.error?.includes(".description")) expect(got.length).toBeLessThan(Math.max(listed(c).length, 1));
    });
  }

  it("takes its limits from the same words the install reports", () => {
    const errors = palette.map((c) => c.error ?? "").join("\n");
    expect(errors).toContain(`at most ${PALETTE_COMMANDS_MAX} commands`);
    expect(errors).toContain(`at most ${COMMAND_TITLE_MAX} characters`);
    expect(errors).toContain(`at most ${COMMAND_DESCRIPTION_MAX} characters`);
    expect(errors).toContain(`version ${PALETTE_COMMANDS_VERSION} of`);
  });
});
