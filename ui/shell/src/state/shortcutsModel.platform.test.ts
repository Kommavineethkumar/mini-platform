import { describe, expect, it } from "vitest";
import {
  assign, bindingOf, bindings, buildCatalog, canonical, checkChord, conflicts, defaultKeyOf, dispatchFor, EXTRA_COMMANDS, groupOf, LAST_APP, platformKeys, REOPEN_PANE, SIDEBAR_GO, TOAST_GO,
  nativeAcceleratorOf, reservedChords, resetTo, SAY_COMMAND_KEY, WIDGET_GLANCE, spaceGoCommand, WORKSPACE_JUMPS, workspaceGoCommand, type Os,
} from "./shortcutsModel";
import { SPACE_JUMPS } from "./spacesModel";

const OSES: Os[] = ["mac", "windows", "linux"];
const palette = [{ name: "makeStack", title: "Make a group from the picked tabs…", keywords: ["stack"] }];

describe("platform defaults: make a stack, back to the last app and the workspace jumps", () => {
  it("are the Mac's Control keys and the others' Alt keys", () => {
    expect(platformKeys("mac").makeStack).toBe("Ctrl+Mod+N");
    expect(platformKeys("mac")[workspaceGoCommand(3)]).toBe("Ctrl+3");
    for (const os of ["windows", "linux"] as const) {
      expect(platformKeys(os).makeStack).toBe("Mod+Shift+S");
      expect(platformKeys(os)[workspaceGoCommand(9)]).toBe("Alt+9");
    }
    for (const os of OSES) expect(platformKeys(os)[LAST_APP]).toBe("Ctrl+`");
    for (const os of OSES) expect(platformKeys(os)[SIDEBAR_GO]).toBe("Ctrl+Shift+`");
    for (const os of OSES) expect(platformKeys(os)[TOAST_GO]).toBe("Mod+Shift+,");
    for (const os of OSES) expect(platformKeys(os)[WIDGET_GLANCE]).toBe("Mod+Shift+'");
    for (const os of OSES) expect(platformKeys(os)[SAY_COMMAND_KEY]).toBe("Mod+Shift+Y");
    for (const os of OSES) {
      expect(platformKeys(os)[REOPEN_PANE]).toBe("Mod+Shift+T");
      const o = { os, hyper: false };
      expect(checkChord("Mod+Shift+T", REOPEN_PANE, "key", assign({}, REOPEN_PANE, "key", null, o), o).kind).toBe("ok");
      expect(checkChord("Mod+Shift+T", "makeStack", "key", {}, o).kind).toBe("reserved");
    }
    expect(Object.keys(platformKeys("mac"))).toHaveLength(WORKSPACE_JUMPS + 11 + SPACE_JUMPS + 2);
    expect(platformKeys("mac")[spaceGoCommand(2)]).toBe("Ctrl+Alt+2");
    expect(platformKeys("linux")[spaceGoCommand(2)]).toBe("Alt+Shift+2");
  });

  it("have a key for the menu bar window, listed with Mini's own and written as the desktop registers it", () => {
    expect(platformKeys("mac").openMenubar).toBe("Ctrl+Mod+M");
    expect(platformKeys("windows").openMenubar).toBe("Mod+Alt+J");
    expect(platformKeys("linux").openMenubar).toBe("Mod+Alt+J");
    expect(groupOf("openMenubar")).toBe("The bar and Mini");
    expect(nativeAcceleratorOf("Ctrl+Mod+M", "mac")).toBe("Control+Super+KeyM");
    expect(nativeAcceleratorOf("Mod+Alt+J", "windows")).toBe("Control+Alt+KeyJ");
    expect(nativeAcceleratorOf("Mod+Shift+/", "linux")).toBe("Control+Shift+Slash");
    expect(nativeAcceleratorOf("Hyper+3", "mac")).toBe("Control+Alt+Shift+Super+Digit3");
    expect(nativeAcceleratorOf("F6", "linux")).toBe("F6");
    expect(nativeAcceleratorOf("Mod+", "mac")).toBeNull();
  });

  it.each(OSES)("collide with no default key, no Hyper key and none of the system's on %s", (os) => {
    expect(conflicts(bindings({}, { os, hyper: true }))).toEqual([]);
    const reserved = new Set(reservedChords(os).map((r) => r.chord));
    // Reopen closed pane has the Browser's key for a closed tab on purpose: in the Browser it stays the tab's (runKeys.ts, shortcutKey).
    for (const [cmd, k] of Object.entries(platformKeys(os))) if (cmd !== REOPEN_PANE) expect(reserved.has(canonical(k, os) ?? ""), `${cmd} ${k}`).toBe(false);
  });

  it.each(OSES)("dispatch as run while default keys stay with the shell's handler on %s", (os) => {
    const list = bindings({}, { os, hyper: false });
    const stack = bindingOf({}, "makeStack", "key", { os, hyper: false });
    expect(dispatchFor(stack, list, os)).toEqual({ kind: "run", cmd: "makeStack" });
    const jump = bindingOf({}, workspaceGoCommand(2), "key", { os, hyper: false });
    expect(dispatchFor(jump, list, os)).toEqual({ kind: "run", cmd: workspaceGoCommand(2) });
    expect(dispatchFor(canonical("Mod+K", os), list, os)).toEqual({ kind: "default" });
    expect(list.find((b) => b.cmd === "makeStack")?.builtin).toBe(false);
  });

  it("go back to the default when set to it, and come back with a reset", () => {
    const o = { os: "windows", hyper: false } as const;
    const moved = assign({}, "makeStack", "key", "Mod+Shift+K", o);
    expect(bindingOf(moved, "makeStack", "key", o)).toBe(canonical("Mod+Shift+K", "windows"));
    expect(assign(moved, "makeStack", "key", defaultKeyOf("makeStack", "key", "windows") ?? "", o)).toEqual({});
    expect(bindingOf(resetTo(moved, "makeStack"), "makeStack", "key", o)).toBe(canonical("Mod+Shift+S", "windows"));
    expect(bindingOf(assign({}, "makeStack", "key", null, o), "makeStack", "key", o)).toBeNull();
  });

  it("are listed in the catalog: the jumps under Workspaces, the stack under More", () => {
    const cat = buildCatalog(palette, () => true, []);
    for (let n = 1; n <= WORKSPACE_JUMPS; n++) {
      const e = cat.find((c) => c.cmd === workspaceGoCommand(n));
      expect(e?.title).toBe(`Workspace ${n}`);
      expect(e?.group).toBe("Workspaces");
    }
    expect(cat.find((c) => c.cmd === "makeStack")?.group).toBe("More");
    expect(EXTRA_COMMANDS.some((c) => c.name === "makeStack")).toBe(false);
    expect(groupOf("workspaceGo.1")).toBe("Workspaces");
    expect(cat.find((c) => c.cmd === TOAST_GO)?.group).toBe("The bar and Mini");
  });
});
