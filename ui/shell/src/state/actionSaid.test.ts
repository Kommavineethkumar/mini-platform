import { describe, expect, it } from "vitest";
import { saidOf, shownAlready } from "./actionSaid";

describe("what an action says about how it went", () => {
  it("is the app's own sentence when it gave one", () => {
    expect(saidOf({ message: "Saved to Reading." })).toBe("Saved to Reading.");
    expect(shownAlready({ message: "Saved to Reading." })).toBe(false);
  });

  it("is nothing at all when the app showed it already", () => {
    expect(saidOf({ ok: true, message: "" })).toBeNull();
    expect(shownAlready({ ok: true, message: "" })).toBe(true);
  });

  it("is left to the shell when the app says nothing", () => {
    for (const out of [undefined, null, "done", { ok: true }, { message: 4 }]) {
      expect(saidOf(out)).toBeNull();
      expect(shownAlready(out)).toBe(false);
    }
  });
});
