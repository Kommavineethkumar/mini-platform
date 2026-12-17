// @vitest-environment happy-dom
// The shell's run keys from inside an app frame (frame/runKeys.ts): Workspace 1..9, Make a stack and F11. The shell tells each
// frame which of them to forward (`shell.runkeys`) and runs what a frame forwards under the shell's own rules: not while a
// key is being recorded, the palette or launcher is open, or the layout editor is on; never a key the person moved; and
// never an app's own (the Terminal's and Capital's Alt+digit). The real shell bridge; only the command runner is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RUN_KEYS, type RunKey } from "@mini/types/shellKeys";
import { launcherOpen } from "../state/launcher";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { recordingChord, shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { EMPTY_PREFS, WORKSPACE_JUMPS, assign, workspaceGoCommand } from "../state/shortcutsModel";
import { paletteOpen } from "../state/store";
import { markReady, registerFrame } from "./bridge";
import { RUN_KEYS_KEEP, runKeyCommand, runKeysFor, wireRunKeys } from "./runKeys";

const run = vi.hoisted(() => vi.fn((_name: string) => true));
vi.mock("./commandsLoader", async (orig) => ({ ...(await orig<Record<string, unknown>>()), runCommandSoon: run }));

const HOST = "http://127.0.0.1:7410";
const TERMINAL = "dev.mini.terminal";
const CAPITAL = "dev.mini.capital";
const NOTES = "dev.mini.notes";
const mac = shortcutOs === "mac";
const jump = (n: number): RunKey => (mac ? `Ctrl+${n}` : `Alt+${n}`) as RunKey;
const STACK: RunKey = mac ? "Ctrl+Mod+N" : "Mod+Shift+S";
const regs: { unregister(): void }[] = [];
type Desktop = Window & { __MINI__?: { desktop?: boolean; platform?: string } };

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return {
    ctx: r.ctx,
    lists: () => got.filter((m) => m.type === "shell.runkeys").map((m) => m.keys as RunKey[]),
    press: (key: unknown) => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "shell.run", key }, source: win as unknown as MessageEventSource, origin: HOST })); },
  };
}

beforeEach(() => {
  (window as Desktop).__MINI__ = undefined;
  paletteOpen.value = false; launcherOpen.value = false; recordingChord.value = false; shortcutPrefs.value = EMPTY_PREFS;
  run.mockClear();
  wireRunKeys();
});
afterEach(() => {
  regs.splice(0).forEach((r) => { r.unregister(); });
  (window as Desktop).__MINI__ = undefined;
  paletteOpen.value = false; launcherOpen.value = false; recordingChord.value = false; shortcutPrefs.value = EMPTY_PREFS;
});

describe("which run keys a frame forwards", () => {
  it("every name maps to the command the shell's own key runs", () => {
    for (let n = 1; n <= WORKSPACE_JUMPS; n++) {
      expect(runKeyCommand(`Ctrl+${n}` as RunKey)).toBe(workspaceGoCommand(n));
      expect(runKeyCommand(`Alt+${n}` as RunKey)).toBe(workspaceGoCommand(n));
    }
    expect(runKeyCommand("Ctrl+Mod+N")).toBe("makeStack");
    expect(runKeyCommand("Mod+Shift+S")).toBe("makeStack");
    expect(runKeyCommand("F11")).toBe("toggleFullScreen");
    expect(RUN_KEYS.every((k) => runKeyCommand(k))).toBe(true);
  });

  it("an ordinary app is told this platform's jumps and stack, and no other platform's", () => {
    const keys = runKeysFor(NOTES);
    expect(keys).toEqual([...Array.from({ length: 9 }, (_, i) => jump(i + 1)), STACK]);
  });

  it("F11 is told only on Windows and Linux in the desktop app", () => {
    expect(runKeysFor(NOTES)).not.toContain("F11");
    (window as Desktop).__MINI__ = { desktop: true, platform: "macos" };
    expect(runKeysFor(NOTES)).not.toContain("F11");
    (window as Desktop).__MINI__ = { desktop: true, platform: "windows" };
    expect(runKeysFor(NOTES)).toContain("F11");
    (window as Desktop).__MINI__ = { desktop: true, platform: "linux" };
    expect(runKeysFor(NOTES)).toContain("F11");
  });

  it("the Terminal and Capital keep the digit keys they use themselves", () => {
    expect(RUN_KEYS_KEEP[TERMINAL]?.every((k) => /\d$/.test(k))).toBe(true);
    expect(runKeysFor(TERMINAL)).toEqual([STACK]);
    expect(runKeysFor(CAPITAL).includes(jump(1))).toBe(mac);
    expect(runKeysFor(CAPITAL)).toContain(STACK);
  });

  it("a key moved away in Settings › Shortcuts is no longer forwarded, and a frame hears the change", () => {
    const notes = recorder(NOTES);
    const before = notes.lists().length;
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(3), "key", "Mod+Shift+Y", { os: shortcutOs, hyper: false }) };
    expect(runKeysFor(NOTES)).not.toContain(jump(3));
    expect(runKeysFor(NOTES)).toContain(jump(2));
    expect(notes.lists().length).toBe(before + 1);
    expect(notes.lists().at(-1)).not.toContain(jump(3));
  });

  it("a new document hears its list right behind its init", () => {
    const late = recorder(NOTES, "n-late");
    expect(late.lists()).toEqual([runKeysFor(NOTES)]);
    markReady(late.ctx);
    expect(late.lists()).toHaveLength(2);
  });
});

describe("a forwarded run key", () => {
  it("runs the command, as the shell's own key does", () => {
    const f = recorder(NOTES);
    f.press(jump(3));
    f.press(STACK);
    expect(run.mock.calls.map((c) => c[0])).toEqual([workspaceGoCommand(3), "makeStack"]);
  });

  it("is ignored from an app that never was told it, and for a name that is not a run key", () => {
    const t = recorder(TERMINAL);
    t.press(jump(2));
    const n = recorder(NOTES);
    n.press("Mod+K");
    n.press(42);
    n.press(mac ? "Alt+2" : "Ctrl+2"); // the other platform's key
    expect(run).not.toHaveBeenCalled();
  });

  it("waits while a key is being recorded, the palette or launcher is open, or the layout editor is on", () => {
    const f = recorder(NOTES);
    recordingChord.value = true; f.press(jump(1)); recordingChord.value = false;
    paletteOpen.value = true; f.press(jump(1)); paletteOpen.value = false;
    launcherOpen.value = true; f.press(jump(1)); launcherOpen.value = false;
    layoutEditPhase.value = "editing" as never; f.press(jump(1)); layoutEditPhase.value = "off";
    expect(run).not.toHaveBeenCalled();
    f.press(jump(1));
    expect(run).toHaveBeenCalledWith(workspaceGoCommand(1));
  });

  it("F11 toggles full screen only where it is the key, and not for the launcher strip", () => {
    (window as Desktop).__MINI__ = { desktop: true, platform: "windows" };
    const f = recorder(NOTES);
    f.press("F11");
    expect(run).toHaveBeenCalledWith("toggleFullScreen");
    run.mockClear();
    (window as Desktop).__MINI__ = { desktop: true, platform: "macos" };
    f.press("F11");
    expect(run).not.toHaveBeenCalled();
  });
});
