// Theme format 2: the popover and dialog slots in the shell (spec 1.4, 1.6 and 2). A popover fill is checked like every plain fill (C1), the
// popover elevation keeps an edge like the field's (C3), and the dialog has a radius only. The file edited is the shipped theme file.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_EDGE_MIN, packLook, parseThemePack } from "./themePack";

type Theme = Record<string, unknown> & { tokens: { light: Record<string, string>; dark: Record<string, string> } };
const SHIPPED = JSON.parse(readFileSync(join(__dirname, "../themes/mist/theme.json"), "utf8")) as { kind: "pack"; theme: Theme };
const file = (edit: (t: Theme) => void = () => undefined): { kind: "pack"; theme: Theme } => {
  const f = JSON.parse(JSON.stringify(SHIPPED)) as { kind: "pack"; theme: Theme };
  edit(f.theme);
  return f;
};
const errors = (raw: unknown): string[] => { const r = parseThemePack(raw); return r.ok ? [] : r.errors; };
type Comps = Record<string, Record<string, Record<string, unknown>>>;
const set = (t: Theme, c: string, k: string, v: unknown) => {
  const comps = t.components as Comps;
  if (!comps[c]) comps[c] = { rest: {} };
  comps[c].rest[k] = v;
};
const shadows = (t: Theme) => t.scales as { shadows: Record<string, unknown>; radii: Record<string, unknown> };

describe("theme format 2: popover and dialog slots", () => {
  it("reads the shipped file with its popover and dialog values in both modes", () => {
    expect(errors(file())).toEqual([]);
    const r = parseThemePack(file());
    if (!r.ok) throw new Error(r.errors.join("; "));
    for (const mode of ["light", "dark"] as const) {
      const c = packLook(r.pack, mode).c;
      expect(c["pop-c"], mode).toBe(r.pack[mode].raised);
      expect(c["pop-r"], mode).toBe("16px");
      expect(c["pop-sh"], mode).toMatch(/^0px 0px 0px 1px #[0-9a-f]{8}, 0px 12px 32px 0px #[0-9a-f]{8}$/);
      expect(c["dlg-r"], mode).toBe("26px");
    }
  });

  it("C1: a popover fill the text cannot read on is refused, with the same message a card's or a seg's gets", () => {
    const bad = errors(file((t) => { set(t, "popover", "fill", "$x-mid"); t.tokens.light["x-mid"] = "#777777"; t.tokens.dark["x-mid"] = "#777777"; }));
    expect(bad.some((e) => /^light: ink #111111 on popover\.rest\.fill #777777 is \d\.\d\d:1, and it needs 4\.5:1$/.test(e))).toBe(true);
  });

  it("C1: muted text on a popover fill needs 4.5 in light and in dark", () => {
    const light = errors(file((t) => { set(t, "popover", "fill", "$x-mid"); t.tokens.light["x-mid"] = "#c8c8c8"; t.tokens.dark["x-mid"] = "#141414"; }));
    expect(light.some((e) => e.startsWith("light: muted #606060 on popover.rest.fill #c8c8c8") && e.endsWith("needs 4.5:1"))).toBe(true);
    const dark = errors(file((t) => { set(t, "popover", "fill", "$x-mid"); t.tokens.dark["x-mid"] = "#555555"; t.tokens.light["x-mid"] = "#ffffff"; }));
    expect(dark.some((e) => e.startsWith("dark: muted #a8a8a8 on popover.rest.fill #555555") && e.endsWith("needs 4.5:1"))).toBe(true);
  });

  it("C1: a plain popover fill needs faint at 4.5; an accent fill is checked on black and white", () => {
    const lowFaint = errors(file((t) => { t.tokens.light.faint = "#8a8a8a"; set(t, "popover", "fill", "$x-mid"); t.tokens.light["x-mid"] = "#d0d0d0"; t.tokens.dark["x-mid"] = "#222222"; }));
    expect(lowFaint.some((e) => e.startsWith("light: faint #8a8a8a on popover.rest.fill") && e.endsWith("needs 4.5:1"))).toBe(true);
    expect(errors(file((t) => set(t, "popover", "fill", "$accent")))).not.toEqual([]);
    expect(errors(file((t) => set(t, "popover", "fill", "$accent@8")))).toEqual([]);
  });

  it("C3: the popover elevation must hold an unblurred ring that stands apart from every surface by a hairline's weight", () => {
    const sh = (t: Theme, layers: unknown[]) => { shadows(t).shadows.pe = layers; set(t, "popover", "elevation", "$pe"); };
    const edgeErrors = (layers: unknown[]) => errors(file((t) => sh(t, layers))).filter((e) => e.includes("the edge of components.popover.rest.elevation"));
    expect(PACK_EDGE_MIN).toBe(1.1);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$hair" }, { y: 12, blur: 32, color: "$x-shade@16" }])))).toEqual([]);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$ink@14" }])))).toEqual([]);
    expect(edgeErrors([{ spread: 1, color: "$x-fill" }]).some((e) => e.includes("and it needs 1.1:1"))).toBe(true);
    expect(edgeErrors([{ spread: 1, color: "$ink@2" }]).length).toBeGreaterThan(0);
    expect(errors(file((t) => sh(t, [{ y: 12, blur: 32, color: "$x-shade@16" }]))).some((e) => e === "components.popover.rest.elevation needs an edge layer: not inset, blur 0, spread 1 or more")).toBe(true);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$muted", inset: true }]))).some((e) => e.includes("needs an edge layer"))).toBe(true);
    expect(errors(file((t) => sh(t, [{ spread: 1, color: "$accent" }])))).toContain("components.popover.rest.elevation the edge layer cannot use $accent or $on-accent");
  });

  it("a popover with a fill and a radius but no elevation asks for no edge, as a card does", () => {
    expect(errors(file((t) => { (t.components as Comps).popover = { rest: { fill: "$raised", radius: "$pop" } }; }))).toEqual([]);
  });

  it("a dialog holds a radius only: a fill, an elevation or a second state is refused", () => {
    expect(errors(file((t) => set(t, "dialog", "radius", "$card")))).toEqual([]);
    expect(errors(file((t) => set(t, "dialog", "fill", "$raised"))).length).toBeGreaterThan(0);
    expect(errors(file((t) => set(t, "dialog", "elevation", "$pop"))).length).toBeGreaterThan(0);
    expect(errors(file((t) => { (t.components as Comps).dialog = { hover: { radius: "$card" } }; })).length).toBeGreaterThan(0);
  });

  it("a popover has no hover state, no ink and no weight", () => {
    for (const [state, slot, v] of [["hover", "fill", "$raised"], ["rest", "ink", "$ink"], ["rest", "weight", 500]] as const) {
      expect(errors(file((t) => { (t.components as Comps).popover = { [state]: { [slot]: v } }; })).length, `${state} ${slot}`).toBeGreaterThan(0);
    }
  });
});
