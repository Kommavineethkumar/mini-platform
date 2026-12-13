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
    // "Agent · Worker": the badge is a flex row, which drops the spaces around its dot, so a gap puts them back.
    expect(badge).toMatch(/gap:\s*var\(--sp-1\)/);
    // An ordinary risk is plain muted words; an elevated one keeps the kit's ink.
    expect(rule(/\.req\.mini-approval \.mini-approval-risk\[data-risk="low"\]/)).toMatch(/color:\s*var\(--muted\)/);
    expect(css).not.toMatch(/\.req\.mini-approval \.mini-approval-risk\[data-risk="(medium|high)"\]/);
    // The values are body text at regular weight: the title stays the strongest line.
    const val = rule(/\.req\.mini-approval \.mini-approval-cell > dd:not\(\.cap\)/);
    expect(val).toMatch(/font-weight:\s*var\(--fw-regular\)/);
    expect(val).toMatch(/font-size:\s*var\(--fs-body\)/);
    // Review leading the row stands on the labels' edge: pulled back by exactly its own side padding.
    const review = rule(/\.req\.mini-approval \.mini-approval-verbs > \.btn\.ghost\[data-action="review"\]:first-child/);
    expect(review).toMatch(/margin-inline-start:\s*calc\(var\(--sp-2\) \* -1\)/);
    expect(review).toMatch(/padding-inline:\s*var\(--sp-2\)/);
    // Nothing in the Agent's sheet restyles the kit's card for everyone.
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").split(",")).map((x) => x.trim()).filter((x) => x.includes(".mini-approval"));
    expect(selectors.length).toBeGreaterThan(0);
    expect(selectors.filter((x) => !x.startsWith(".req.mini-approval") && !x.includes(".ag-panel"))).toEqual([]);
  });
});
