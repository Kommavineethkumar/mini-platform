import { describe, expect, it } from "vitest";
import { DEFAULTS, readSettings } from "../src/core/settings";

describe("settings", () => {
  it("defaults to a shortcut that types nothing", () => {
    expect(DEFAULTS.shortcut).toBe("Mod+Shift+Space");
    expect(readSettings(undefined)).toEqual(DEFAULTS);
  });
  it("keeps a recorded chord, including all four modifiers", () => {
    expect(readSettings({ shortcut: "Ctrl+Alt+Shift+Super+KeyM" }).shortcut).toBe("Ctrl+Alt+Shift+Super+KeyM");
    expect(readSettings({ shortcut: "F9" }).shortcut).toBe("F9");
  });
  it("falls back to the default for a value the shell would not register", () => {
    for (const bad of ["Space", "KeyM", "Ctrl+", 12, null, "Hyper+KeyM"]) expect(readSettings({ shortcut: bad }).shortcut).toBe(DEFAULTS.shortcut);
  });
  it("checks every other value too", () => {
    expect(readSettings({ rate: 9, wake: "shout", afterReply: "listen", autoSend: "yes", language: "de_DE" })).toMatchObject({ rate: 2, wake: "listen", afterReply: "listen", autoSend: true, language: "de-DE" });
  });
});
