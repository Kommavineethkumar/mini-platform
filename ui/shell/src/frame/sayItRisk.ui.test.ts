// @vitest-environment happy-dom
// Say it, see it (labs.sayit) against Mini's real command list: the commands that throw something away are the ones voice only reviews.
import { describe, expect, it } from "vitest";
import { commandRisky } from "../state/sayIt";
import { loadCommands } from "./commandsLoader";
import { RECDO_CANCEL } from "./recdoCommands";
import { TAPE_FORGET_HOUR, TAPE_FORGET_TODAY } from "./tapeCommands";

describe("Mini's own commands, as voice sees them", () => {
  it("holds back exactly the ones that throw something away", async () => {
    const m = await loadCommands();
    const risky = [...new Set(m.paletteCommands().filter((c) => commandRisky(c)).map((c) => c.name))].sort();
    expect(risky).toEqual([RECDO_CANCEL, TAPE_FORGET_HOUR, TAPE_FORGET_TODAY].sort());
  }, 120_000);
});
