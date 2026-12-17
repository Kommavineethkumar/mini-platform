// @vitest-environment happy-dom
// "Workspace 1..9" are palette rows (next to Next / Previous workspace), so "workspace 3" finds one.
import { describe, expect, it } from "vitest";
import { paletteCommands } from "./commands";
import { WORKSPACE_JUMPS, workspaceGoCommand } from "../state/shortcutsModel";

describe("palette: Workspace 1..9", () => {
  it("lists one row per jump, named for its number, once each", () => {
    for (let i = 1; i <= WORKSPACE_JUMPS; i++) {
      const rows = paletteCommands().filter((c) => c.name === workspaceGoCommand(i));
      expect(rows.length).toBe(1);
      const [row] = rows;
      expect(row?.title).toBe(`Workspace ${i}`);
      expect(row?.keywords).toContain(String(i));
      expect(row?.keywords).toContain("workspace");
    }
  });
});
