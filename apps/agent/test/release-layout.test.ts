// Layout and contrast rules from the release inspection (C-03, C-05, C-06, C-12, C-13/C-25, PEARL-4), checked against the
// Agent stylesheet and markup so they do not quietly come back.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../src/ui/agent.css");
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};

describe("Agent release layout", () => {
  it("draws the Following toggle in the agent ink on a solid plate (the orange --agent was under 4.5:1 in light packs)", () => {
    const on = rule(".ag-topbar .ag-follow.on");
    expect(on).toContain("var(--agent-ink)");
    expect(on).not.toMatch(/color: var\(--agent\)/);
    expect(on).toContain("var(--raised)");
  });

  it("gives Following the same glass plate as the icon buttons over the artwork", () => {
    expect(css).toContain(".ag-hero .ag-head .ib, .ag-hero .ag-head .ag-follow {");
  });

  it("keeps attempts left-aligned under their caption", () => {
    expect(rule(".run-attempts li")).not.toContain("align-items: center");
  });

  it("centres Retry on a failed run's error", () => {
    expect(rule(".run-failed")).toContain("align-items: center");
  });

  it("stacks the run view in a narrow pane", () => {
    expect(read("../src/ui/RunView.tsx")).toContain('<div class="run"><div class="run-body">');
    expect(css).toMatch(/@container ag-run \(max-width: 760px\) \{\s*\.run-body \{ flex-direction: column;/);
  });

  it("keeps the composer toolbar on one row with Send as a send arrow", () => {
    const composer = read("../src/ui/Composer.tsx");
    expect(composer).toContain('<Icon name="send" size={14} />');
    expect(composer).toContain('class="pick-label"');
    expect(rule(".composer:not(.hero) .bar")).toContain("flex-wrap: nowrap");
  });
  it("lets the top bar grow when its buttons wrap in a narrow pane (the fixed 40px head left the second row over the thread)", () => {
    const narrow = css.slice(css.indexOf("@container ag-workspace (max-width: 520px)"));
    expect(narrow.slice(0, narrow.indexOf("\n}"))).toMatch(/\.ag-topbar \{[^}]*flex-wrap: wrap;[^}]*height: auto;/);
  });
});
