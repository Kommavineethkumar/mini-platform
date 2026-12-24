// The shared sizes --hit, --hit-sm, --hit-lg and --icon-hit grow to a finger's size on a touch screen and shrink with the compact
// density. A control that writes its height in pixels misses both: Browser's start links stayed 21 px tall under a finger. These
// controls were measured too small; each must keep a height that follows the shared sizes.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const CONTROLS: Record<string, string[]> = {
  "apps/browser/src/ui/styles.css": [".start-search input", ".start-go", ".start-scope-chip", ".start-link"],
  "apps/builder/src/styles.css": [".bd-start-end-btn"],
  "apps/moldable/src/styles.css": [".mo-nav .mini-tabs > button"],
  "apps/notes/src/shelf/shelf.css": [".notes .rail-row"],
  "apps/notes/src/styles.css": [".notes .notes-head .collab-pill", ".notes .list-head .inp", ".notes .list-head .ib"],
  "apps/reader/src/styles.css": [".path-field", ".shortcuts-open"],
  "apps/tables/src/styles.css": [".file", ".find .inp", ".find-x", ".sheets-more", ".files-x", ".start-more"],
  "apps/terminal/src/styles.css": [".term .acts .ib", ".term .tab"],
};
/** The first rule written for exactly this selector. */
function rule(css: string, selector: string): string {
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1]!.trim() === selector) return m[2]!;
  return "";
}

describe("controls that follow the shared target sizes", () => {
  for (const [file, selectors] of Object.entries(CONTROLS)) {
    const css = readFileSync(join(root, file), "utf8");
    for (const selector of selectors) {
      it(`${file}: ${selector}`, () => {
        expect(rule(css, selector)).toMatch(/(?:^|[;\s])(?:min-)?height:[^;]*var\(--(?:icon-)?hit(?:-sm|-lg)?\)/);
      });
    }
  }

  it("Terminal's head grows with its buttons", () => {
    const css = readFileSync(join(root, "apps/terminal/src/styles.css"), "utf8");
    // Through --bar-h, which Sessions and the panel heads share.
    expect(rule(css, ".term .phead, .term .tabs")).toMatch(/height: var\(--bar-h\)/);
    expect(css).toMatch(/--bar-h:[^;]*var\(--icon-hit\)/);
  });
});

describe("a narrow window at the largest text size", () => {
  const read = (app: string) => readFileSync(join(root, `apps/${app}/src/styles.css`), "utf8");
  it("Check-ins' views scroll in their own strip", () => {
    expect(rule(read("checkin"), ".viewbar > .mini-seg")).toMatch(/overflow-x:\s*auto/);
  });
  it("System monitor's facts and small charts stay inside their column", () => {
    expect(rule(read("sysmon"), ".tile .spark")).toMatch(/max-width:\s*100%/);
    expect(rule(read("sysmon"), ".kv")).toContain("minmax(0, 1fr)");
    expect(rule(read("sysmon"), ".kv dd")).toMatch(/overflow-wrap:\s*anywhere/);
  });
  it("Schedule stacks the day's name over its number, sooner with larger text, and its hours keep their whole time", () => {
    expect(rule(read("schedule"), ".schedule-app .grid")).toMatch(/--gutter:\s*calc\(58px \* max\(1, var\(--text-scale/);
    expect(read("schedule")).toMatch(/@container sched-grid \(max-width: 40em\) \{\s*\.schedule-app [^{]*\.day-head \{[^}]*column/);
  });
});
