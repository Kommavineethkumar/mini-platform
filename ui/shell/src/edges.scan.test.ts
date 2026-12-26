import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCssTree } from "../../kit/src/kitMotion.scan";
import { must } from "./testSupport";

// The edges of what sits round and over the apps: menus, tips, dialogs, fields and cards, in the kit's and the window's stylesheets.
//   a line is a whole pixel             half a pixel is lost or uneven on an ordinary screen; rings that are finer come from the shadow tokens
//   one ring to a box                   --pop-shadow and --win-shadow bring their own, so none is written beside them
//   dialogs share one corner            --r-2xl, and a popover with content --r-xl, whatever a theme's look puts in their place
// The theme frames (frame/frames/) keep their own feel and are outside this.
const here = dirname(fileURLToPath(import.meta.url));
const css = [...readCssTree(join(here, "../../kit/src")).map((c) => ({ ...c, f: `kit/${c.f}` })), ...readCssTree(here).map((c) => ({ ...c, f: `shell/${c.f}` }))]
  .filter(({ f }) => !f.includes("frame/frames/"));
const rules = css.flatMap(({ f, text }) => [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((m) => ({ f, selector: must(m[1]).trim(), body: must(m[2]) })));
const bodyOf = (file: string, selector: string) => must(rules.find((r) => r.f === file && r.selector === selector), `${file} ${selector}`).body;

describe("edges", () => {
  it("draws every border as a whole pixel or more", () => {
    expect(rules.filter((r) => /(^|[;\s])border(-(top|right|bottom|left))?:\s*0?\.5px/.test(r.body)).map((r) => `${r.f}: ${r.selector}`)).toEqual([]);
  });

  it("writes no ring beside a shadow that brings one", () => {
    expect(rules.filter((r) => /box-shadow:\s*0 0 0 (1px|var\(--bw\)) var\(--hair\),\s*var\(--(pop|win|menu)-shadow\)/.test(r.body) && !/data-frame=/.test(r.selector))
      .map((r) => `${r.f}: ${r.selector}`)).toEqual([]);
  });

  it.each([
    ["kit/tokens.css", ".mini-dialog"], ["kit/tokens.css", ".mini-sheet"], ["shell/styles.css", ".palette"], ["shell/frame/launcher.css", ".lc-panel"],
    ["shell/frame/shareLayout.css", ".sl-dialog"], ["shell/frame/layoutEdit/layoutEdit.css", ".ed-dialog"], ["shell/frame/tabletRooms.css", ".tr-sheet"],
  ])("%s %s has a dialog's corner", (file, selector) => {
    expect(bodyOf(file, selector)).toContain("border-radius: var(--c-dlg-r, var(--r-2xl))");
  });

  it.each([
    ["shell/frame/cueSheet.css", ".cs-panel"], ["shell/frame/rehearse.css", ".rh-list, .rh-card"], ["shell/frame/tideLine.css", ".tide-tray"],
    ["shell/frame/seam.css", ".seam-ledger"], ["shell/frame/lasso.css", ".ls"], ["shell/frame/layoutEdit/point.css", ".pt-panel"], ["shell/frame/picker/picker.css", ".lp-actions"],
  ])("%s %s has a popover's corner", (file, selector) => {
    expect(bodyOf(file, selector)).toContain("border-radius: var(--c-pop-r, var(--r-xl))");
  });

  it.each([
    ["shell/frame/layoutPicker.css", ".lp-input"], ["shell/frame/quickStyle.css", ".qs-input"], ["shell/frame/AutoLook.css", ".al-in"], ["shell/frame/picker/picker.css", ".lp-arg :is(input, select)"],
  ])("%s %s has a field's edge", (file, selector) => {
    expect(bodyOf(file, selector)).toContain("box-shadow: var(--c-field-sh, var(--field-ring))");
    expect(bodyOf(file, selector)).toMatch(/border: 0;/);
  });

  it("gives the Arrange menu the kit menu's edge and no border of its own", () => {
    const own = rules.filter((r) => r.f === "shell/frame/layoutPicker.css" && r.selector.startsWith(".mini-menu:has(.lp)"));
    expect(own.length).toBeGreaterThan(1);
    for (const r of own) if (!/Canvas/.test(r.body)) expect(r.body).not.toMatch(/border/);
  });

  it("lights the sidebar's edge from the pointer's own events, which a drag and drop does not send", () => {
    expect(rules.filter((r) => /\.sb-grip:hover/.test(r.selector))).toEqual([]);
    expect(bodyOf("shell/sidebar.css", ".sb-grip[data-over]::after, .sb-grip:focus-visible::after")).toContain("var(--sb-accent)");
  });

  it("keeps an awning's corners within its own height, so none is shrunk away from the shop's", () => {
    const aw = bodyOf("shell/pages/library/library.css", ".st-aw");
    expect(aw).toContain("--st-aw-r: calc(var(--r-md) - var(--bw))");
    expect(aw.match(/calc\(var\(--st-aw-height\) - var\(--st-aw-r\)\)/g)).toHaveLength(2);
  });
});
