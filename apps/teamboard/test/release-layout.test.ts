// Layout rules from the release inspection (C-09, C-10, C-11, C-23), checked against the Team board stylesheet and markup.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../src/styles.css");

describe("Team board release layout", () => {
  it("centres an empty column's placeholder", () => {
    expect(read("../src/Board.tsx")).toContain('class="col-empty"');
    expect(css).toContain('.col-body > .col-empty.mini-empty-panel[data-size="inline"] { justify-content: center;');
  });
  it("lets columns narrow before the board scrolls, and fades the edge that hides columns", () => {
    expect(css).toContain(".col { width: 272px; flex: 0 1 272px; min-width: 200px;");
    expect(css).toMatch(/\.tb-cols\[data-more-end\] \{[^}]*mask-image/);
    expect(read("../src/Board.tsx")).toContain('toggleAttribute("data-more-end"');
  });
  it("starts a sheet's empty lines at their caption", () => {
    for (const f of ["../src/Blocked.tsx", "../src/TaskSheet.tsx"]) expect(read(f)).toContain('class="tb-flush"');
    expect(css).toContain('.mini-empty-panel.tb-flush[data-size="inline"] { padding-inline: 0; }');
  });
  it("leaves an absent presence stack and field lock to the kit (it renders nothing; ui/kit/src/collab.test.tsx), with no app-side :empty patch", () => {
    expect(css).not.toMatch(/presence-stack:empty|collab-field-lock:empty/);
  });
  it("lifts a card on hover only where motion is welcome and a pointer can hover", () => {
    const block = css.slice(css.indexOf("@media (hover: hover) and (prefers-reduced-motion: no-preference) {"));
    expect(block.slice(0, block.indexOf("\n}\n"))).toContain(".task-wrap:not(.dragging, [data-flying]):hover { translate: 0 -2px; }");
  });
});
