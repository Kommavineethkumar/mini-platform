// @vitest-environment happy-dom
// The command bar lists "Record a slow moment" and it opens the row in Settings › Diagnostics. It never starts a recording by
// itself: that is always a press on the row's own button.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { SLOW_MOMENT_OPEN } from "./slowMomentCommands";
import { paletteCommands, runCommand } from "./commands";
import { paletteOpen, route } from "../state/store";
import { slowMoment } from "../pages/settings/slowMomentLive";
import { SECTIONS } from "../pages/settings/nav";

afterEach(() => { vi.restoreAllMocks(); paletteOpen.value = false; });

describe("Record a slow moment in the command bar", () => {
  it("the command bar lists \"Record a slow moment\" and it opens the row", () => {
    const entry = paletteCommands().find((c) => c.name === SLOW_MOMENT_OPEN);
    expect(entry).toMatchObject({ title: "Record a slow moment", icon: "clock" });
    expect(entry?.available()).toBe(true);
    for (const w of ["slow", "lag", "performance", "support"]) expect(entry?.keywords, w).toContain(w);
    expect(SECTIONS).toContain("diagnostics");
    const invoke = vi.spyOn(api, "invoke");
    paletteOpen.value = true;
    expect(runCommand(SLOW_MOMENT_OPEN)).toBe(true);
    expect(route.value).toBe("settings/diagnostics");
    expect(paletteOpen.value).toBe(false);
    // Opening the row asks nothing of the host and starts nothing.
    expect(invoke).not.toHaveBeenCalled();
    expect(slowMoment.state().phase).toBe("idle");
  });
});
