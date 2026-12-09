// @vitest-environment happy-dom
// Defects found on a seeded run (finished, failed, long, tool calls) in round 2 of the visual pass.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { Markdown } from "../src/ui/markdown";

const css = readFileSync("src/ui/agent.css", "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};
const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

describe("code blocks", () => {
  it("keeps the language badge and the copy button in their own gutter, not over the code that scrolls under them", async () => {
    await act(() => { render(<Markdown text={"```ts\nconst a = 1;\n```"} />, root); });
    const wrap = root.querySelector(".md-pre-wrap")!;
    const tools = wrap.querySelector(".md-pre-tools")!;
    expect(tools.querySelector(".md-lang")?.textContent).toBe("ts");
    expect(tools.querySelector(".md-copy")).not.toBeNull();
    expect(tools.parentElement).toBe(wrap);
    expect(wrap.querySelector("pre")!.contains(tools)).toBe(false);
    expect(rule(".md-pre-wrap")).toContain("display: flex");
    expect(rule(".md-pre")).toContain("min-width: 0");
  });
  it("draws the language badge at 0.75 opacity or more (0.6 measured 4.38:1 in the light scheme)", () => {
    expect(readFileSync("src/ui/markdown.tsx", "utf8")).toMatch(/opacity: 0\.75/);
  });
});

describe("targets", () => {
  it("gives the steps toggle and the fork breadcrumb a 24px target (they measured 18px and 23px)", () => {
    expect(rule(".steps-toggle")).toContain("min-height: var(--hit-sm, 24px)");
    expect(rule(".ag-fork-badge")).toContain("min-height: var(--hit-sm, 24px)");
  });
});
