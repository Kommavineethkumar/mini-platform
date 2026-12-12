// Theme format 2 in the shell (spec 1 and 5.1): the file is read, checked and kept; every refusal has the text the spec gives.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KIT_WASHES, PACK_EDGE_MIN, addUserPack, extendPack, packFile, packLook, parseThemePack, reloadThemePacksForTests, type ThemePack } from "./themePack";

type Comps = Record<string, Record<string, Record<string, unknown>>>;
const SOURCE = {"scales": {"radii": {"pill": "round", "btn": 12, "tile": 10, "row": 14, "card": 16, "group": 26, "field": 34}, "shadows": {"lift": [{"y": 1, "blur": 3, "color": "$x-shade@12"}], "chip": [{"spread": 1, "color": "$hair"}, {"y": 1, "blur": 2, "color": "$x-shade@8"}], "cardsh": [{"spread": 1, "color": "$hair"}, {"y": 1, "blur": 1, "color": "$x-shade@6"}], "glow": [{"spread": 1, "color": "$faint"}, {"y": 8, "blur": 40, "color": "$accent@16"}], "glow-hov": [{"spread": 1, "color": "$muted"}, {"y": 8, "blur": 40, "color": "$accent@22"}], "foot": [{"y": -2, "inset": true, "color": "$accent@28"}]}}, "components": {"tab": {"rest": {"shape": "pill"}, "selected": {"fill": "$x-pick"}}, "seg": {"rest": {"fill": "$x-fill", "radius": "$pill"}}, "seg-thumb": {"rest": {"fill": "$x-lift", "radius": "$pill", "elevation": "$lift"}}, "row": {"rest": {"radius": "$row"}, "hover": {"fill": "$x-soft"}, "selected": {"fill": "$x-pick", "ink": "$ink", "tile-fill": "$x-lift", "badge-fill": "$x-lift"}}, "tile": {"rest": {"fill": "$x-fill", "radius": "$tile", "elevation": "none"}}, "tile-accent": {"rest": {"fill": "$accent@8", "elevation": "$foot"}}, "badge": {"rest": {"fill": "$x-fill", "radius": "$pill"}}, "chip": {"rest": {"fill": "$x-chip", "radius": "$pill", "elevation": "$chip", "glyph": "$x-glyph"}}, "button": {"rest": {"fill": "$x-fill", "radius": "$btn", "elevation": "none"}, "hover": {"elevation": "$lift"}}, "check": {"rest": {"shape": "circle", "edge": "dashed"}}, "field": {"rest": {"radius": "$field", "elevation": "$glow", "placeholder": "accent"}, "hover": {"elevation": "$glow-hov"}}, "card": {"rest": {"radius": "$card", "elevation": "$cardsh"}}, "group": {"rest": {"fill": "$x-fill", "radius": "$group", "elevation": "none"}}, "label": {"rest": {"weight": 500, "case": "plain"}}}} as { scales: Record<string, Record<string, unknown>>; components: Comps };
const MODES = {
  light: { ground: "#ffffff", raised: "#ffffff", ink: "#111111", muted: "#606060", faint: "#6c6c6c", accent: "#2f6bd0", "on-accent": "#ffffff", desk: "#f4f4f4", side: "#f9f9f9", wash: "#f4f4f4", raised2: "#f4f4f4", field: "#ffffff", hair: "#0000000f", "x-fill": "#f4f4f4", "x-pick": "#eeeeee", "x-soft": "#f2f2f2", "x-lift": "#ffffff", "x-chip": "#ffffff", "x-glyph": "#d6393f", "x-shade": "#111111" },
  dark: { ground: "#141414", raised: "#141414", ink: "#f2f2f2", muted: "#a8a8a8", faint: "#999999", accent: "#7ba5ee", "on-accent": "#0b1220", wash: "#1f1f1f", field: "#141414", hair: "#ffffff1a", "x-fill": "#1f1f1f", "x-pick": "#282828", "x-soft": "#222222", "x-lift": "#2e2e2e", "x-chip": "#1a1a1a", "x-glyph": "#ff7a7f", "x-shade": "#000000" },
};
type Theme = Record<string, unknown> & { tokens: { light: Record<string, string>; dark: Record<string, string> } };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** A format 2 file; `edit` changes it before it is read. */
const file = (edit: (t: Theme) => void = () => undefined): { kind: "pack"; theme: Theme } => {
  const theme = { id: "looky", name: "Looky", format: 2, material: "solid", scales: clone(SOURCE.scales), components: clone(SOURCE.components), tokens: clone(MODES) } as Theme;
  edit(theme);
  return { kind: "pack", theme };
};
const errors = (raw: unknown): string[] => { const r = parseThemePack(raw); return r.ok ? [] : r.errors; };
const pack = (raw: unknown): ThemePack => { const r = parseThemePack(raw); if (!r.ok) throw new Error(r.errors.join("; ")); return r.pack; };
const comps = (t: Theme) => t.components as Comps;
const scales = (t: Theme) => t.scales as Record<string, Record<string, unknown>>;
/** The slots of one state, created if the file has none. */
const slots = (t: Theme, c: string, s: string): Record<string, unknown> => {
  const cs = comps(t);
  cs[c] ??= {};
  const st = cs[c] as Record<string, Record<string, unknown>>;
  st[s] ??= {};
  return st[s] as Record<string, unknown>;
};
const set = (t: Theme, c: string, s: string, k: string, v: unknown) => { slots(t, c, s)[k] = v; };
const put = (o: object, k: string, v: unknown) => { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); };
const deepFreeze = <T,>(v: T): T => { if (v && typeof v === "object") { Object.freeze(v); for (const x of Object.values(v)) deepFreeze(x); } return v; };

describe("theme format 2: keys and formats (spec 1.2)", () => {
  it("reads the Mist-shaped file and keeps its look", () => {
    const p = pack(file());
    expect(p.format).toBe(2);
    expect(p.look?.components).toEqual(SOURCE.components);
    expect(packLook(p, "light").c["seg-r"]).toBe("999px");
    expect(packLook(p, "dark").c["tile-c"]).toBeDefined();
  });
  it("leaves a format 1 pack alone: no look, and its file is the file it was", () => {
    const f = file((t) => { delete t.format; delete t.scales; delete t.components; });
    const p = pack(f);
    expect(p.format).toBe(1);
    expect(p.look).toBeUndefined();
    const out = packFile(p).theme;
    expect(Object.keys(out)).not.toContain("format");
    expect(Object.keys(out)).not.toContain("scales");
    expect(Object.keys(out)).not.toContain("components");
    expect(pack({ kind: "pack", theme: { ...f.theme, format: 1 } }).format).toBe(1);
  });
  it("refuses a format that is not 1 or 2", () => {
    for (const bad of [3, "2", null]) expect(errors(file((t) => { t.format = bad; }))).toContain("theme.format must be 1 or 2");
  });
  it("refuses scales and components without format 2", () => {
    expect(errors(file((t) => { delete t.format; delete t.components; }))).toContain('theme.scales needs "format": 2');
    expect(errors(file((t) => { t.format = 1; delete t.scales; }))).toContain('theme.components needs "format": 2');
  });
  it("needs a solid material", () => {
    expect(errors(file((t) => { t.material = "any"; }))).toContain('theme.material must be "solid" in a format 2 theme');
  });
  it("parses format 2 with neither section, with no look", () => {
    const p = pack(file((t) => { delete t.scales; delete t.components; }));
    expect(p.format).toBe(2);
    expect(p.look).toBeUndefined();
    expect(packLook(p, "light")).toEqual({ c: {}, m: [] });
  });
  it("validates scales when there are no components", () => {
    const ok = pack(file((t) => { delete t.components; }));
    expect(packLook(ok, "dark")).toEqual({ c: {}, m: [] });
    expect(errors(file((t) => { delete t.components; (scales(t).radii as Record<string, unknown>).Bad = 3; }))).toContain("scales.radii.Bad is not a valid name");
  });
});

describe("theme format 2: scales and components errors (spec 1.3, 1.4)", () => {
  const radii = (t: Theme) => scales(t).radii as Record<string, unknown>;
  const layer = (t: Theme) => ((scales(t).shadows as Record<string, Record<string, unknown>[]>).lift as Record<string, unknown>[])[0] as Record<string, unknown>;
  it("refuses what scales may not hold", () => {
    expect(errors(file((t) => { scales(t).borders = {}; }))).toContain("scales.borders is not a scale");
    expect(errors(file((t) => { radii(t).Big = 1; }))).toContain("scales.radii.Big is not a valid name");
    expect(errors(file((t) => { radii(t).a = "40"; }))).toContain('scales.radii.a must be a whole number 0 to 40 or "round"');
    expect(errors(file((t) => { radii(t).a = 41; }))).toContain('scales.radii.a must be a whole number 0 to 40 or "round"');
    expect(errors(file((t) => { for (let i = 0; i < 17; i++) radii(t)[`r${i}`] = 1; }))).toContain("scales.radii has more than 16 entries");
    expect(errors(file((t) => { (scales(t).shadows as Record<string, unknown>).lift = []; }))).toContain("scales.shadows.lift must be 1 to 3 layers");
    expect(errors(file((t) => { layer(t).glow = 1; }))).toContain("scales.shadows.lift[0].glow is not part of a layer");
    expect(errors(file((t) => { layer(t).x = 41; }))).toContain("scales.shadows.lift[0].x must be a whole number -40 to 40");
    expect(errors(file((t) => { layer(t).blur = 81; }))).toContain("scales.shadows.lift[0].blur must be a whole number 0 to 80");
    expect(errors(file((t) => { layer(t).inset = "yes"; }))).toContain("scales.shadows.lift[0].inset must be true or false");
    expect(errors(file((t) => { layer(t).color = "#ffffff"; }))).toContain("scales.shadows.lift[0].color must be $token or $token@N");
  });
  it("refuses unknown components, states and slots", () => {
    expect(errors(file((t) => { comps(t).sofa = {}; }))).toContain("components.sofa is not a component a theme can style");
    expect(errors(file((t) => { (comps(t).tab as Record<string, unknown>).dizzy = {}; }))).toContain("components.tab.dizzy is not a state of tab");
    expect(errors(file((t) => { set(t, "tab", "rest", "glow", "x"); }))).toContain("components.tab.rest.glow is not a slot of tab");
  });
  it("refuses a value of the wrong kind, and a token the theme does not have", () => {
    expect(errors(file((t) => { set(t, "seg", "rest", "radius", "$nope"); })).join("|")).toContain("components.seg.rest.radius");
    expect(errors(file((t) => { set(t, "seg", "rest", "fill", "$x-nope"); }))).toContain("components.seg.rest.fill $x-nope is not a token of this theme");
    expect(errors(file((t) => { set(t, "seg", "rest", "fill", "$hair@8"); }))).toContain("components.seg.rest.fill $hair already carries its own transparency, so @N is not allowed");
    expect(errors(file((t) => { set(t, "row", "selected", "ink", "$ink@8"); }))).toContain("components.row.selected.ink an ink takes no @N");
  });
  it("refuses $accent without accent and on-accent, and an accent in an ink", () => {
    expect(errors(file((t) => { delete t.tokens.light.accent; delete t.tokens.light["on-accent"]; }))).toContain("scales.shadows.glow[1].color uses $accent, so tokens.light must give accent and on-accent");
    expect(errors(file((t) => { delete t.scales; t.components = { "tile-accent": { rest: { fill: "$accent@8" } } }; delete t.tokens.dark.accent; delete t.tokens.dark["on-accent"]; })).some((e) => e.endsWith("uses $accent, so tokens.dark must give accent and on-accent"))).toBe(true);
    expect(errors(file((t) => { set(t, "row", "selected", "ink", "$accent"); }))).toContain("components.row.selected.ink an ink cannot use $accent or $on-accent");
  });
  it("never reads a name from Object.prototype", () => {
    expect(errors(file((t) => { set(t, "seg", "rest", "radius", "$constructor"); })).join("|")).toContain("components.seg.rest.radius");
    expect(errors(file((t) => { put(radii(t), "toString", 3); }))).toContain("scales.radii.toString is not a valid name");
    expect(errors(file((t) => { put(radii(t), "hasOwnProperty", 3); }))).toContain("scales.radii.hasOwnProperty is not a valid name");
    expect(errors(file((t) => { set(t, "tab", "rest", "constructor", "x"); }))).toContain("components.tab.rest.constructor is not a slot of tab");
    expect(errors(file((t) => { put(comps(t), "constructor", {}); }))).toContain("components.constructor is not a component a theme can style");
    const own = pack(file((t) => { put(radii(t), "constructor", 7); set(t, "seg", "rest", "radius", "$constructor"); }));
    expect(packLook(own, "light").c["seg-r"]).toBe("7px");
  });
  it("refuses an own token over the cap or not named x-", () => {
    expect(errors(file((t) => { for (let i = 0; i < 25; i++) t.tokens.light[`x-t${i}`] = "#101010"; }))).toContain("tokens.light has more than 24 tokens of its own");
    expect(errors(file((t) => { t.tokens.light["X-up"] = "#101010"; }))).toContain("tokens.light.X-up is not a token a pack can set");
  });
  it("expands a three-digit token and accent before compiling", () => {
    const p = pack(file((t) => { t.tokens.light["x-fill"] = "#fff"; t.tokens.light.accent = "#26d"; t.tokens.light["on-accent"] = "#fff"; }));
    expect(packLook(p, "light").c["seg-c"]).toBe("#ffffff");
    expect(packLook(p, "light", "#abc").c["tilea-c"]).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("theme format 2: contrast rules (spec 1.6)", () => {
  it("refuses a fill the text cannot read on (A1), with the exact message", () => {
    const r = errors(file((t) => { set(t, "seg", "rest", "fill", "$x-mid"); t.tokens.light["x-mid"] = "#777777"; t.tokens.dark["x-mid"] = "#777777"; }));
    expect(r.some((e) => /^light: ink #111111 on seg\.rest\.fill #777777 is \d\.\d\d:1, and it needs 4\.5:1$/.test(e))).toBe(true);
  });
  it("C1: a plain fill needs faint at 4.5; an accent fill is checked on black and white with faint at 3", () => {
    const lowFaint = errors(file((t) => { t.tokens.light.faint = "#8a8a8a"; set(t, "seg", "rest", "fill", "$x-mid"); t.tokens.light["x-mid"] = "#d0d0d0"; t.tokens.dark["x-mid"] = "#222222"; }));
    expect(lowFaint.some((e) => e.startsWith("light: faint #8a8a8a on seg.rest.fill") && e.endsWith("needs 4.5:1"))).toBe(true);
    expect(errors(file((t) => { set(t, "seg", "rest", "fill", "$accent"); }))).not.toEqual([]);
    expect(errors(file((t) => { set(t, "seg", "rest", "fill", "$accent@8"); }))).toEqual([]);
  });
  it("C4: an accent fill at 16 percent fails, at 8 percent passes", () => {
    expect(errors(file((t) => { set(t, "tile-accent", "rest", "fill", "$accent@16"); })).some((e) => e.includes("muted") && e.includes("tile-accent.rest.fill"))).toBe(true);
    expect(errors(file((t) => { set(t, "tile-accent", "rest", "fill", "$accent@8"); }))).toEqual([]);
  });
  it("C2: the selected ink against its fill, the chip glyph against the chip", () => {
    expect(errors(file((t) => { set(t, "row", "selected", "ink", "$x-lift"); t.tokens.light["x-lift"] = "#f0f0f0"; }))).not.toEqual([]);
    expect(errors(file((t) => { set(t, "chip", "rest", "glyph", "$x-lift"); }))).not.toEqual([]);
    expect(errors(file((t) => { set(t, "chip", "rest", "glyph", "$ink"); }))).toEqual([]);
  });
  it("C2 on the kit's washes: a chip fill that passes at rest is refused when its hovered or pressed fill fails, naming slot, state and ratio", () => {
    // dark: x-lift #2e2e2e, with the kit's --sel (white .085) and --press (white .075) over it: #404040 and #4e4e4e.
    const old = errors(file((t) => { set(t, "chip", "rest", "fill", "$x-lift"); }));
    expect(old).toContain("dark: muted #a8a8a8 on chip.rest.fill while hovered #404040 is 4.36:1, and it needs 4.5:1");
    expect(old).toContain("dark: muted #a8a8a8 on chip.rest.fill while pressed #4e4e4e is 3.50:1, and it needs 4.5:1");
    expect(old.filter((e) => e.includes("chip.rest.fill ") && !e.includes("while"))).toEqual([]);
    expect(errors(file())).toEqual([]);
  });
  it("C2 on the kit's washes: a glyph that holds at rest is refused when it fails on the hovered chip", () => {
    const bad = errors(file((t) => { set(t, "chip", "rest", "glyph", "$x-fill"); t.tokens.dark["x-fill"] = "#303030"; }));
    expect(bad.some((e) => e.startsWith("dark: chip.rest.glyph") && e.includes("on chip.rest.fill while pressed") && e.includes("needs 3:1"))).toBe(true);
  });
  it("C2 on the kit's washes: the selected tab fill is checked under its hover wash, in light as well", () => {
    // light: x-pick #eeeeee under black .035 is #e6e6e6; muted #606060 holds 4.5 there, so a darker pick fails on hover only.
    expect(errors(file((t) => { t.tokens.light["x-pick"] = "#dcdcdc"; })).some((e) => e.startsWith("light: muted #606060 on tab.selected.fill while hovered"))).toBe(true);
    expect(errors(file((t) => { t.tokens.light["x-pick"] = "#eeeeee"; }))).toEqual([]);
  });
  it("C3: the field edge must exist, be unblurred and stand apart from every surface by a hairline's weight", () => {
    const sh = (t: Theme, layers: unknown[]) => { (scales(t).shadows as Record<string, unknown>).edge = layers; set(t, "field", "rest", "elevation", "$edge"); };
    const edgeErrors = (layers: unknown[]) => errors(file((t) => sh(t, layers))).filter((e) => e.includes("the edge of components.field.rest.elevation"));
    expect(PACK_EDGE_MIN).toBe(1.1);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$muted" }])))).toEqual([]);
    // A see-through hairline is an edge: the theme's own `hair`, and a token made see-through on the layer.
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$hair" }])))).toEqual([]);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$ink@14" }])))).toEqual([]);
    // One that cannot be told from the surface it sits on is not: the same colour, or too faint a wash of ink.
    expect(edgeErrors([{ spread: 1, color: "$x-fill" }]).some((e) => e.includes("and it needs 1.1:1"))).toBe(true);
    expect(edgeErrors([{ spread: 1, color: "$ink@2" }]).length).toBeGreaterThan(0);
    expect(errors(file((t) => sh(t, [{ y: 1, blur: 3, color: "$muted" }]))).some((e) => e.includes("needs an edge layer"))).toBe(true);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$muted", inset: true }]))).some((e) => e.includes("needs an edge layer"))).toBe(true);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$accent" }])))).toContain("components.field.rest.elevation the edge layer cannot use $accent or $on-accent");
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$accent@40" }])))).toContain("components.field.rest.elevation the edge layer cannot use $accent or $on-accent");
    expect(errors(file((t) => { sh(t, [{ spread: 1, color: "$muted" }]); set(t, "field", "hover", "elevation", "$lift"); }))).not.toEqual([]);
  });
});

describe("theme format 2: persistence (spec 5.1)", () => {
  it("round-trips through packFile and parseThemePack", () => {
    const p = pack(file());
    const again = pack(packFile(p));
    expect(again).toEqual(p);
    expect(packFile(again)).toEqual(packFile(p));
  });
  it("keeps a format 2 pack with neither section as format 2", () => {
    const p = pack(file((t) => { delete t.scales; delete t.components; }));
    expect(pack(packFile(p)).format).toBe(2);
  });
  it("is accepted as a person's own pack", () => {
    reloadThemePacksForTests();
    expect(addUserPack(file()).ok).toBe(true);
  });
});

describe("theme format 2: extendPack", () => {
  const withParent = (child: Record<string, unknown>) => {
    reloadThemePacksForTests();
    const added = addUserPack(file());
    if (!added.ok) throw new Error(added.errors.join("; "));
    return extendPack({ kind: "pack", theme: { extends: "looky", id: "child", name: "Child", ...child } });
  };
  type Out = { ok: true; file: { theme: { scales: Record<string, Record<string, unknown>>; components: Comps } } };
  it("merges scales by name and components by state and slot, the child winning", () => {
    const r = withParent({
      scales: { radii: { pill: 5, extra: 9 }, shadows: { lift: [{ y: 2, blur: 4, color: "$x-shade@12" }] } },
      components: { seg: { rest: { radius: "$extra" } }, tab: { selected: { fill: "$x-soft" } } },
    });
    expect(r.ok).toBe(true);
    const t = (r as Out).file.theme;
    expect(t.scales.radii).toMatchObject({ pill: 5, extra: 9, btn: 12 });
    expect(t.scales.shadows).toHaveProperty("glow");
    expect(t.scales.shadows?.lift).toEqual([{ y: 2, blur: 4, color: "$x-shade@12" }]);
    expect(t.components.seg?.rest).toEqual({ fill: "$x-fill", radius: "$extra" });
    expect(t.components.tab).toEqual({ rest: { shape: "pill" }, selected: { fill: "$x-soft" } });
    expect(t.components.row).toBeDefined();
  });
  it("does not change the parent it reads", () => {
    reloadThemePacksForTests();
    const frozen = deepFreeze(clone(packFile(pack(file()))));
    const before = JSON.stringify(frozen);
    expect(addUserPack(frozen).ok).toBe(true);
    const r = extendPack({ kind: "pack", theme: { extends: "looky", id: "child2", name: "Child", scales: { radii: { pill: 5 } }, components: { seg: { rest: { radius: "$pill" } } } } });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(frozen)).toBe(before);
  });
  it("cannot reach Object.prototype through a key in the child", () => {
    withParent({});
    const child: unknown = JSON.parse('{"kind":"pack","theme":{"extends":"looky","id":"child3","name":"C","scales":{"radii":{"__proto__":{"polluted":1}}},"components":{"__proto__":{"rest":{"x":1}}}}}');
    extendPack(child);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).rest).toBeUndefined();
  });
});

describe("the kit's washes the parser checks a fill under (C5)", () => {
  // The parser holds the washes as constants; this reads them from the kit's tokens so an edit to --sel, --hover or --press there fails here.
  const css = readFileSync(join(__dirname, "../../../kit/src/tokens.css"), "utf8");
  const block = (opener: string): string => {
    const at = css.indexOf(opener);
    expect(at, `${opener} in tokens.css`).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf("\n}", at));
  };
  const wash = (b: string, name: string): { rgb: number[]; a: number } => {
    const m = new RegExp(`--${name}:rgba\\((\\d+),(\\d+),(\\d+),([\\d.]+)\\)`).exec(b);
    expect(m, `--${name} in tokens.css`).not.toBeNull();
    return { rgb: [Number(m?.[1]) / 255, Number(m?.[2]) / 255, Number(m?.[3]) / 255], a: Number(m?.[4]) };
  };
  for (const [mode, opener] of [["light", ":root, .mini {"], ["dark", ".dark, .mini.dark {"]] as const) {
    it(`${mode}: --sel, --hover and --press are the washes KIT_WASHES holds`, () => {
      const b = block(opener);
      for (const name of ["sel", "hover", "press"] as const) {
        const w = wash(b, name);
        expect(w.a, `${mode} --${name} alpha`).toBe(KIT_WASHES[mode][name]);
        expect(w.rgb, `${mode} --${name} colour`).toEqual(KIT_WASHES[mode].rgb);
      }
    });
  }
});
