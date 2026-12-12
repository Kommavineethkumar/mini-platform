// Long real-world names (an app called "Quarterly Planning and Roadmap Review for the Entire Extended Leadership Team…")
// must end in an ellipsis where they are shown, not push the controls beside them out of view. happy-dom does no layout,
// so this pins the rules; tools/content-shots.mjs looks at the same names in a real browser.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  return css.slice(at, css.indexOf("}", at));
};

describe("long names in the shell's chrome", () => {
  it("a pane header's app name gives way, so the header's buttons stay in view", () => {
    const app = rule(read("../styles.css"), "\n.phead .app");
    expect(app).toMatch(/overflow:\s*hidden/);
    expect(app).toMatch(/text-overflow:\s*ellipsis/);
    expect(app).toMatch(/min-width:\s*0/);
    expect(app).toMatch(/flex:\s*0 1 auto/);
  });
  it("the band's breadcrumb may shrink inside its capped title box (a pane header itself never shrinks)", () => {
    expect(rule(read("../styles.css"), "\n.phead.tb-crumb")).toMatch(/flex:\s*0 1 auto/);
  });
  it("the island frame's pane tag cuts its app name as it does its title", () => {
    const css = read("./frames/island/island.css");
    expect(rule(css, ':root[data-frame="island"] .is-tag :is(.is-app, .is-tt)')).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(css, ':root[data-frame="island"] .is-head')).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/);
  });
  it("the ruler, leaf and poster frames cut a long app name in their pane titles", () => {
    const ruler = read("./frames/ruler/ruler.css");
    expect(rule(ruler, ':root[data-frame="ruler"] .ruler-ttl > [data-crumb]')).toMatch(/max-width:\s*50%/);
    expect(rule(ruler, ':root[data-frame="ruler"] .ruler-ttl > [data-crumb]:only-child')).toMatch(/max-width:\s*100%/);
    const leaf = read("./frames/leaf/leaf.css");
    expect(rule(leaf, ':root[data-frame="leaf"] .leaf-ttl > span')).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(leaf, ':root[data-frame="leaf"] .leaf-ttl > [data-crumb]')).toMatch(/max-width:\s*50%/);
    expect(rule(read("./frames/poster/poster.css"), ':root[data-frame="poster"] .po-tag > span')).toMatch(/text-overflow:\s*ellipsis/);
  });
  it("a workspace row in Settings wraps its name and keeps Open and its menu on the row", () => {
    const css = read("../pages/settings/settingsUi.css");
    expect(rule(css, "\n.set-row.set-row-inline")).toMatch(/flex-wrap:\s*nowrap/);
    expect(rule(css, "\n.set-row .ti")).toMatch(/overflow-wrap:\s*anywhere/);
    expect(read("../pages/settings/Workspaces.tsx")).toContain('class="set-row set-row-inline"');
  });
  it("the tint frame gives first run the whole window when it is narrow", () => {
    const css = read("./frames/tint/tint.css");
    expect(css).toMatch(/@media \(max-width: 720px\) \{ :root\[data-frame="tint"\] \.shell\.setup \{ --frame-left: var\(--tint-gap\); \} \}/);
    // the same width at which the gate hides its sidebar
    expect(read("../styles.css")).toMatch(/@media \(max-width: 720px\) \{[^}]*\n[^}]*\.shell\.setup \{ --sbw: 0px !important; \}/);
  });
  it("a first-run step taller than its card fades where it is cut", () => {
    expect(read("../pages/onboarding/index.tsx")).toContain('class="onb-body mini-scroll-fade"');
  });
  it("the shortcuts list keeps its names readable in a phone-width window", () => {
    const css = read("../styles.css");
    const narrow = css.slice(css.indexOf("@media (max-width: 480px) {\n  .sc-grid"));
    expect(narrow).toMatch(/\.sc-grid \{ grid-template-columns: minmax\(45%, 1fr\) minmax\(0, auto\)/);
    expect(narrow).toMatch(/\.sc-grid \.k \{ flex-wrap: wrap/);
  });
});
