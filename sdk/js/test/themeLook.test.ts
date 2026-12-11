// Theme format 2 (spec 2026-12-11-theme-format-2-design.md, sections 1.3 to 1.6, 2 and 3): compileLook, LOOK_SLOTS and compositeOver.
import { describe, expect, it } from "vitest";
import { parseLook } from "../src/protocol";
import { LOOK_LIMITS, LOOK_PROPS, LOOK_SLOTS, type LookSource, type LookTokens, compileLook, compositeOver } from "../src/themeLook";
// A copy of Mist's source and tokens (ui/shell/src/themes/mist/theme.json, spec section 8) and the compiled output spec 3.3 prints. It is
// self-contained so the SDK tests need nothing from the shell; mist.look.test.ts in the shell holds the shipped file to its own numbers.
// When theme.json changes, change this copy to match.
const MIST_SOURCE = {"scales": {"radii": {"pill": "round", "btn": 12, "tile": 10, "row": 14, "card": 16, "group": 26, "field": 34, "pop": 16, "dialog": 26}, "shadows": {"pop": [{"spread": 1, "color": "$hair"}, {"y": 12, "blur": 32, "color": "$x-shade@16"}], "lift": [{"y": 1, "blur": 3, "color": "$x-shade@12"}], "chip": [{"spread": 1, "color": "$hair"}, {"y": 1, "blur": 2, "color": "$x-shade@8"}], "cardsh": [{"spread": 1, "color": "$hair"}, {"y": 1, "blur": 1, "color": "$x-shade@6"}], "glow": [{"spread": 1, "color": "$faint"}, {"y": 8, "blur": 40, "color": "$accent@16"}], "glow-hov": [{"spread": 1, "color": "$muted"}, {"y": 8, "blur": 40, "color": "$accent@22"}], "foot": [{"y": -2, "inset": true, "color": "$accent@28"}]}}, "components": {"tab": {"rest": {"shape": "pill"}, "selected": {"fill": "$x-pick"}}, "seg": {"rest": {"fill": "$x-fill", "radius": "$pill"}}, "seg-thumb": {"rest": {"fill": "$x-lift", "radius": "$pill", "elevation": "$lift"}}, "row": {"rest": {"radius": "$row"}, "hover": {"fill": "$x-soft"}, "selected": {"fill": "$x-pick", "ink": "$ink", "tile-fill": "$x-lift", "badge-fill": "$x-lift"}}, "tile": {"rest": {"fill": "$x-fill", "radius": "$tile", "elevation": "none"}}, "tile-accent": {"rest": {"fill": "$accent@8", "elevation": "$foot"}}, "badge": {"rest": {"fill": "$x-fill", "radius": "$pill"}}, "chip": {"rest": {"fill": "$x-chip", "radius": "$pill", "elevation": "$chip"}}, "button": {"rest": {"fill": "$x-fill", "radius": "$btn", "elevation": "none"}, "hover": {"elevation": "$lift"}}, "check": {"rest": {"shape": "circle", "edge": "dashed"}}, "field": {"rest": {"radius": "$field", "elevation": "$glow", "placeholder": "accent"}, "hover": {"elevation": "$glow-hov"}}, "card": {"rest": {"radius": "$card", "elevation": "$cardsh"}}, "group": {"rest": {"fill": "$x-fill", "radius": "$group", "elevation": "none"}}, "label": {"rest": {"weight": 500, "case": "plain"}}, "popover": {"rest": {"fill": "$raised", "radius": "$pop", "elevation": "$pop"}}, "dialog": {"rest": {"radius": "$dialog"}}}};

const MIST_TOKENS = {
  light: {"ground": "#ffffff", "raised": "#ffffff", "ink": "#111111", "muted": "#606060", "faint": "#6c6c6c", "accent": "#2f6bd0", "on-accent": "#ffffff", "desk": "#f4f4f4", "side": "#f9f9f9", "wash": "#f4f4f4", "raised2": "#f4f4f4", "field": "#ffffff", "hair": "#0000000f", "x-fill": "#f4f4f4", "x-pick": "#eeeeee", "x-soft": "#f2f2f2", "x-lift": "#ffffff", "x-chip": "#ffffff", "x-shade": "#111111"},
  dark: {"ground": "#141414", "raised": "#141414", "ink": "#f2f2f2", "muted": "#a8a8a8", "faint": "#999999", "accent": "#7ba5ee", "on-accent": "#0b1220", "wash": "#1f1f1f", "field": "#141414", "hair": "#ffffff1a", "x-fill": "#1f1f1f", "x-pick": "#282828", "x-soft": "#222222", "x-lift": "#2e2e2e", "x-chip": "#1a1a1a", "x-shade": "#000000"},
};

const MIST_EXPECTED = {
  light: {"c": {"tab-sel-c": "#eeeeee", "seg-c": "#f4f4f4", "seg-r": "999px", "thumb-c": "#ffffff", "thumb-r": "999px", "thumb-sh": "0px 1px 3px 0px #1111111f", "row-r": "14px", "row-hov-c": "#f2f2f2", "row-sel-c": "#eeeeee", "row-sel-ink-c": "#111111", "row-sel-tile-c": "#ffffff", "row-sel-badge-c": "#ffffff", "tile-c": "#f4f4f4", "tile-r": "10px", "tile-sh": "none", "tilea-c": "#eff3fb", "tilea-sh": "inset 0px -2px 0px 0px #2f6bd047", "badge-c": "#f4f4f4", "badge-r": "999px", "chip-c": "#ffffff", "chip-r": "999px", "chip-sh": "0px 0px 0px 1px #0000000f, 0px 1px 2px 0px #11111114", "btn-c": "#f4f4f4", "btn-r": "12px", "btn-sh": "none", "btn-hov-sh": "0px 1px 3px 0px #1111111f", "field-r": "34px", "field-sh": "0px 0px 0px 1px #6c6c6c, 0px 8px 40px 0px #2f6bd029", "field-hov-sh": "0px 0px 0px 1px #606060, 0px 8px 40px 0px #2f6bd038", "card-r": "16px", "card-sh": "0px 0px 0px 1px #0000000f, 0px 1px 1px 0px #1111110f", "group-c": "#f4f4f4", "group-r": "26px", "group-sh": "none", "label-wt": "500", "pop-c": "#ffffff", "pop-r": "16px", "pop-sh": "0px 0px 0px 1px #0000000f, 0px 12px 32px 0px #11111129", "dlg-r": "26px"}, "m": ["tab-pill", "row-sel-ink", "row-sel-tile", "row-sel-badge", "chip-sh", "check-circle", "check-dashed", "ph-accent", "label-plain"]},
  dark: {"c": {"tab-sel-c": "#282828", "seg-c": "#1f1f1f", "seg-r": "999px", "thumb-c": "#2e2e2e", "thumb-r": "999px", "thumb-sh": "0px 1px 3px 0px #0000001f", "row-r": "14px", "row-hov-c": "#222222", "row-sel-c": "#282828", "row-sel-ink-c": "#f2f2f2", "row-sel-tile-c": "#2e2e2e", "row-sel-badge-c": "#2e2e2e", "tile-c": "#1f1f1f", "tile-r": "10px", "tile-sh": "none", "tilea-c": "#1c1f25", "tilea-sh": "inset 0px -2px 0px 0px #7ba5ee47", "badge-c": "#1f1f1f", "badge-r": "999px", "chip-c": "#1a1a1a", "chip-r": "999px", "chip-sh": "0px 0px 0px 1px #ffffff1a, 0px 1px 2px 0px #00000014", "btn-c": "#1f1f1f", "btn-r": "12px", "btn-sh": "none", "btn-hov-sh": "0px 1px 3px 0px #0000001f", "field-r": "34px", "field-sh": "0px 0px 0px 1px #999999, 0px 8px 40px 0px #7ba5ee29", "field-hov-sh": "0px 0px 0px 1px #a8a8a8, 0px 8px 40px 0px #7ba5ee38", "card-r": "16px", "card-sh": "0px 0px 0px 1px #ffffff1a, 0px 1px 1px 0px #0000000f", "group-c": "#1f1f1f", "group-r": "26px", "group-sh": "none", "label-wt": "500", "pop-c": "#141414", "pop-r": "16px", "pop-sh": "0px 0px 0px 1px #ffffff1a, 0px 12px 32px 0px #00000029", "dlg-r": "26px"}, "m": ["tab-pill", "row-sel-ink", "row-sel-tile", "row-sel-badge", "chip-sh", "check-circle", "check-dashed", "ph-accent", "label-plain"]},
};

const T: LookTokens = { ground: "#ffffff", ink: "#111111", muted: "#606060", faint: "#6c6c6c", accent: "#2f6bd0", "on-accent": "#ffffff", hair: "#0000000f", "x-fill": "#f4f4f4", "x-shade": "#111111" };
const comp = (components: LookSource["components"], scales?: LookSource["scales"]): LookSource => ({ ...(scales ? { scales } : {}), components });
const err = (src: LookSource | undefined, tokens: LookTokens = T, o?: Parameters<typeof compileLook>[2]) => {
  try { compileLook(src, tokens, o); } catch (e) { return (e as Error).message; }
  return null;
};

describe("LOOK_SLOTS", () => {
  it("has the totals of spec 2.1", () => {
    expect(LOOK_SLOTS).toHaveLength(46);
    expect(new Set(LOOK_SLOTS.map((s) => s.component)).size).toBe(16);
    expect(LOOK_SLOTS.filter((s) => s.variable !== null)).toHaveLength(41);
    expect(LOOK_SLOTS.filter((s) => s.mark !== null)).toHaveLength(10);
    for (const s of LOOK_SLOTS) if (s.variable !== null) expect(s.variable).toMatch(/-(?:c|r|sh|wt)$/);
  });
  it("LOOK_PROPS is frozen, has 41 entries and equals the variable column", () => {
    expect(LOOK_PROPS).toHaveLength(41);
    expect(Object.isFrozen(LOOK_PROPS)).toBe(true);
    expect(LOOK_PROPS).toEqual(LOOK_SLOTS.flatMap((s) => (s.variable ? [`--c-${s.variable}`] : [])));
  });
  it("keeps each row on one line with variable: null or a quoted name (the adoption checker reads it by regex)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/themeLook.ts", import.meta.url), "utf8");
    expect(src.match(/^ {2}\{ component: .*variable: (?:null|"[a-z-]+"), mark: (?:null|"[a-z-]+") \},$/gm)).toHaveLength(46);
  });
});

describe("compileLook: worked examples (spec 3.3)", () => {
  const x = (components: LookSource["components"], scales?: LookSource["scales"], tokens: LookTokens = { ...T, "x-fill": "#f4f4f4" }, o?: Parameters<typeof compileLook>[2]) => compileLook(comp(components, scales), tokens, o);
  it("fill", () => expect(x({ seg: { rest: { fill: "$x-fill" } } }).c).toEqual({ "seg-c": "#f4f4f4" }));
  it("radius from a scale", () => expect(x({ seg: { rest: { radius: "$pill" } } }, { radii: { pill: "round" } }).c).toEqual({ "seg-r": "999px" }));
  it("elevation, one layer", () => expect(x({ "seg-thumb": { rest: { elevation: "$lift" } } }, { shadows: { lift: [{ y: 1, blur: 3, color: "$x-shade@12" }] } }).c).toEqual({ "thumb-sh": "0px 1px 3px 0px #1111111f" }));
  it("elevation, two layers, own alpha kept", () => {
    const shadows = { chip: [{ spread: 1, color: "$hair" }, { y: 1, blur: 2, color: "$x-shade@8" }] };
    expect(x({ chip: { rest: { elevation: "$chip" } } }, { shadows }).c).toEqual({ "chip-sh": "0px 0px 0px 1px #0000000f, 0px 1px 2px 0px #11111114" });
  });
  it("accent fill in both targets", () => {
    const c = { "tile-accent": { rest: { fill: "$accent@8" } } };
    expect(x(c).c).toEqual({ "tilea-c": "#eff3fb" });
    expect(x(c, undefined, T, { target: "css" }).c).toEqual({ "tilea-c": "color-mix(in srgb, var(--sys-accent) 8%, #ffffff)" });
    expect(x(c, undefined, T, { accent: "#c0392b" }).c).toEqual({ "tilea-c": "#faefee" });
    expect(x({ "tile-accent": { rest: { fill: "$accent" } } }, undefined, T, { target: "css" }).c).toEqual({ "tilea-c": "var(--sys-accent)" });
  });
  it("accent shadow in both targets", () => {
    const s = { shadows: { foot: [{ y: -2, inset: true, color: "$accent@28" }] } };
    const c = { "tile-accent": { rest: { elevation: "$foot" } } };
    expect(x(c, s).c).toEqual({ "tilea-sh": "inset 0px -2px 0px 0px #2f6bd047" });
    expect(x(c, s, T, { target: "css" }).c).toEqual({ "tilea-sh": "inset 0px -2px 0px 0px color-mix(in srgb, var(--sys-accent) 28%, transparent)" });
  });
  it("an enum sets a mark and no variable; a weight is a string", () => {
    expect(x({ check: { rest: { shape: "circle" } } })).toEqual({ c: {}, m: ["check-circle"] });
    expect(x({ label: { rest: { weight: 500 } } }).c).toEqual({ "label-wt": "500" });
  });
  it("@N over an opaque token is composited over ground", () => expect(x({ seg: { rest: { fill: "$x-fill@10" } } }).c).toEqual({ "seg-c": "#fefefe" }));
  it("a token with its own alpha is composited, and refuses @N", () => {
    expect(x({ seg: { rest: { fill: "$hair" } } }).c["seg-c"]).toBe(compositeOver("#0000000f", "#ffffff"));
    expect(err(comp({ seg: { rest: { fill: "$hair@10" } } }))).toBe("components.seg.rest.fill $hair already carries its own transparency, so @N is not allowed");
  });
  it("undefined, {} and a source without components give the empty look", () => {
    expect(compileLook(undefined, T)).toEqual({ c: {}, m: [] });
    expect(compileLook({}, T)).toEqual({ c: {}, m: [] });
    expect(compileLook({ components: {} }, T)).toEqual({ c: {}, m: [] });
  });
  it("a numeric radius is <n>px", () => expect(x({ button: { rest: { radius: 12 } } }).c).toEqual({ "btn-r": "12px" }));
});

describe("compositeOver", () => {
  it("matches the spec 1.5 vectors", () => {
    expect(compositeOver("#2f6bd0@8", "#ffffff")).toBe("#eff3fb");
    expect(compositeOver("#7ba5ee@8", "#141414")).toBe("#1c1f25");
    expect(compositeOver("#ffffff@8", "#141414")).toBe("#262626");
    expect(compositeOver("#000000@8", "#ffffff")).toBe("#ebebeb");
    expect(compositeOver("#c0392b@8", "#ffffff")).toBe("#faefee");
    expect(compositeOver("#f4f4f4@10", "#ffffff")).toBe("#fefefe");
    expect(compositeOver("#0000000f", "#ffffff")).toBe("#f0f0f0");
  });
  it("is byte-quantised, not the unquantised blend", () => expect(compositeOver("#2f6bd0@8", "#ffffff")).not.toBe("#eef3fb"));
  it("takes an 8-digit fg as its own alpha", () => expect(compositeOver("#2f6bd014", "#ffffff")).toBe("#eff3fb"));
  it("refuses a percent outside 1 to 99", () => {
    for (const p of ["500", "100", "0", "00", "150"]) expect(() => compositeOver(`#2f6bd0@${p}`, "#ffffff")).toThrow();
  });
  it("refuses a background that is not exactly an opaque #rrggbb", () => {
    for (const bg of ["#ffffffzz", "#ffffff80", "#fff", "ffffff", "#ffffff "]) expect(() => compositeOver("#2f6bd0@8", bg)).toThrow();
  });
});

describe("compileLook: errors (spec 1.3 to 1.5)", () => {
  const scales: LookSource["scales"] = { radii: { pill: "round" }, shadows: { lift: [{ y: 1, blur: 3, color: "$x-shade@12" }] } };
  const cases: [string, LookSource, string][] = [
    ["scales key", { scales: { colors: {} } as never }, "scales.colors is not a scale"],
    ["scale entry name", { scales: { radii: { Big: 1 } } }, "scales.radii.Big is not a valid name"],
    ["radii cap", { scales: { radii: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`r${i}`, 1])) } }, "scales.radii has more than 16 entries"],
    ["shadows cap", { scales: { shadows: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`s${i}`, [{ color: "$ink" }]])) } }, "scales.shadows has more than 12 entries"],
    ["radius value", { scales: { radii: { a: 41 } } }, 'scales.radii.a must be a whole number 0 to 40 or "round"'],
    ["shadow layers", { scales: { shadows: { a: [] } } }, "scales.shadows.a must be 1 to 3 layers"],
    ["layer key", { scales: { shadows: { a: [{ color: "$ink", z: 1 } as never] } } }, "scales.shadows.a[0].z is not part of a layer"],
    ["layer offset", { scales: { shadows: { a: [{ x: 41, color: "$ink" }] } } }, "scales.shadows.a[0].x must be a whole number -40 to 40"],
    ["layer blur", { scales: { shadows: { a: [{ blur: 81, color: "$ink" }] } } }, "scales.shadows.a[0].blur must be a whole number 0 to 80"],
    ["layer inset", { scales: { shadows: { a: [{ inset: "y" as never, color: "$ink" }] } } }, "scales.shadows.a[0].inset must be true or false"],
    ["layer colour", { scales: { shadows: { a: [{ color: "#fff" }] } } }, "scales.shadows.a[0].color must be $token or $token@N"],
    ["shadow length", { scales: { shadows: { a: [{ x: -40, y: -40, blur: 80, spread: -40, inset: true, color: "$hair" }, { x: -40, y: -40, blur: 80, spread: -40, inset: true, color: "$hair" }, { x: -40, y: -40, blur: 80, spread: -40, inset: true, color: "$hair" }] } } }, "scales.shadows.a compiles to more than 79 characters"],
    ["component", comp({ nope: {} }), "components.nope is not a component a theme can style"],
    ["state", comp({ seg: { open: {} } }), "components.seg.open is not a state of seg"],
    ["slot", comp({ seg: { rest: { glow: "$ink" } } }), "components.seg.rest.glow is not a slot of seg"],
    ["fill kind", comp({ seg: { rest: { fill: "red" } } }), "components.seg.rest.fill must be a $token or $token@N (a fill)"],
    ["ink kind", comp({ row: { selected: { ink: "red" } } }), "components.row.selected.ink must be a $token with no @N (an ink)"],
    ["ink @N", comp({ row: { selected: { ink: "$ink@50" } } }), "components.row.selected.ink an ink takes no @N"],
    ["ink accent", comp({ row: { selected: { ink: "$accent" } } }), "components.row.selected.ink an ink cannot use $accent or $on-accent"],
    ["ink on-accent", comp({ chip: { rest: { glyph: "$on-accent" } } }), "components.chip.rest.glyph an ink cannot use $accent or $on-accent"],
    ["radius kind", comp({ seg: { rest: { radius: "x" } } }), "components.seg.rest.radius must be a $radius-name or a whole number 0 to 40"],
    ["radius ref", comp({ seg: { rest: { radius: "$nope" } } }, scales), "components.seg.rest.radius $nope is not a scale"],
    ["elevation kind", comp({ tile: { rest: { elevation: "x" } } }), "components.tile.rest.elevation must be a $shadow-name or none"],
    ["weight", comp({ label: { rest: { weight: 425 } } }), "components.label.rest.weight must be 400 to 700 in steps of 50"],
    ["enum", comp({ check: { rest: { shape: "square" } } }), 'components.check.rest.shape must be "circle"'],
    ["unknown token", comp({ seg: { rest: { fill: "$nope" } } }), "components.seg.rest.fill $nope is not a token of this theme"],
    ["#rgb", comp({ seg: { rest: { fill: "$short" } } }), "components.seg.rest.fill $short is not #rrggbb or #rrggbbaa"],
  ];
  for (const [name, src, msg] of cases) it(name, () => expect(err(src, { ...T, short: "#abc" })).toBe(msg));
  it("$accent without accent and on-accent", () => {
    const { accent: _a, ...rest } = T;
    expect(err(comp({ "tile-accent": { rest: { fill: "$accent@8" } } }), rest)).toBe("components.tile-accent.rest.fill uses $accent, so tokens.<mode> must give accent and on-accent");
  });
  it("scales are validated even without components", () => {
    expect(err({ scales: { radii: { a: 99 } } })).toBe('scales.radii.a must be a whole number 0 to 40 or "round"');
    expect(compileLook({ scales: { radii: { a: 4 } } }, T)).toEqual({ c: {}, m: [] });
  });
  it("uppercase hex is refused", () => expect(err(comp({ seg: { rest: { fill: "$x-fill" } } }, undefined), { ...T, "x-fill": "#F4F4F4" })).toBe("components.seg.rest.fill $x-fill is not #rrggbb or #rrggbbaa"));
  it("own-property lookups only", () => {
    for (const k of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      expect(err(comp({ seg: { rest: { fill: `$${k}` } } }), T), k).toBe(`components.seg.rest.fill $${k} is not a token of this theme`);
      expect(err(comp({ [k]: {} }) , T), k).toBe(`components.${k} is not a component a theme can style`);
      expect(err(comp({ seg: { [k]: {} } }), T), k).toBe(`components.seg.${k} is not a state of seg`);
      expect(err(comp({ seg: { rest: { [k]: "$ink" } } }), T), k).toBe(`components.seg.rest.${k} is not a slot of seg`);
    }
    expect(err(comp({ seg: { rest: { radius: "$constructor" } } }, { radii: { pill: "round" } }))).toBe("components.seg.rest.radius $constructor is not a scale");
    expect(compileLook(comp({ seg: { rest: { radius: "$constructor" } } }, { radii: { constructor: 5 } }), T).c).toEqual({ "seg-r": "5px" });
    for (const k of ["__proto__", "toString", "hasOwnProperty"]) expect(err({ scales: { radii: { [k]: 1 } } }), k).toBe(`scales.radii.${k} is not a valid name`);
  });
});

describe("compileLook: determinism and shape", () => {
  const full = (): LookSource => ({
    scales: { radii: { pill: "round" }, shadows: { s: [{ color: "$hair" }] } },
    components: Object.fromEntries(LOOK_SLOTS.map((s) => [s.component, {}])),
  });
  function everything(): LookSource {
    const comps: Record<string, Record<string, Record<string, string | number>>> = {};
    for (const s of LOOK_SLOTS) {
      const v = s.kind === "fill" ? "$x-fill" : s.kind === "ink" ? "$ink" : s.kind === "radius" ? "$pill" : s.kind === "elevation" ? "$s" : s.kind === "weight" ? 500 : s.kind.slice(5);
      const states = comps[s.component] ?? {};
      comps[s.component] = states;
      const slots = states[s.state] ?? {};
      states[s.state] = slots;
      slots[s.slot] = v;
    }
    return { scales: full().scales, components: comps };
  }
  it("a source that sets every slot emits exactly LOOK_PROPS and every mark", () => {
    const look = compileLook(everything(), T);
    expect(Object.keys(look.c).map((k) => `--c-${k}`)).toEqual([...LOOK_PROPS]);
    expect(look.m).toHaveLength(10);
  });
  it("key order in the source does not change the output", () => {
    const a = everything();
    const rev = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).reverse());
    const b: LookSource = { scales: a.scales, components: rev(Object.fromEntries(Object.entries(a.components ?? {}).map(([c, st]) => [c, rev(Object.fromEntries(Object.entries(st).map(([s, sl]) => [s, rev(sl)])))]))) as never };
    expect(JSON.stringify(compileLook(b, T))).toBe(JSON.stringify(compileLook(a, T)));
  });
  it("has caps for the defensive bounds", () => {
    expect(LOOK_LIMITS.variables).toBe(64);
    expect(LOOK_LIMITS.marks).toBe(12);
    expect(LOOK_LIMITS.valueLength).toBe(79);
    expect(LOOK_PROPS.length).toBeLessThanOrEqual(LOOK_LIMITS.variables);
  });
});

describe("Mist (spec 3.3 and section 8)", () => {
  for (const mode of ["light", "dark"] as const) {
    it(`${mode}: app output equals the spec's computed output`, () => {
      const look = compileLook(MIST_SOURCE as LookSource, MIST_TOKENS[mode], { target: "app" });
      expect(look).toEqual(MIST_EXPECTED[mode]);
      expect(Object.keys(look.c)).toHaveLength(39);
      expect(look.m).toHaveLength(9);
    });
    it(`${mode}: the two targets differ in exactly four variables (Z6)`, () => {
      const app = compileLook(MIST_SOURCE as LookSource, MIST_TOKENS[mode], { target: "app" });
      const css = compileLook(MIST_SOURCE as LookSource, MIST_TOKENS[mode], { target: "css" });
      expect(app.m).toEqual(css.m);
      expect(Object.keys(app.c).filter((k) => app.c[k] !== css.c[k]).sort()).toEqual(["field-hov-sh", "field-sh", "tilea-c", "tilea-sh"]);
    });
    it(`${mode}: every app value is opaque lowercase, within 79 characters, and passes the parseLook grammar`, () => {
      const look = compileLook(MIST_SOURCE as LookSource, MIST_TOKENS[mode], { target: "app" });
      for (const [k, v] of Object.entries(look.c)) {
        expect(v.length, k).toBeLessThanOrEqual(79);
        expect(v, k).toBe(v.toLowerCase());
        if (k.endsWith("-c")) expect(v, k).toMatch(/^#[0-9a-f]{6}$/);
        expect(v, k).toMatch(/^[#0-9a-f px%,\-a-z]+$/);
      }
      expect(parseLook(look)).toEqual(look);
    });
  }
  it("a hostile accent cannot reach the output grammar", () => {
    const look = compileLook(MIST_SOURCE as LookSource, MIST_TOKENS.light, { accent: "#c0392b" });
    expect(look.c["tilea-c"]).toBe("#faefee");
    expect(parseLook(look)).toEqual(look);
  });
});

// A test-local reading of spec 1.6 over compileLook's own strings (the shell's checks do the same in plan H1).
const lum = (hex: string) => {
  const ch = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (ch[0] as number) + 0.7152 * (ch[1] as number) + 0.0722 * (ch[2] as number);
};
const ratio = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (hi + 0.05) / (lo + 0.05); };

describe("contrast over compiled strings (C1, C3)", () => {
  const tk: LookTokens = { ...T, ink: "#111111", ink2: "#333333", muted: "#606060", faint: "#6c6c6c" };
  const fillFor = (fill: string, accent?: string) => compileLook(comp({ tile: { rest: { fill } }, "tile-accent": { rest: { fill } } }), tk, accent ? { accent } : undefined).c;
  const worst = (fill: string) => {
    const lows = ["#000000", "#ffffff"].map((a) => fillFor(fill, a)["tilea-c"] as string);
    return (name: string) => Math.min(...lows.map((f) => ratio(tk[name] as string, f)));
  };
  it("a plain fill needs faint at 4.5", () => {
    const f = fillFor("$x-fill")["tile-c"] as string;
    expect(ratio(tk.faint as string, f)).toBeGreaterThanOrEqual(4.5);
    expect(ratio("#999999", f)).toBeLessThan(4.5);
  });
  it("an accent fill is checked against #000000 and #ffffff, faint at 3 and the rest at 4.5", () => {
    const w = worst("$accent@8");
    for (const n of ["ink", "ink2", "muted"]) expect(w(n), n).toBeGreaterThanOrEqual(4.5);
    expect(w("faint")).toBeGreaterThanOrEqual(3);
    const bare = worst("$accent");
    expect(bare("ink")).toBeLessThan(4.5);
  });
  it("an accent in the ring layer of a field shadow is visible to the check as a non-hex colour in css and moves with the accent in app", () => {
    const sc = { shadows: { ring: [{ spread: 1, color: "$accent" }] } };
    const c = comp({ field: { rest: { elevation: "$ring" } } }, sc);
    expect(compileLook(c, tk, { accent: "#c0392b" }).c["field-sh"]).toBe("0px 0px 0px 1px #c0392b");
    expect(compileLook(c, tk, { target: "css" }).c["field-sh"]).toBe("0px 0px 0px 1px var(--sys-accent)");
  });
});
