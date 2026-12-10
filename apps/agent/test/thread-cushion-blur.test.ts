import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A thread has one cushion per message. A backdrop blur per message is re-sampled on every scrolled frame, so only the
// fixed top bar blurs; messages use a denser fill and no blur. The solid fallbacks must cover the new tokens too.
const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
const thread = css.slice(css.indexOf("/* ---------------------------------------------------------------- an open thread over the artwork"));

describe("agent thread cushions", () => {
  it("blurs only the top bar, never a message", () => {
    const blurred = [...thread.matchAll(/([^{}]+)\{[^}]*backdrop-filter: var\(--cushion-filter\)/g)].map((m) => m[1].trim());
    expect(blurred).toEqual([".ag-art-thread .ag-head"]);
  });

  it("fills messages with the denser cushion tokens", () => {
    expect(thread).toMatch(/\.ag-art-thread \.msg-agent \{ background: var\(--cushion-msg\)/);
    expect(thread).toMatch(/\.msg-user, \.steer-note\) \{ background: var\(--cushion-msg-raised\)/);
  });

  it("turns the message cushions solid wherever the bar's does", () => {
    const solid = thread.match(/--cushion: var\(--ground\);[^}]*--cushion-filter: none;/g) ?? [];
    expect(solid.length).toBeGreaterThanOrEqual(3);
    for (const d of solid) expect(d).toContain("--cushion-msg: var(--ground); --cushion-msg-raised: var(--raised);");
    const noBlur = thread.slice(thread.indexOf("@supports not ((backdrop-filter"));
    expect(noBlur).toContain("--cushion-msg: var(--ground)");
  });
});
