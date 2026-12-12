import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The request card is the kit's .mini-approval grid wearing the Agent's .req class for its wash. agent.css loads after the
// kit, and .req is a flex row: without this rule the card's head, cells, inputs and actions squeeze side by side.
describe("agent.css and the approval card", () => {
  it("keeps the kit card a grid when it wears .req", () => {
    const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.req\.mini-approval\s*\{[^}]*display:\s*grid/);
  });

  // The calm thread: in the Agent the card is a plain raised surface (no wash), who asks reads as plain words (no mono chip
  // in capitals) and its field labels are muted sentence case. Every such rule is under .req, so other apps keep the kit's.
  it("dresses the card calmly, and only under .req", () => {
    const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
    const rule = (sel: RegExp) => css.match(new RegExp(`(?:^|\\n)${sel.source}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    const card = rule(/\.req\.mini-approval/);
    expect(card).toMatch(/background:\s*var\(--c-card-c, var\(--raised\)\)/);
    expect(card).not.toMatch(/wash/);
    const badge = rule(/\.req\.mini-approval \.mini-approval-badge/);
    expect(badge).toMatch(/font-family:\s*inherit/);
    expect(badge).toMatch(/background:\s*transparent/);
    expect(rule(/\.req\.mini-approval \.mini-approval-who/)).toMatch(/text-transform:\s*none/);
    const label = rule(/\.req\.mini-approval \.mini-approval-cell > \.cap/);
    expect(label).toMatch(/text-transform:\s*none/);
    expect(label).toMatch(/color:\s*var\(--muted\)/);
    // Nothing in the Agent's sheet restyles the kit's card for everyone.
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").split(",")).map((x) => x.trim()).filter((x) => x.includes(".mini-approval"));
    expect(selectors.length).toBeGreaterThan(0);
    expect(selectors.filter((x) => !x.startsWith(".req.mini-approval") && !x.includes(".ag-panel"))).toEqual([]);
  });
});
