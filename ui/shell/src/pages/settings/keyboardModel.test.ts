import { describe, expect, it } from "vitest";
import { canonical, type Os } from "../../state/shortcutsModel";
import { heldMods, keyboardLine, keyboardRows, modsOf, readKeyboard, type HeldMod } from "./keyboardModel";

const OSES: Os[] = ["mac", "windows", "linux"];
const held = (...m: HeldMod[]) => new Set(m);

describe("the keyboard on Settings › Shortcuts", () => {
  it("has rows of one width and each key once, all of them keys that can be set", () => {
    for (const os of OSES) {
      for (const row of keyboardRows(os)) expect(row.reduce((n, c) => n + c.w, 0), os).toBe(30);
      const keys = keyboardRows(os).flat().flatMap((c) => c.key ?? []);
      expect(new Set(keys).size).toBe(keys.length);
      for (const k of keys) expect(canonical(`Mod+${k}`, os), k).toBeTruthy();
    }
  });

  it("says what is in use, kept and free with the held keys", () => {
    const uses = (c: string) => (c === "Mod+K" ? ["Command bar"] : []);
    const k = readKeyboard("linux", held("Mod"), uses);
    expect(k.get("K")).toEqual({ state: "used", chord: "Mod+K", does: ["Command bar"] });
    expect(k.get("C")?.state).toBe("kept");
    expect(k.get("J")).toEqual({ state: "free", chord: "Mod+J", does: [] });
    expect(keyboardLine("linux", held("Mod"), k)).toMatch(/^With Ctrl held, 1 key is in use and \d+ are free\.$/);
    expect(readKeyboard("linux", held("Mod", "Shift"), uses).get("K")?.state).toBe("free");
  });

  it("shows the keys Mini has while one app is shown", () => {
    const k = readKeyboard("linux", held("Mod"), (c) => (c === "Mod+E" ? ["Preview"] : []), (c) => (c === "Mod+K" || c === "Mod+E" ? "Command bar" : undefined));
    expect(k.get("K")).toEqual({ state: "kept", chord: "Mod+K", does: ["Mini, for Command bar"] });
    expect(k.get("E")?.state).toBe("used");
  });

  it("types with nothing held, except the F keys", () => {
    for (const os of OSES) {
      const k = readKeyboard(os, held(), () => []);
      expect([k.get("A")?.state, k.get("F2")?.state], os).toEqual(["typing", "free"]);
      expect(keyboardLine(os, held(), k)).toBe("On their own, 0 keys are in use. The other letters type.");
    }
  });

  it("follows a chord, and leaves one it cannot draw", () => {
    expect(modsOf("Mod+Shift+D", "mac")).toEqual(held("Mod", "Shift"));
    expect(modsOf("Ctrl+K", "mac")).toEqual(held("Ctrl"));
    expect(modsOf("Hyper+K", "mac")).toBeNull();
    expect(heldMods("windows")).toEqual(["Mod", "Alt", "Shift"]);
  });
});
