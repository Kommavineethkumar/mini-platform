import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Table rows, widget rows, segments, tabs and a list of small controls respond to the pointer: the colour that changes on hover
// or press is eased (`<prop> var(--dur-fast) var(--ease)` in the rule's transition) and rows, segments and tabs show a press.
// Read from the CSS source with comments stripped. A segment or tab keeps its sliding indicator: the press is a colour on the
// button under the pointer, never on the selected one, and moves nothing.
const dir = dirname(fileURLToPath(import.meta.url));
const css = (f: string) => readFileSync(join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const sources: Record<string, string> = Object.fromEntries(["tokens.css", "widgets.css", "controls.css", "flow.css", "zoom.css"].map((f) => [f, css(f)]));

type Rule = { sel: string; body: string; at: boolean };
/** Every leaf rule in source order; `at` is true for one inside an at-rule (media, supports). */
function leafRules(text: string): Rule[] {
  const out: Rule[] = [];
  const stack: { sel: string; start: number }[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      stack.push({ sel: text.slice(from, i).trim(), start: i + 1 });
      from = i + 1;
    } else if (c === "}") {
      const top = stack.pop();
      if (top && !top.sel.startsWith("@")) out.push({ sel: top.sel.replace(/\s+/g, " "), body: text.slice(top.start, i).trim(), at: stack.some((s) => s.sel.startsWith("@")) });
      from = i + 1;
    }
  }
  return out;
}
const rules: Record<string, Rule[]> = Object.fromEntries(Object.entries(sources).map(([f, t]) => [f, leafRules(t)]));
const parts = (sel: string) => sel.split(/,(?![^(]*\))/).map((s) => s.trim());
/** The top-level rules of a file with a selector part exactly `sel`. */
const exact = (file: string, sel: string) => (rules[file] ?? []).filter((r) => !r.at && parts(r.sel).includes(sel));
/** The `transition` the cascade ends on among those rules (the last declared wins). */
const transitionOf = (file: string, sel: string) => {
  const all = exact(file, sel).flatMap((r) => [...r.body.matchAll(/(?<![-\w])transition\s*:\s*([^;]+)/g)].map((m) => (m[1] ?? "").trim()));
  return all[all.length - 1] ?? "";
};

// Must declare a transition that includes this property.
const EASES: [file: string, selector: string, prop: string][] = [
  ["tokens.css", ".tbl tbody tr td", "background-color"],
  // The select's chevron is two gradients, which cannot be interpolated: their stroke colour is a registered <color> property.
  ["controls.css", "select.inp", "--select-chev"],
  ["widgets.css", "button.wv-row", "background-color"],
  ["widgets.css", ".wv-act", "background-color"],
  ["widgets.css", ".wv-state button", "background-color"],
  ["controls.css", ".mini-num-steps button", "background-color"],
  ...["date", "datetime-local", "month", "week", "time"].map((t): [string, string, string] => ["controls.css", `.inp[type="${t}"]::-webkit-calendar-picker-indicator`, "background-color"]),
  ["flow.css", ".conn-pill", "background-color"],
  ["flow.css", ".code-cell", "background-color"],
  ["flow.css", ".code-cell", "box-shadow"],
  ["flow.css", ".stepper .step-mark", "background-color"],
  ["zoom.css", ".zoom-link", "text-decoration-color"],
  // Added to the transition the segment, tab and slider thumb already have for their colour or movement.
  ["tokens.css", ".mini-seg > button", "background-color"],
  ["tokens.css", ".mini-tabs > button", "background-color"],
  ["controls.css", ".mini-range::-webkit-slider-thumb", "background-color"],
];

// Must have an :active rule (under the selector) that sets this background-color. `.wv-act` rests on --fill2 and hovers on --sel,
// which is as strong as --press, so its press is a step past the fill (as the icon button's is).
const PRESSES: [file: string, selector: string, value: string][] = [
  ["tokens.css", ".row", "var(--press)"],
  ["tokens.css", ".tbl tbody tr[data-clickable]", "var(--press)"],
  ["widgets.css", "button.wv-row", "var(--press)"],
  ["widgets.css", ".wv-act", "color-mix(in srgb, var(--fill2), var(--ink) 14%)"],
  ["tokens.css", ".mini-seg > button", "var(--press)"],
  ["tokens.css", ".mini-tabs > button", "var(--press)"],
];
// A table row's press reads `tr:not(.sel):active td`: compare it without that exclusion so it is found under `.tbl tbody tr`.
const pressRules = (file: string, sel: string) => (rules[file] ?? []).filter((r) => !r.at && parts(r.sel).some((p) => p.replace(":not(.sel):active", ":active").startsWith(`${sel}:active`)));

describe("table rows, widget rows, segments, tabs and small controls ease their colours", () => {
  it.each(EASES)("%s: %s eases %s", (file, sel, prop) => {
    expect(exact(file, sel).length, `a rule for ${sel} in ${file}`).toBeGreaterThan(0);
    const t = transitionOf(file, sel);
    const layers = t.split(/,(?![^()]*\))/).map((l) => l.trim());
    expect(layers, `${sel} transition: ${t}`).toContain(`${prop} var(--dur-fast) var(--ease)`);
  });
});

describe("the select chevron is drawn from the eased property", () => {
  it("select.inp paints both gradients from var(--select-chev) and the hover rule sets --select-chev", () => {
    const base = exact("controls.css", "select.inp").map((r) => r.body).join(";");
    const image = [...base.matchAll(/(?<![-\w])background-image\s*:\s*([^;]+)/g)].map((m) => m[1] ?? "").pop() ?? "";
    expect(image.match(/var\(--select-chev\)/g)?.length, `background-image: ${image}`).toBe(2);
    const hover = exact("controls.css", "select.inp:hover:not(:disabled)");
    expect(hover.length).toBeGreaterThan(0);
    expect(hover.map((r) => r.body).join(";")).toMatch(/(?<![-\w])--select-chev\s*:/);
  });
});

describe("rows, segments and tabs show a press", () => {
  it.each(PRESSES)("%s: %s:active sets background-color %s", (file, sel, value) => {
    const found = pressRules(file, sel);
    expect(found.length, `an :active rule under ${sel}`).toBeGreaterThan(0);
    const last = found.flatMap((r) => [...r.body.matchAll(/(?<![-\w])background-color\s*:\s*([^;]+)/g)].map((m) => (m[1] ?? "").trim())).pop();
    expect(last).toBe(value);
  });

  it("a table row presses only when it does something: no :active rule reaches a row without data-clickable", () => {
    const rowPress = (rules["tokens.css"] ?? []).filter((r) => !r.at && parts(r.sel).some((p) => /^\.tbl\b.*\btr\b.*:active/.test(p)));
    expect(rowPress.length).toBeGreaterThan(0);
    for (const r of rowPress) expect(r.sel, "table-row press selector").toContain("tr[data-clickable]");
    // hover stays on every row
    expect((rules["tokens.css"] ?? []).some((r) => parts(r.sel).includes(".tbl tbody tr:not(.sel):hover td"))).toBe(true);
  });

  it("a segment or tab that is selected takes no press, and the press moves nothing", () => {
    for (const sel of [".mini-seg > button", ".mini-tabs > button"]) {
      const found = pressRules("tokens.css", sel);
      expect(found.length, `an :active rule under ${sel}`).toBeGreaterThan(0);
      for (const r of found) {
        expect(r.sel, `${sel} press selector`).toContain(':not([aria-selected="true"])');
        expect(r.body).not.toMatch(/transform|translate|scale|width|height|left|top|filter|background-image/);
      }
    }
  });

  it("a pressed table row keeps the selected fill: the press excludes .sel", () => {
    const found = pressRules("tokens.css", ".tbl tbody tr[data-clickable]");
    expect(found.length, "an :active rule under .tbl tbody tr[data-clickable]").toBeGreaterThan(0);
    for (const r of found) expect(r.sel, "table-row press selector").toContain(":not(.sel)");
  });

  it("no press rule for a row, segment, tab or widget row reaches a selected, current or on variant except through :not()", () => {
    // The controls this task gave a press, and the markers of a selected variant found in kit and shell (.sel, aria-current,
    // aria-selected, aria-checked, .on, data-on). A press is a colour on the one under the pointer, never on the selected one.
    const pressed = /(?:^|[\s>])(?:\.row|\.tbl|button\.wv-row|\.wv-act|\.mini-seg|\.mini-tabs)(?![-\w])/;
    const selected = /\.sel(?![-\w])|\.on(?![-\w])|\[aria-(?:current|selected|checked|pressed)|\[data-on/;
    const strip = (sel: string) => sel.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, "");
    const hits: string[] = [];
    for (const file of ["tokens.css", "widgets.css"]) {
      for (const r of rules[file] ?? []) {
        for (const p of parts(r.sel)) {
          // A table row's hover fill is as weak as a press against the selected fill, so it is held to the same rule.
          const wash = p.includes(":active") || (p.includes(":hover") && /(?:^|[\s>])\.tbl(?![-\w])/.test(p));
          if (wash && pressed.test(p) && selected.test(strip(p))) hits.push(`${file}: ${p}`);
        }
      }
    }
    expect(hits).toEqual([]);
    // the table-row hover is among the rules read, and it excludes .sel
    const hover = (rules["tokens.css"] ?? []).filter((r) => !r.at && parts(r.sel).some((q) => /^\.tbl tbody tr(?::not\(\.sel\))?:hover td$/.test(q)));
    expect(hover.length, "a :hover rule for .tbl tbody tr td").toBeGreaterThan(0);
    for (const r of hover) expect(r.sel, "table-row hover selector").toContain(":not(.sel)");
    // and the check reads the rules it is meant to: the segment and tab presses exist and exclude the selected one.
    expect(pressRules("tokens.css", ".mini-seg > button").length).toBeGreaterThan(0);
    expect(pressRules("tokens.css", ".mini-tabs > button").length).toBeGreaterThan(0);
  });

  it("a selected segment lands without a fade, so the pressed colour does not linger over the sliding thumb", () => {
    expect(transitionOf("tokens.css", '.mini-seg > button[aria-selected="true"]')).not.toContain("background-color");
    expect(exact("tokens.css", '.mini-seg > button[aria-selected="true"]').some((r) => /(?<![-\w])transition\s*:\s*color /.test(r.body))).toBe(true);
  });

  it("the thumb and the tabs bar still slide, and the range thumb keeps its movement and its reduced forms", () => {
    expect(transitionOf("tokens.css", ".mini-seg .thumb")).toBe("transform var(--dur-layout) var(--ease), width var(--dur-layout) var(--ease)");
    expect(transitionOf("tokens.css", ".mini-tabs .bar")).toBe("transform var(--dur-layout) var(--ease), width var(--dur-layout) var(--ease)");
    expect(transitionOf("controls.css", ".mini-range::-webkit-slider-thumb")).toContain("transform var(--dur-fast) var(--ease)");
    const reduced = sources["tokens.css"]?.match(/:root\[data-motion="reduced"\] \.mini-range::-webkit-slider-thumb \{([^}]*)\}/)?.[1] ?? "";
    const reducedNot = sources["tokens.css"]?.match(/:root:not\(\[data-motion="full"\]\) \.mini-range::-webkit-slider-thumb \{([^}]*)\}/)?.[1] ?? "";
    for (const form of [reduced, reducedNot]) expect(form).toMatch(/transition-property:\s*box-shadow, background-color/);
  });

  it("the range thumb presses to a colour and not on an invalid or disabled slider", () => {
    const press = (rules["tokens.css"] ?? []).filter((r) => parts(r.sel).some((p) => /^\.mini-range:active.*::-webkit-slider-thumb$/.test(p)));
    expect(press.length).toBeGreaterThan(0);
    for (const r of press) {
      expect(r.at, "inside (forced-colors: none), so the system highlight stays").toBe(true);
      expect(r.sel).toContain(":not(:disabled)");
      expect(r.sel).toContain(':not([aria-invalid="true"])');
      expect(r.body).toMatch(/background-color:\s*color-mix\(/);
      expect(r.body).not.toMatch(/transform|scale/);
    }
  });
});

describe("menu rows highlight at once", () => {
  it("no rule for .mi declares a transition (a native menu does not fade its highlight)", () => {
    const withTransition = (rules["tokens.css"] ?? []).filter((r) => parts(r.sel).some((p) => /^\.mi(?![-\w])/.test(p)) && /(?<![-\w])transition/.test(r.body));
    expect(withTransition.map((r) => r.sel)).toEqual([]);
    expect((rules["tokens.css"] ?? []).some((r) => parts(r.sel).some((p) => p.startsWith(".mi:hover")))).toBe(true);
  });
});

describe("plain and ghost buttons answer a press with a colour at every motion level", () => {
  const tok = rules["tokens.css"] ?? [];
  const idx = (re: RegExp) => tok.findIndex((r) => !r.at && parts(r.sel).some((p) => re.test(p)));
  const GHOST = /^\.btn\.ghost:active:not\(:disabled\):where\(:not\(\[aria-disabled="true"\]\)\)$/;
  const PLAIN = /^\.btn:not\(\.primary, \.danger, \.ghost, \.mini-linkbtn\):active:not\(:disabled\):where\(:not\(\[aria-disabled="true"\]\)\)$/;

  it("a ghost button presses to --press, after its hover rule so the press wins over the hover", () => {
    const at = idx(GHOST);
    expect(at, "a .btn.ghost:active rule").toBeGreaterThan(-1);
    expect(tok[at]?.body).toMatch(/^background-color:\s*var\(--press\);?$/);
    expect(at).toBeGreaterThan(idx(/^\.btn\.ghost:hover:not\(:disabled\)$/));
  });

  it("a plain button presses a step past its own fill and keeps its shadow, so the ring does not jump", () => {
    const at = idx(PLAIN);
    expect(at, "a plain .btn:active rule").toBeGreaterThan(-1);
    expect(tok[at]?.body).toMatch(/^background-color:\s*color-mix\(in srgb, var\(--pill\), var\(--ink\) 8%\);?$/);
    expect(tok[at]?.body).not.toMatch(/box-shadow|filter|background-image|!important/);
    // after the plain hover rule (which only sets the shadow), so it wins over it
    expect(at).toBeGreaterThan(idx(/^\.btn:hover:not\(:disabled\)$/));
  });

  it("a plain button that carries its own fill when on (the raised hand) presses from that fill, and outranks the plain press", () => {
    const at = idx(/^\.btn\.live-hand\[aria-pressed="true"\]:active:not\(:disabled\):where\(:not\(\[aria-disabled="true"\]\)\)$/);
    expect(at, "a .btn.live-hand[aria-pressed] :active rule").toBeGreaterThan(-1);
    expect(tok[at]?.body).toMatch(/^background-color:\s*color-mix\(in srgb, var\(--warn-wash\), var\(--ink\) 8%\);?$/);
    // five class-level parts against the plain press rule's four, and later in the file
    expect(at).toBeGreaterThan(idx(PLAIN));
  });

  it("--pill, the plain fill, is a colour in every scheme and material (so the mix is defined), never a gradient", () => {
    const defs = [...(sources["tokens.css"] ?? "").matchAll(/--pill\s*:\s*([^;]+);/g)].map((m) => (m[1] ?? "").trim());
    expect(defs.length).toBeGreaterThanOrEqual(4);
    for (const d of defs) expect(d).toMatch(/^(#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i);
  });

  it("the colour rides the button's own transition, which lists background-color, and no motion block turns it off", () => {
    const rest = tok.filter((r) => !r.at && parts(r.sel).includes(".btn") && /(?<![-\w])transition\s*:/.test(r.body));
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.map((r) => /(?<![-\w])transition\s*:\s*([^;]+)/.exec(r.body)?.[1] ?? "").some((t) => /background-color var\(--dur-fast\) var\(--ease\)/.test(t))).toBe(true);
    // reduced and off keep the colour (the transform is what they drop): no rule scoped to a motion level touches .btn's background
    const motion = tok.filter((r) => /data-motion/.test(r.sel) && /\.btn/.test(r.sel) && /:active/.test(r.sel));
    expect(motion.length).toBeGreaterThan(0);
    for (const r of motion) expect(r.body, r.sel).toMatch(/^transform:\s*none;?$/);
  });
});

