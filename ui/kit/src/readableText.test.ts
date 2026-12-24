import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { unreadable, unreadableIn } from "./testing/readableText";

const kinds = (css: string) => unreadableIn(css).map((u) => u.kind);

describe("the readability check", () => {
  it("reports a fill colour used as text, and accepts the ink made for it", () => {
    expect(kinds(".a-link { color: var(--accent); }")).toEqual(["ink"]);
    expect(kinds(".needs { color: var(--warn); }")).toEqual(["ink"]);
    expect(kinds(".a-link { color: var(--warn-ink); }")).toEqual([]);
  });
  it("holds an icon to 3:1, not 4.5:1", () => {
    expect(kinds(".row > svg { color: var(--accent); }")).toEqual([]);
    expect(kinds(".row > svg { color: var(--hair2); }")).toEqual([]); // a translucent token is not measured here
  });
  it("reports text dimmed under 4.5:1, and accepts a dimming that keeps it", () => {
    expect(kinds(".sub { color: var(--muted); opacity: .7; }")).toEqual(["dimmed"]);
    expect(kinds(".sub { color: var(--ink); opacity: .75; }")).toEqual([]);
  });
  it("reports white text on a raw fill, and accepts the fill made for text", () => {
    expect(kinds(".chip.on { color: var(--on-accent); background: var(--accent); }")).toEqual(["on-fill"]);
    expect(kinds(".chip.on { color: var(--on-accent); background: var(--accent-fill); }")).toEqual([]);
  });
  it("leaves a disabled control to the disabled opacity", () => {
    expect(kinds(".x:disabled { color: var(--muted); opacity: .4; }")).toEqual([]);
    expect(kinds(".x:not(:disabled) { color: var(--accent); }")).toEqual(["ink"]);
  });
});
void dirname; void fileURLToPath; void unreadable;
