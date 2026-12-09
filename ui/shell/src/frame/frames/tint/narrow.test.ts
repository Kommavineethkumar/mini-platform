import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./tint.css", import.meta.url), "utf8");

describe("Tint's strip in a phone-width pane", () => {
  it("steps forward and reload aside and lets the field shrink, so the right-hand buttons stay on the card", () => {
    const m = css.match(/@container tint-pane \(max-width: 420px\) \{([\s\S]*?)\n\}/);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/aria-label="Forward"[\s\S]*display: none/);
    expect(m![1]).toMatch(/\.tint-field \{ min-width: 80px/);
  });
});
