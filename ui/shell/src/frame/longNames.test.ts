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
});
