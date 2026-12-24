// @vitest-environment happy-dom
// K3 of docs/superpowers/plans/2026-12-11-theme-format-2.md (A4, A12): every rule that reads `data-look` sits inside the gated media
// block and carries the contrast guard; the look adds no ungated forced-colours rule beyond the two the plan allows; nothing the
// look adds moves; and the list row's three additive rules (spec 2.1 rows 11 to 13) exist as written, before the forced-colours block.
// K4 adds the other ten marks' rules (rows 1, 2, 23, 24, 29, 30, 31's textarea clamp, 34, 42), each in the file its part lives in.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { Chip } from "./parts/chip";
import { closeAt, LOOK_VARIABLES, stripHooks } from "./testing/lookHooks";

const SRC = dirname(fileURLToPath(import.meta.url));
const GATE = "@media not ((forced-colors: active) or (prefers-contrast: more))";
const FORCED = "@media (forced-colors: active)";
const GUARD = ':not([data-contrast="more"])';

type Rule = { file: string; media: string | null; head: string; body: string };

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** The normal form of lookZero.test.ts: comments out, whitespace collapsed, none left around braces and semicolons. */
const normalise = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").trim();
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ");

/** Every style rule of a stylesheet with the head of the `@media` block it sits in (null at the top level); one entry per rule, selector list whole. */
function parseRules(css: string, file: string, media: string | null = null, out: Rule[] = []): Rule[] {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const head = squash(css.slice(i, open));
    const end = closeAt(css, open + 1, "{", "}");
    if (end < 0) break;
    const body = css.slice(open + 1, end);
    if (head.startsWith("@media")) parseRules(body, file, head, out);
    else if (!head.startsWith("@")) out.push({ file, media, head, body });
    i = end + 1;
  }
  return out;
}

function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...cssFiles(join(dir, e.name)));
    else if (e.name.endsWith(".css")) out.push(join(dir, e.name));
  }
  return out.sort();
}

const FILES = cssFiles(SRC);
const TEXT = new Map(FILES.map((f) => [f, stripComments(readFileSync(f, "utf8"))] as const));
const RULES = FILES.flatMap((f) => parseRules(TEXT.get(f) ?? "", f));

// Every rule the golden holds, flattened: a forced-colours rule not in it was added after the zero-change baseline.
const GOLDEN = new Set(Object.values(JSON.parse(readFileSync(join(SRC, "lookGolden.json"), "utf8")) as Record<string, string[]>).flat());

/** The ungated forced-colours rules of `rules` that the golden does not hold (as the text of lookZero.test.ts writes them). */
function addedForced(rules: readonly Rule[]): string[] {
  return rules
    .filter((r) => r.media === FORCED)
    .map((r) => `${FORCED}{${stripHooks(normalise(`${r.head}{${r.body}}`))}}`)
    .filter((text) => !GOLDEN.has(text));
}

const ALLOWED_FORCED = [
  `${FORCED}{.mini-group{border: 1px solid ButtonText;}}`,
  `${FORCED}{.dark .mini-seg .thumb{background: Highlight;}}`,
  // The kit's own forced-colours cues (no hook): a pressed button, a current row or checked custom radio, a focused pane head, and the
  // menu row the keys are on.
  `${FORCED}{.btn[aria-pressed="true"]:not(.mini-linkbtn, .mini-tb-btn, .live-hand, .primary, .danger){background: Highlight;color: HighlightText;forced-color-adjust: none;}}`,
  `${FORCED}{.row[aria-current]:not([aria-current="false"]), [role="radio"][aria-checked="true"]:not(.mini-radio):not(.mini-switch){outline: 2px solid Highlight;outline-offset: -2px;}}`,
  `${FORCED}{.grip:focus-visible, .pane:focus-within > .phead{outline: 2px solid Highlight;outline-offset: 1px;}}`,
  // A slider under forced colours: one rule per engine, so WebKit and Chromium keep it (controls.css).
  `${FORCED}{.mini-range::-webkit-slider-runnable-track{background: linear-gradient(to right, Highlight var(--p), ButtonText var(--p));forced-color-adjust: none;}}`,
  `${FORCED}{.mini-range::-webkit-slider-thumb{background: Highlight;box-shadow: 0 0 0 2px Canvas, 0 0 0 3px ButtonText;forced-color-adjust: none;}}`,
  `${FORCED}{.mini-range:focus-visible::-webkit-slider-thumb{box-shadow: 0 0 0 2px Canvas, 0 0 0 4px Highlight;}}`,
  `${FORCED}{.mini-range:disabled::-webkit-slider-thumb{background: GrayText;}}`,
  `${FORCED}{[data-keys] .mi:focus{background: Highlight;color: HighlightText !important;forced-color-adjust: none;}}`,
  // The row a search has reached, and a widget's strip of days: its marks are told apart by shape, drawn in the person's own colours.
  `${FORCED}{.mini-find-row[data-lit]{background: Highlight;color: HighlightText;forced-color-adjust: none;}}`,
  `${FORCED}{.wv-days{forced-color-adjust: none;--wv-ink: CanvasText;--wv-ink-2: CanvasText;--d-done: CanvasText;--d-now: Highlight;--d-bar: CanvasText;}}`,
];

/** The one ungated forced-colours rule that names look variables: on :root, every variable of a fill, ink, shadow or weight set to `initial !important`
 *  (so the inline value the SDK or the shell writes on the root loses, and each hook falls back to the kit's own value). No radius variable is in it. */
const RESET_VARS = LOOK_VARIABLES.filter((n) => !n.endsWith("-r")).sort();
function isReset(r: Rule): boolean {
  if (r.media !== FORCED || r.head !== ":root") return false;
  const decls = r.body.split(";").map((d) => squash(d)).filter(Boolean);
  const names = decls.flatMap((d) => (/^--c-([a-z0-9-]+): initial !important$/.exec(d) ?? []).slice(1));
  return names.length === decls.length && JSON.stringify([...names].sort()) === JSON.stringify(RESET_VARS);
}
const addedForcedBesidesReset = (rules: readonly Rule[]) => addedForced(rules.filter((r) => !isReset(r)));

describe("rules that read data-look", () => {
  const reading = RULES.filter((r) => r.head.includes("data-look"));

  it("exist in the kit", () => {
    expect(reading.length).toBeGreaterThanOrEqual(4);
  });

  it("sit inside the gated media block and carry :not([data-contrast=\"more\"]) (A4)", () => {
    for (const r of reading) {
      expect(r.media, `${r.head} in ${relative(SRC, r.file)}`).toBe(GATE);
      expect(r.head, relative(SRC, r.file)).toContain(GUARD);
    }
  });

  it("are the only rules inside a gated block", () => {
    for (const r of RULES.filter((x) => x.media === GATE)) expect(r.head, relative(SRC, r.file)).toContain("data-look");
  });

  it("add no transition, animation or keyframes (A12)", () => {
    for (const [f, css] of TEXT) {
      const open = /@media not \(\(forced-colors:\s*active\)\s*or\s*\(prefers-contrast:\s*more\)\)\s*\{/g;
      for (let m = open.exec(css); m; m = open.exec(css)) {
        const end = closeAt(css, m.index + m[0].length, "{", "}");
        const block = css.slice(m.index, end);
        expect(block, relative(SRC, f)).not.toMatch(/transition|animation|@keyframes/);
      }
    }
  });
});

describe("ungated forced-colours rules added by the look", () => {
  it("are exactly the group border, the dark thumb and the kit's own selected and focus cues", () => {
    expect(addedForcedBesidesReset(RULES).sort()).toEqual([...ALLOWED_FORCED].sort());
  });

  it("flag a third rule", () => {
    const extra = parseRules(`${FORCED} { .mini-lr { color: red; } }`, "x.css");
    expect(addedForcedBesidesReset([...RULES, ...extra]).sort()).toEqual([...ALLOWED_FORCED, `${FORCED}{.mini-lr{color: red;}}`].sort());
  });

  it("do not read a hook or data-look", () => {
    for (const r of RULES.filter((x) => x.media === FORCED && !isReset(x) && addedForced([x]).length)) {
      expect(r.body + r.head).not.toMatch(/--c-|data-look/);
    }
  });
});

describe("the forced-colours reset of the look's variables", () => {
  const rule = (body: string, head = ":root"): Rule => ({ file: "x.css", media: FORCED, head, body });
  const all = RESET_VARS.map((n) => `--c-${n}: initial !important;`);

  it("exists exactly once, in tokens.css", () => {
    const found = RULES.filter(isReset);
    expect(found).toHaveLength(1);
    expect(relative(SRC, found[0]?.file ?? "")).toBe("tokens.css");
  });

  it("covers every non-radius variable and no radius variable (spec 9: hooked radii still apply)", () => {
    expect(RESET_VARS.length).toBe(LOOK_VARIABLES.length - LOOK_VARIABLES.filter((n) => n.endsWith("-r")).length);
    expect(RESET_VARS.some((n) => n.endsWith("-r"))).toBe(false);
  });

  it("accepts the full list and refuses a short list, a radius, a value, a missing !important, a stray declaration or another selector", () => {
    expect(isReset(rule(all.join(" ")))).toBe(true);
    expect(isReset(rule(all.slice(1).join(" ")))).toBe(false);
    expect(isReset(rule([...all, "--c-seg-r: initial !important;"].join(" ")))).toBe(false);
    expect(isReset(rule(all.map((d, i) => (i === 0 ? d.replace("initial", "red") : d)).join(" ")))).toBe(false);
    expect(isReset(rule(all.map((d, i) => (i === 0 ? d.replace(" !important", "") : d)).join(" ")))).toBe(false);
    expect(isReset(rule([...all, "color: red;"].join(" ")))).toBe(false);
    expect(isReset(rule(all.join(" "), ".mini-seg"))).toBe(false);
  });
});

describe("the list row's additive rules (spec 2.1 rows 11 to 13)", () => {
  const file = join(SRC, "parts/listRow.css");
  const rows = RULES.filter((r) => r.file === file && r.media === GATE);
  const prefix = (mark: string) => `:root[data-look~="${mark}"]${GUARD}`;
  const decls = (r: Rule | undefined) => squash(r?.body ?? "").replace(/;$/, "");

  it("has the ink rule with the danger exclusion", () => {
    const r = rows.find((x) => x.head.startsWith(prefix("row-sel-ink")) && x.body.includes("--c-row-sel-ink-c"));
    expect(r?.head).toBe(`${prefix("row-sel-ink")} .mini-lr[data-selected]:not([data-danger]) :is(.mini-lr-lead, .mini-lr-sub, .mini-lr-meta, .mini-lr-trail)`);
    expect(decls(r)).toBe("color: var(--c-row-sel-ink-c)");
  });

  it("has the selected title weight rule in the same block", () => {
    const r = rows.find((x) => x.head.endsWith(".mini-lr-title"));
    expect(r?.head).toBe(`${prefix("row-sel-ink")} .mini-lr[data-selected] .mini-lr-title`);
    expect(decls(r)).toBe("font-weight: 550");
  });

  it("has the tile rule", () => {
    const r = rows.find((x) => x.head.startsWith(prefix("row-sel-tile")));
    expect(r?.head).toBe(`${prefix("row-sel-tile")} .mini-lr[data-selected] .mini-tile`);
    expect(decls(r)).toBe("background: var(--c-row-sel-tile-c)");
  });

  it("has the neutral badge rule", () => {
    const r = rows.find((x) => x.head.startsWith(prefix("row-sel-badge")));
    expect(r?.head).toBe(`${prefix("row-sel-badge")} .mini-lr[data-selected] .mini-badge:not([data-kind])`);
    expect(decls(r)).toBe("background: var(--c-row-sel-badge-c)");
  });

  it("has exactly those four rules, and the gated block precedes the forced-colours block", () => {
    expect(rows.length).toBe(4);
    const css = TEXT.get(file) ?? "";
    const gated = css.search(/@media not \(\(forced-colors/);
    const forced = css.indexOf(FORCED);
    expect(gated).toBeGreaterThan(-1);
    expect(forced).toBeGreaterThan(gated);
  });
});

// K4: the remaining gated rules (spec 2.1 rows 1, 2, 23, 24, 29, 30, 31 textarea clamp, 34, 42; spec 2.2 marks).
const MARKS = ["tab-pill", "check-circle", "check-dashed", "ph-accent", "label-plain", "row-sel-ink", "row-sel-tile", "row-sel-badge", "chip-sh", "chip-glyph"];
const markOf = (r: Rule) => [...r.head.matchAll(/data-look~="([^"]+)"/g)].map((m) => m[1] as string);
const inFile = (rel: string) => RULES.filter((r) => r.file === join(SRC, rel));
const gatedIn = (rel: string) => inFile(rel).filter((r) => r.media === GATE);
const declsOf = (r: Rule | undefined) => squash(r?.body ?? "").replace(/;$/, "");
const pre = (mark: string) => `:root[data-look~="${mark}"]${GUARD}`;
const find = (rel: string, mark: string, tail: string) => gatedIn(rel).find((r) => r.head.startsWith(pre(mark)) && r.head.endsWith(tail));
const NOT_ON = ':not([data-tone]):not(:is([aria-pressed="true"], [data-pressed]))';

/** Specificity (ids, classes, types) of a selector without nesting beyond :not(), which counts its argument. */
function specificity(sel: string): [number, number, number] {
  let s = sel.replace(/:not\(/g, "(");
  const attrs = s.match(/\[[^\]]*\]/g)?.length ?? 0;
  s = s.replace(/\[[^\]]*\]/g, "");
  const els = s.match(/::[\w-]+/g)?.length ?? 0;
  s = s.replace(/::[\w-]+/g, "");
  const pseudo = s.match(/:[\w-]+/g)?.length ?? 0;
  s = s.replace(/:[\w-]+/g, "");
  const classes = s.match(/\.[\w-]+/g)?.length ?? 0;
  s = s.replace(/\.[\w-]+/g, "");
  const types = s.match(/(^|[\s>+~(])[a-z][\w-]*/g)?.length ?? 0;
  return [0, attrs + pseudo + classes, types + els];
}
const higher = (a: number[], b: number[]) => {
  const diff = a.map((n, i) => n - (b[i] ?? 0)).find((d) => d !== 0);
  return diff !== undefined && diff > 0;
};

describe("the marks of spec 2.2", () => {
  const used = new Set(RULES.filter((r) => r.head.includes("data-look~=")).flatMap(markOf));

  it("each of the ten has at least one gated rule that reads it", () => {
    for (const m of MARKS) expect(RULES.some((r) => r.media === GATE && markOf(r).includes(m)), m).toBe(true);
  });

  it("no rule reads a mark that is not in the table", () => {
    expect([...used].filter((m) => !MARKS.includes(m))).toEqual([]);
  });

  it("the only rule that reads data-look without a mark is the textarea clamp", () => {
    const bare = RULES.filter((r) => r.head.includes("data-look") && !r.head.includes("data-look~="));
    expect(bare.map((r) => r.head)).toEqual([`:root[data-look]${GUARD} textarea.inp, :root[data-look]${GUARD} div.inp`]);
  });
});

describe("tab-pill (rows 1 and 2)", () => {
  const f = "tokens.css";
  it("makes the tabs pills and hides the bar and the inset line", () => {
    expect(declsOf(find(f, "tab-pill", ".mini-tabs > button"))).toBe("border-radius: var(--r-pill); padding: 8px 12px");
    expect(declsOf(find(f, "tab-pill", ".mini-tabs .bar"))).toBe("display: none");
    expect(declsOf(find(f, "tab-pill", ".mini-tabs"))).toBe("box-shadow: none");
  });
  it("carries the selected state in the fill and a weight of 600", () => {
    const r = find(f, "tab-pill", '.mini-tabs > button[aria-selected="true"]');
    expect(r, "selected pill rule").toBeDefined();
    expect(declsOf(r)).toBe("background: var(--c-tab-sel-c); font-weight: 600");
  });
});

describe("check (rows 29 and 30)", () => {
  const f = "tokens.css";
  it("check-circle comes after the base .mini-check > .box rule", () => {
    const all = inFile(f);
    const base = all.findIndex((r) => r.media === null && r.head === ".mini-check > .box");
    const circle = all.findIndex((r) => r.head.startsWith(pre("check-circle")));
    expect(base).toBeGreaterThan(-1);
    expect(circle).toBeGreaterThan(base);
    expect(all[circle]?.head).toBe(`${pre("check-circle")} .mini-check > .box`);
    expect(declsOf(all[circle])).toBe("border-radius: 50%");
    expect(all[circle]?.body).not.toMatch(/important/);
  });
  it("check-dashed keys on data-checked, never :checked, and declares box-sizing", () => {
    const rules = gatedIn(f).filter((r) => r.head.startsWith(pre("check-dashed")));
    expect(rules.map((r) => r.head).sort()).toEqual([
      `${pre("check-dashed")} .mini-check > .box:not([data-checked])`,
      `${pre("check-dashed")} .mini-check > .box[data-checked]`,
    ]);
    for (const r of rules) {
      expect(r.head).not.toMatch(/:checked/);
      expect(r.body).toContain("box-sizing: border-box");
    }
    expect(declsOf(rules.find((r) => r.head.endsWith(":not([data-checked])")))).toBe("box-shadow: none; border: 1.5px dashed var(--x-check-ring, var(--hair3)); box-sizing: border-box");
    expect(declsOf(rules.find((r) => r.head.endsWith("[data-checked]")))).toBe("border: 1.5px dashed transparent; box-sizing: border-box");
  });
});

describe("the textarea clamp (row 31)", () => {
  const sel = `:root[data-look]${GUARD} textarea.inp`;
  const divSel = `:root[data-look]${GUARD} div.inp`;
  const rule = RULES.find((r) => r.head === `${sel}, ${divSel}`);
  
  it("exists with the exact text, gated, with its style-ok comment", () => {
    expect(rule?.media).toBe(GATE);
    expect(declsOf(rule)).toBe("border-radius: min(var(--c-field-r, var(--r-md)), 16px)");
    expect(readFileSync(join(SRC, "tokens.css"), "utf8")).toContain("/* style-ok: clamp for a tall box */");
  });
  it("has specificity (0,4,1), above .inp and a one-class consumer rule", () => {
    expect(specificity(sel)).toEqual([0, 4, 1]);
    expect(specificity(divSel)).toEqual([0, 4, 1]);
    expect(higher(specificity(sel), specificity(".consumer"))).toBe(true);
    expect(higher(specificity(sel), specificity(".inp"))).toBe(true);
  });
  it("matches a root whose data-look is empty, and not a root without one", () => {
    // One fresh document per state: happy-dom caches a failed match per element, so a root attribute changed afterwards would not be seen.
    const inDoc = (attrs: Record<string, string>) => {
      const doc = document.implementation.createHTMLDocument("");
      for (const [k, v] of Object.entries(attrs)) doc.documentElement.setAttribute(k, v);
      doc.body.innerHTML = '<textarea class="inp"></textarea>';
      return (doc.querySelector("textarea") as HTMLTextAreaElement).matches(sel);
    };
    expect(inDoc({})).toBe(false);
    expect(inDoc({ "data-look": "" })).toBe(true);
    expect(inDoc({ "data-look": "tab-pill" })).toBe(true);
    expect(inDoc({ "data-look": "", "data-contrast": "more" })).toBe(false);
  });
  it("also clamps a div used as a field, which wraps onto several lines like a textarea (Portal's recipient box)", () => {
    const doc = document.implementation.createHTMLDocument("");
    doc.documentElement.setAttribute("data-look", "");
    doc.body.innerHTML = '<div class="inp"></div><div class="x"></div><input class="inp">';
    expect(doc.querySelector("div.inp")?.matches(divSel)).toBe(true);
    expect(doc.querySelector("div.x")?.matches(divSel)).toBe(false);
    expect(doc.querySelector("input.inp")?.matches(`${sel}, ${divSel}`)).toBe(false);
  });
});

describe("the placeholder and the plain label (rows 34 and 42)", () => {
  it("ph-accent paints the placeholder in --accent-text, in controls.css", () => {
    const rules = gatedIn("controls.css").filter((r) => r.head.includes(pre("ph-accent")));
    expect(rules.length).toBe(1);
    expect(rules[0]?.head).toBe(`${pre("ph-accent")} .inp::placeholder, ${pre("ph-accent")} textarea.inp::placeholder`);
    expect(declsOf(rules[0])).toBe("color: var(--accent-text); opacity: 1");
  });
  it("label-plain removes the case and the tracking from .cap and .tbl th", () => {
    const rules = gatedIn("tokens.css").filter((r) => r.head.includes(pre("label-plain")));
    expect(rules.length).toBe(1);
    expect(rules[0]?.head).toBe(`${pre("label-plain")} .cap, ${pre("label-plain")} .tbl th`);
    expect(declsOf(rules[0])).toBe("text-transform: none; letter-spacing: 0");
  });
});

describe("the chip rules (rows 23 and 24)", () => {
  const f = "parts/chip.css";
  const base = `.chip.mini-chip${NOT_ON}`;
  const sh = find(f, "chip-sh", "");
  const glyph = find(f, "chip-glyph", "");

  it("chip-sh and chip-glyph exist with the exact selectors, each carrying the not-pressed test", () => {
    expect(sh?.head).toBe(`${pre("chip-sh")} ${base}`);
    expect(declsOf(sh)).toBe("box-shadow: var(--c-chip-sh)");
    expect(glyph?.head).toBe(`${pre("chip-glyph")} ${base} > svg, ${pre("chip-glyph")} ${base} .mini-chip-body > svg`);
    expect(declsOf(glyph)).toBe("color: var(--c-chip-glyph-c)");
  });
  it("the gated block precedes the trailing forced-colours block", () => {
    const css = TEXT.get(join(SRC, f)) ?? "";
    const gated = css.search(/@media not \(\(forced-colors/);
    expect(gated).toBeGreaterThan(-1);
    expect(css.lastIndexOf(FORCED)).toBeGreaterThan(gated);
  });

  describe("on rendered chips", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    afterEach(() => { act(() => render(null, root)); });
    // The root prefix is asserted above, as text; here the part after it is matched against rendered chips (happy-dom caches
    // a failed match against a root whose attribute changes later, so the prefix is left to the string checks).
    const matched = (sel: string) => [...root.querySelectorAll("*")].filter((el) => el.matches(sel));
    const shSel = base;
    const glyphAny = `${base} > svg, ${base} .mini-chip-body > svg`;
    const draw = (node: ComponentChild) => { act(() => render(node, root)); };

    it("a plain chip is matched by both", () => {
      draw(h(Chip, { icon: "check", onClick: () => {}, pressed: false }, "Open"));
      expect(matched(shSel).length).toBe(1);
      expect(matched(glyphAny).length).toBe(1);
    });
    it("a chip with data-pressed is matched by neither", () => {
      draw(h(Chip, { icon: "check", pressed: true, onClick: () => {} }, "Open"));
      expect(matched(shSel)).toEqual([]);
      expect(matched(glyphAny)).toEqual([]);
      draw(h(Chip, { icon: "check" }, "Open"));
      const el = root.querySelector(".mini-chip") as HTMLElement;
      el.setAttribute("data-pressed", "");
      expect(matched(shSel)).toEqual([]);
      expect(matched(glyphAny)).toEqual([]);
    });
    it("a toned chip is matched by neither", () => {
      draw(h(Chip, { tone: "ok", icon: "check" }, "Done"));
      expect(matched(shSel)).toEqual([]);
      expect(matched(glyphAny)).toEqual([]);
    });
    it("in a removable chip only the chip's own leading svg is matched, not the remove button's icon", () => {
      draw(h(Chip, { icon: "check", onRemove: () => {} }, "Open"));
      const hit = matched(glyphAny);
      expect(hit.length).toBe(1);
      expect(hit[0]?.closest(".mini-chip-x")).toBeNull();
      expect(root.querySelector(".mini-chip-x svg")?.matches(glyphAny)).toBe(false);
    });
  });
});
