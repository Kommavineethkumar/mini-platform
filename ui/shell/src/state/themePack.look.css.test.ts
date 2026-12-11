// @vitest-environment happy-dom
// Theme format 2 in the shell's stylesheet (spec 5.3, 5.4): the look's variables per mode, the high-contrast reset, the `data-look`
// mark on the root, and the boot memory that carries it to first paint.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootTable, type PackModule } from "../../bootPacks";
import pearl from "../themes/pearl/theme.json";
import * as themePack from "./themePack";
import { PACK_BOOT_V2_LS, PACK_STYLE_ID, applyThemePack, packLook, paintPack, parseThemePack, themePackCss, type ThemePack } from "./themePack";

type Theme = Record<string, unknown>;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const SCALES = { radii: { field: 34 } };
const fileOf = (id: string, components: unknown, format: 1 | 2 = 2): unknown => {
  const theme: Theme = { ...clone(pearl.theme), id, name: id };
  if (format === 2) { theme.format = 2; theme.scales = clone(SCALES); theme.components = clone(components); }
  return { kind: "pack", theme };
};
const read = (raw: unknown): ThemePack => { const r = parseThemePack(raw); if (!r.ok) throw new Error(r.errors.join("; ")); return r.pack; };

const VARIABLES = { field: { rest: { radius: "$field" } }, "tile-accent": { rest: { fill: "$accent@8" } } };
const WITH_MARK = { ...VARIABLES, check: { rest: { shape: "circle" } } };
const look = read(fileOf("looky", VARIABLES));
const marked = read(fileOf("marky", WITH_MARK));
const plain = read(fileOf("plain", undefined, 1));

/** The rules of a sheet, as written: one per line of `themePackCss`, or a whole `@media` block. */
const ruleOf = (css: string, head: string): string => css.split("\n").find((r) => r.startsWith(head)) ?? "";
const names = (rule: string): string[] => [...rule.matchAll(/--c-[a-z0-9-]+(?=:)/g)].map((m) => m[0]);
const LIGHT = ':root:not(.dark)[data-theme-pack="looky"]{--c-';
const DARK = ':root.dark[data-theme-pack="looky"]{--c-';
const RESET = ':root[data-theme-pack="looky"][data-contrast="more"]{--c-';
const MEDIA = '@media (prefers-contrast: more){:root[data-theme-pack="looky"]:not([data-contrast="more"]){--c-';
/** CSS specificity (a,b,c) of a simple selector made of :root, classes, attributes and :not(). */
function specificity(selector: string): string {
  let b = 0;
  const rest = selector.replace(/:not\(([^)]*)\)/g, "$1");
  b += (rest.match(/:root/g) ?? []).length + (rest.match(/\.[a-z]+/g) ?? []).length + (rest.match(/\[[^\]]+\]/g) ?? []).length;
  return `0,${b},0`;
}

describe("the look's stylesheet (spec 5.3)", () => {
  const css = themePackCss(look);
  it("writes a base rule per mode with no :not, every variable in it", () => {
    const light = ruleOf(css, LIGHT), dark = ruleOf(css, DARK);
    expect(light).not.toBe("");
    expect(dark).not.toBe("");
    expect(light.replace(":not(.dark)", "")).not.toContain(":not");
    expect(dark).not.toContain(":not");
    expect(names(light)).toEqual(Object.keys(packLook(look, "light").c).map((k) => `--c-${k}`));
    expect(names(dark)).toEqual(names(light));
    expect(names(light)).toContain("--c-field-r");
  });
  it("puts the two reset rules after both mode rules, with the same specificity as the base rules", () => {
    const rows = css.split("\n");
    const at = (head: string) => rows.findIndex((r) => r.startsWith(head));
    const [l, d, r, m] = [at(LIGHT), at(DARK), at(RESET), at(MEDIA)];
    expect(Math.min(l, d, r, m)).toBeGreaterThanOrEqual(0);
    expect(r).toBeGreaterThan(Math.max(l, d));
    expect(m).toBeGreaterThan(Math.max(l, d));
    const sel = (rule: string) => rule.slice(rule.indexOf(":root"), rule.indexOf("{", rule.indexOf(":root")));
    expect(specificity(sel(rows[l] ?? ""))).toBe("0,3,0");
    expect(specificity(sel(rows[d] ?? ""))).toBe("0,3,0");
    expect(specificity(sel(rows[r] ?? ""))).toBe("0,3,0");
    expect(specificity(sel(rows[m] ?? ""))).toBe("0,3,0");
  });
  it("resets every emitted variable to initial, in both the chosen and the system high-contrast rule", () => {
    const all = names(ruleOf(css, LIGHT));
    for (const rule of [ruleOf(css, RESET), ruleOf(css, MEDIA)]) {
      expect(names(rule)).toEqual(all);
      expect([...rule.matchAll(/:initial/g)]).toHaveLength(all.length);
    }
  });
  it("reads $accent as the live system accent", () => {
    const light = ruleOf(css, LIGHT);
    expect(light).toMatch(/--c-tilea-c:color-mix\(in srgb, var\(--sys-accent\) 8%, #[0-9a-f]{6}\)/);
    expect(ruleOf(css, DARK)).toMatch(/--c-tilea-c:color-mix\(in srgb, var\(--sys-accent\) 8%, #[0-9a-f]{6}\)/);
  });
  it("leaves a format 1 pack's sheet without a single --c- variable", () => {
    expect(themePackCss(plain)).not.toContain("--c-");
    expect(themePackCss(plain)).not.toContain("initial");
  });
});

describe("data-look (spec 5.3)", () => {
  const rig = () => { const root = document.createElement("html"); const style = document.createElement("style"); return { root, style }; };
  it("is the empty string for a look with variables and no mark", () => {
    const { root, style } = rig();
    paintPack(look, root, style, []);
    expect(root.getAttribute("data-look")).toBe("");
  });
  it("joins the marks with a space", () => {
    const { root, style } = rig();
    paintPack(marked, root, style, []);
    const m = packLook(marked, "light").m;
    expect(m.length).toBeGreaterThan(0);
    expect(root.getAttribute("data-look")).toBe(m.join(" "));
  });
  it("is not written for a format 1 pack, and is removed when the next pack has no look", () => {
    const { root, style } = rig();
    paintPack(plain, root, style, []);
    expect(root.hasAttribute("data-look")).toBe(false);
    paintPack(marked, root, style, []);
    expect(root.hasAttribute("data-look")).toBe(true);
    paintPack(plain, root, style, []);
    expect(root.hasAttribute("data-look")).toBe(false);
  });
  it("is the same in light and dark (marks do not depend on the mode)", () => {
    expect(packLook(marked, "dark").m).toEqual(packLook(marked, "light").m);
  });
});

describe("boot memory (spec 5.4)", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => {
    document.getElementById(PACK_STYLE_ID)?.remove();
    for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
    localStorage.clear();
  });
  const remembered = (): { attrs: Record<string, string>; css: string } => JSON.parse(localStorage.getItem(PACK_BOOT_V2_LS) ?? "{}");

  it("keeps data-look, and the sheet with the look in it", () => {
    applyThemePack(marked);
    expect(remembered().attrs["data-look"]).toBe(packLook(marked, "light").m.join(" "));
    expect(remembered().css).toContain("--c-field-r");
  });
  it("keeps data-look when it is the empty string", () => {
    applyThemePack(look);
    expect(remembered().attrs).toHaveProperty("data-look", "");
  });
  it("takes data-look off the root with the pack", () => {
    applyThemePack(marked);
    expect(document.documentElement.hasAttribute("data-look")).toBe(true);
    applyThemePack(null);
    expect(document.documentElement.hasAttribute("data-look")).toBe(false);
  });
  it("derives data-look into bootPacks' attrs for a format 2 pack, with no edit to bootPacks", () => {
    const table = bootTable({ ...(themePack as unknown as PackModule), BUILTIN_PACKS: [marked, look, plain] });
    expect(table.marky?.attrs["data-look"]).toBe(packLook(marked, "light").m.join(" "));
    expect(table.looky?.attrs).toHaveProperty("data-look", "");
    expect(table.plain?.attrs).not.toHaveProperty("data-look");
    expect(table.marky?.css).toContain("--c-field-r");
  });
});
