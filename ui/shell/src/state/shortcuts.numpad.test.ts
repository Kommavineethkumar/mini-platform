// @vitest-environment happy-dom
// The workspace jump keys (Ctrl+N on a Mac, Alt+N elsewhere) through the frame's key dispatch: not while Windows Alt-codes are typed.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ran: string[] = [];
const kind = vi.hoisted(() => ({ value: "windows" as "mac" | "windows" | "linux" }));
vi.mock("../frame/commandsLoader", () => ({ runCommandSoon: (n: string) => { ran.push(n); return true; }, loadCommands: async () => ({ PALETTE_COMMANDS: [], COMMANDS: {} }) }));
vi.mock("@mini/kit", async (orig) => ({ ...(await orig<typeof import("@mini/kit")>()), platformKind: () => kind.value }));

// happy-dom reports AltGraph whenever Alt is held; a real keyboard does only for the AltGr key, so tests say so (`altGr`).
const press = (code: string, key: string, m: KeyboardEventInit = {}, altGr = false) => {
  const e = new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true, ...m });
  Object.defineProperty(e, "getModifierState", { value: (name: string) => name === "AltGraph" && altGr });
  return e;
};
async function shell(os: "mac" | "windows" | "linux") {
  kind.value = os;
  vi.resetModules();
  const m = await import("./shortcuts");
  m.resetShortcutsForTest();
  return m;
}

beforeEach(() => { ran.length = 0; });

describe("jump to workspace N by key", () => {
  it("Alt+1 on the digit row runs the first jump on Windows", async () => {
    const { shortcutKey } = await shell("windows");
    expect(shortcutKey(press("Digit1", "1", { altKey: true }))).toBe("run");
    expect(ran).toEqual(["workspaceGo.1"]);
  });

  it("Alt+Numpad1 does not run a jump: it is part of typing an Alt-code", async () => {
    const { shortcutKey } = await shell("windows");
    expect(shortcutKey(press("Numpad1", "1", { altKey: true }))).toBe("default");
    expect(ran).toEqual([]);
  });

  it("AltGr+1 is left to typing", async () => {
    const { shortcutKey } = await shell("windows");
    expect(shortcutKey(press("Digit1", "1", { ctrlKey: true, altKey: true }, true))).toBe("default");
    expect(ran).toEqual([]);
  });

  it("Ctrl+1 runs the first jump on a Mac, and Alt+1 does not", async () => {
    const { shortcutKey } = await shell("mac");
    expect(shortcutKey(press("Digit2", "2", { ctrlKey: true }))).toBe("run");
    expect(ran).toEqual(["workspaceGo.2"]);
    ran.length = 0;
    expect(shortcutKey(press("Digit2", "2", { altKey: true }))).toBe("default");
    expect(ran).toEqual([]);
  });

  it("Ctrl+Command+N makes a stack on a Mac; Ctrl+Shift+S does on Linux", async () => {
    let s = await shell("mac");
    expect(s.shortcutKey(press("KeyN", "n", { ctrlKey: true, metaKey: true }))).toBe("run");
    s = await shell("linux");
    expect(s.shortcutKey(press("KeyS", "S", { ctrlKey: true, shiftKey: true }))).toBe("run");
    expect(ran).toEqual(["makeStack", "makeStack"]);
  });

  it("chordLabel writes the key as the platform does, and nothing once the person removed it", async () => {
    const s = await shell("mac");
    expect(s.chordLabel("workspaceGo.1")).toBe("⌃1");
    s.shortcutPrefs.value = { ...s.shortcutPrefs.value, overrides: { "workspaceGo.1": { key: null } } };
    expect(s.chordLabel("workspaceGo.1")).toBeUndefined();
  });
});
