// Theme packs, tier 1 (state/themePack.ts): Night's file is read as written and matches the mock's colours, the derived
// surfaces follow the rule in ui/mock/TOKEN-MAP.md, a pack that is hard to read or carries anything but hex colours is
// refused with the reason, and the stylesheet leaves the accent, Increase contrast and Liquid Glass to the person.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blendOver, contrastRatio, parseColor } from "@mini/kit";
import { BUILTIN_PACKS, PACK_LS, PACK_RADIUS_MAX, PACK_STYLE_ID, addUserPack, allPacks, applyThemePack, dropUserPack, installedPacks, isUserPack, packById, readInstalledPacks, reloadThemePacksForTests, setInstalledPacks, packFile, parseThemePack, setThemePack, packFrame, themePackCss, packContrastMore, packTokens, KIT_CONTRAST_MORE, themePackPref, userPacks, USER_PACKS_LS, type ThemePack } from "./themePack";
import { FRAME_OPTIONS } from "./frameOptions";
import { must } from "../testSupport";

const here = dirname(fileURLToPath(import.meta.url));
const nightFile = (): { kind: string; theme: Record<string, unknown> & { tokens: Record<"light" | "dark", Record<string, string>> & Record<string, Record<string, string>> } } =>
  JSON.parse(readFileSync(join(here, "../themes/night/theme.json"), "utf8"));
const pack = (raw: unknown): ThemePack => { const r = parseThemePack(raw); if (!r.ok) throw new Error(r.errors.join("; ")); return r.pack; };
const errors = (raw: unknown): string[] => { const r = parseThemePack(raw); return r.ok ? [] : r.errors; };
/** Night's file with one change made to it. */
const alphaOf = (ink: string, a: number): string => `${ink}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
const changed = (edit: (f: ReturnType<typeof nightFile>) => void) => { const f = nightFile(); edit(f); return f; };
/** Night's file drawn in Mini's own (classic) frame with the given layout; only classic reads the layout marks. */
const classicWith = (layout: Record<string, unknown>) => changed((f) => { delete f.theme.frame; delete f.theme.frameOptions; f.theme.layout = layout; });
/** One mode's token record in Night's file; throws if the file has none. */
const tokensOf = (f: ReturnType<typeof nightFile>, mode: "light" | "dark") => { const t = f.theme.tokens[mode]; if (!t) throw new Error(`night has no ${mode} tokens`); return t; };

describe("reading Night", () => {
  it("is a built-in, with the mock's colours", () => {
    const n = pack(nightFile());
    expect(BUILTIN_PACKS.map((p) => p.id)).toEqual(["night", "shapes", "spine", "pearl", "dial", "pencil", "poster", "matte", "tint", "mist"]);
    expect(packById("night")).toEqual(n);
    expect(n).toMatchObject({ id: "night", name: "Night", material: "solid", radius: 1 });
    expect(n.dark).toMatchObject({ ground: "#07080c", raised: "#0e1017", ink: "#e1e5ee", muted: "#a7aebf", faint: "#838b9e", accent: "#7cc8ff", onAccent: "#04101a" });
    expect(n.light).toMatchObject({ ground: "#eaeff5", raised: "#f6f9fc", ink: "#212b3d", accent: "#1d4ed8", onAccent: "#ffffff" });
    expect(n.dark.x).toEqual({ "x-dim": "#7a8399", "x-lamp": "#7cc8ff", "x-lamp-hot": "#e0f4ff", "x-glow": "#7cc8ff" });
    // Dawn's halo colour is transparent, so the lamp frame draws no glow in the light theme.
    expect(n.light.x["x-glow"]).toBe("#1d4ed800");
  });

  it("derives the surfaces a pack leaves out, and keeps the ones it gives", () => {
    const n = pack(changed((f) => { delete tokensOf(f, "dark").field; delete tokensOf(f, "dark").wash; }));
    expect(n.dark.field).toBe(n.dark.raised);
    expect(n.dark.side).toBe(n.dark.wash);
    expect(pack(nightFile()).dark).toMatchObject({ field: "#12141b", wash: "#12141b" });
    // Each derived surface sits between the ground and the ink, the desk further along than the side.
    const step = (c: string) => contrastRatio(c, n.dark.ground);
    expect(step(n.dark.side)).toBeGreaterThan(1);
    expect(step(n.dark.desk)).toBeGreaterThan(step(n.dark.side));
    expect(contrastRatio(n.dark.raised2, n.dark.raised)).toBeGreaterThan(1);
    expect(pack(changed((f) => { f.theme.tokens.dark.side = "#101218"; })).dark.side).toBe("#101218");
  });

  it("reads every pair a person has to read", () => {
    const n = pack(nightFile());
    for (const p of [n.light, n.dark]) {
      for (const bg of [p.ground, p.raised, p.raised2, p.desk, p.side, p.wash, p.field]) {
        expect(contrastRatio(p.ink, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.muted, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.faint, bg)).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio(p.onAccent ?? "", p.accent ?? "")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("defaults the material to solid and the radius to 1", () => {
    const n = pack(changed((f) => { delete f.theme.material; delete f.theme.radius; }));
    expect([n.material, n.radius]).toEqual(["solid", 1]);
  });
});

describe("refusing a pack", () => {
  it("names the pair that is hard to read", () => {
    const e = errors(changed((f) => { f.theme.tokens.dark.muted = "#30333c"; }));
    expect(e.some((m) => /^dark: muted #30333c on ground #07080c is \d\.\d\d:1, and it needs 4\.5:1$/.test(m))).toBe(true);
  });

  it("wants a dark ground in dark and a light one in light", () => {
    const e = errors(changed((f) => { const t = f.theme.tokens; [t.dark, t.light] = [t.light, t.dark]; }));
    expect(e).toContain("dark: the ground must be darker than the ink");
    expect(e).toContain("light: the ground must be lighter than the ink");
  });

  it("takes hex colours only, so nothing else reaches the stylesheet", () => {
    for (const bad of ["red", "rgb(0,0,0)", "var(--ink)", "url(x)", "#07080c80", "#07080c;} body{display:none", 7, null]) {
      expect(errors(changed((f) => { (f.theme.tokens.dark as Record<string, unknown>).ground = bad; })).join(" ")).toContain("tokens.dark.ground must be a hex colour");
    }
    // A pack's own token may be translucent, and nothing else.
    expect(pack(changed((f) => { f.theme.tokens.dark["x-glow"] = "#7cc8ff40"; })).dark.x["x-glow"]).toBe("#7cc8ff40");
    expect(errors(changed((f) => { f.theme.tokens.dark["x-glow"] = "url(//x)"; }))).toHaveLength(1);
  });

  it("refuses names it does not know rather than ignoring them", () => {
    expect(errors(changed((f) => { f.theme.tokens.dark.glow = "#222222"; }))).toEqual(["tokens.dark.glow is not a token a pack can set"]);
    expect(errors(changed((f) => { f.theme.tokens.dark["x-Lamp"] = "#222222"; }))).toHaveLength(1);
    expect(errors(changed((f) => { f.theme.script = "night.js"; }))).toEqual(["theme.script is not part of a theme file"]);
    expect(errors(changed((f) => { f.theme.tokens.sepia = {}; }))).toEqual(["tokens.sepia is not a mode; give light and dark"]);
  });

  it("checks the id, the name, the material, the radius and the shape", () => {
    expect(errors(changed((f) => { f.theme.id = 'night"]{}'; }))).toHaveLength(1);
    expect(errors(changed((f) => { f.theme.name = " "; }))).toHaveLength(1);
    expect(errors(changed((f) => { f.theme.material = "glass"; }))).toHaveLength(1);
    for (const r of [-0.1, PACK_RADIUS_MAX + 0.1, NaN, "1"]) expect(errors(changed((f) => { f.theme.radius = r; }))).toHaveLength(1);
    expect(errors(changed((f) => { Reflect.deleteProperty(f.theme.tokens, "light"); }))).toEqual(["tokens.light is missing"]);
    expect(errors(changed((f) => { delete f.theme.tokens.dark.ink; }))).toEqual(["tokens.dark.ink is missing"]);
    expect(errors(changed((f) => { delete f.theme.tokens.dark["on-accent"]; }))).toEqual(["tokens.dark must give accent and on-accent together"]);
    for (const bad of [null, [], "night", { kind: "look", theme: {} }, { kind: "pack" }]) expect(errors(bad)).toHaveLength(1);
  });
});

describe("reading Spine", () => {
  const spineFile = (): unknown => JSON.parse(readFileSync(join(here, "../themes/spine/theme.json"), "utf8"));

  it("is a built-in in the ruler frame, with no errors", () => {
    expect(errors(spineFile())).toEqual([]);
    const s = pack(spineFile());
    expect(packById("spine")).toEqual(s);
    expect(s).toMatchObject({ id: "spine", name: "Spine", frame: "ruler" });
  });

  it("writes the mock's field, wash, hair and find into both modes", () => {
    const css = themePackCss(pack(spineFile()));
    const rules = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector}{`)).join("\n");
    const light = rules(':root:not(.dark)[data-theme-pack="spine"]');
    const dark = rules(':root.dark[data-theme-pack="spine"]');
    for (const want of ["--field:#f3f3f5", "--wash:#f3f3f5", "--hair:#e4e4e8", "--find:#ffe24d"]) expect(light).toContain(want);
    for (const want of ["--field:#18181b", "--wash:#18181b", "--hair:#26262b", "--find:#ffe24d"]) expect(dark).toContain(want);
  });
});

describe("reading Pencil", () => {
  const pencilFile = (): unknown => JSON.parse(readFileSync(join(here, "../themes/pencil/theme.json"), "utf8"));

  it("is a built-in in the leaf frame, with no errors", () => {
    expect(errors(pencilFile())).toEqual([]);
    const p = pack(pencilFile());
    expect(packById("pencil")).toEqual(p);
    expect(p).toMatchObject({ id: "pencil", name: "Pencil", frame: "leaf" });
  });

  it("writes the mock's field, wash, hair, find and rule into both modes", () => {
    const css = themePackCss(pack(pencilFile()));
    const rules = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector}{`)).join("\n");
    const light = rules(':root:not(.dark)[data-theme-pack="pencil"]');
    const dark = rules(':root.dark[data-theme-pack="pencil"]');
    for (const want of ["--field:#eee6d4", "--wash:#eee6d4", "--hair:#3c2d1429", "--find:#f2d46a", "--x-rule:#1b19168c"]) expect(light).toContain(want);
    for (const want of ["--field:#303230", "--wash:#303230", "--hair:#efebe02b", "--find:#e6c75a", "--x-rule:#efebe080"]) expect(dark).toContain(want);
  });
});

describe("reading Poster", () => {
  const posterFile = (): unknown => JSON.parse(readFileSync(join(here, "../themes/poster/theme.json"), "utf8"));

  it("is a built-in in the poster frame, with no errors", () => {
    expect(errors(posterFile())).toEqual([]);
    const p = pack(posterFile());
    expect(packById("poster")).toEqual(p);
    expect(p).toMatchObject({ id: "poster", name: "Poster", frame: "poster" });
  });

  it("writes the six colour pairs and the mock's dark popover into both modes", () => {
    const css = themePackCss(pack(posterFile()));
    const rules = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector}{`)).join("\n");
    const light = rules(':root:not(.dark)[data-theme-pack="poster"]');
    const dark = rules(':root.dark[data-theme-pack="poster"]');
    const lightPairs = ["#1f3dff", "#ffffff", "#ff4a2b", "#0a0a0a", "#ffd60a", "#0a0a0a", "#12c46f", "#0a0a0a", "#7b2dff", "#ffffff", "#ff6bb8", "#0a0a0a"];
    const darkPairs = ["#1a2fb8", "#ffffff", "#b8230c", "#ffffff", "#7a6200", "#ffffff", "#00753f", "#ffffff", "#5a1fc4", "#ffffff", "#a8236c", "#ffffff"];
    for (const [i, hex] of lightPairs.entries()) expect(light).toContain(`--x-${i % 2 ? "k" : "c"}${Math.floor(i / 2) + 1}:${hex}`);
    for (const [i, hex] of darkPairs.entries()) expect(dark).toContain(`--x-${i % 2 ? "k" : "c"}${Math.floor(i / 2) + 1}:${hex}`);
    expect(dark).toContain("--raised:#0a0a0a");
    expect(light).toContain("--raised:#ffffff");
  });
});

describe("reading Dial", () => {
  const dialFile = (): unknown => JSON.parse(readFileSync(join(here, "../themes/dial/theme.json"), "utf8"));

  it("is a built-in in the dial frame, with no errors, and leaves the switcher and lists to its frame", () => {
    expect(errors(dialFile())).toEqual([]);
    const p = pack(dialFile());
    expect(packById("dial")).toEqual(p);
    expect(p).toMatchObject({ id: "dial", name: "Dial", frame: "dial", radius: 0.85 });
    expect(p.layout).toEqual({ sidebar: "rail" });
  });

  it("writes the mock's fill and line colours and its pop shadow's two layers into both modes", () => {
    const css = themePackCss(pack(dialFile()));
    const rules = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector}{`)).join("\n");
    const light = rules(':root:not(.dark)[data-theme-pack="dial"]');
    const dark = rules(':root.dark[data-theme-pack="dial"]');
    for (const t of ["--field:#e9e9e6", "--hair:#14141821", "--x-pop-ring:#1414181a", "--x-pop-drop:#14141829"]) expect(light).toContain(t);
    for (const t of ["--field:#212123", "--hair:#ffffff24", "--x-pop-ring:#ffffff1a", "--x-pop-drop:#0000008c"]) expect(dark).toContain(t);
  });
});

describe("reading Pearl", () => {
  const pearlFile = (): unknown => JSON.parse(readFileSync(join(here, "../themes/pearl/theme.json"), "utf8"));

  it("is a built-in in the island frame, with no errors, and leaves the switcher, field and lists to its frame", () => {
    expect(errors(pearlFile())).toEqual([]);
    const p = pack(pearlFile());
    expect(packById("pearl")).toEqual(p);
    expect(p).toMatchObject({ id: "pearl", name: "Pearl", frame: "island" });
    expect(p.layout).toEqual({ sidebar: "rail" });
  });

  it("writes the mock's fill, line and find colours, and the pearl's, orb's, bead's and page's colours, into both modes", () => {
    const css = themePackCss(pack(pearlFile()));
    const rules = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector}{`)).join("\n");
    const light = rules(':root:not(.dark)[data-theme-pack="pearl"]');
    const dark = rules(':root.dark[data-theme-pack="pearl"]');
    for (const t of ["--field:#dfe1e5", "--hair:#16171a1c", "--find:#ffe24d", "--x-p1:#7cc4ff", "--x-orb3:#9a9fab", "--x-back2:#e4e6eb", "--x-glass:#ffffff"]) expect(light).toContain(t);
    for (const t of ["--field:#1f1f21", "--hair:#ffffff1f", "--find:#ffe24d", "--x-p5:#9dcfd6", "--x-bead1:#4a4d57", "--x-back1:#22242a", "--x-glass:#222328"]) expect(dark).toContain(t);
  });
});

describe("reading Tint", () => {
  const tintFile = (): unknown => JSON.parse(readFileSync(join(here, "../themes/tint/theme.json"), "utf8"));

  it("is a built-in in the tint frame, with no errors, a 14px pane radius and a full sidebar", () => {
    expect(errors(tintFile())).toEqual([]);
    const p = pack(tintFile());
    expect(packById("tint")).toEqual(p);
    expect(p).toMatchObject({ id: "tint", name: "Tint", frame: "tint", radius: 1, material: "solid" });
    expect(p.layout).toEqual({ sidebar: "full" });
    // --pane-r is the kit's 2xl radius (14px) scaled by the pack's radius: 14 * 1 = 14.
    expect(themePackCss(p)).toContain("--r-2xl:14px");
  });

  it("writes the mock's ink surfaces and agent colour into both modes", () => {
    const css = themePackCss(pack(tintFile()));
    const rules = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector}{`)).join("\n");
    const light = rules(':root:not(.dark)[data-theme-pack="tint"]');
    const dark = rules(':root.dark[data-theme-pack="tint"]');
    for (const t of ["--x-ink-bg:#17161d", "--x-ink-fg:#f3f2f7", "--x-ink-faint:#f3f2f785", "--x-agent:#a94817"]) expect(light).toContain(t);
    for (const t of ["--x-ink-bg:#2b2a34", "--x-agent:#f0894e"]) expect(dark).toContain(t);
    // The greys sit in their own rule (they are left out under Increase contrast), the accent in another.
    for (const t of ["--muted:#5d5c6a;--faint:#5e5b6b", "--sys-accent:#5b4bdb", "--muted:#aeadb9;--faint:#aeadb7", "--sys-accent:#a99dff"]) expect(css).toContain(t);
  });

  it("keeps every pair readable: it is accepted by the contrast check in both modes", () => {
    const f = tintFile() as { theme: { tokens: Record<string, Record<string, string>> } };
    f.theme.tokens.light.faint = "#a09eac"; // the mock's own faint grey, 2.06:1 on the tint
    expect(errors(f).join(" ")).toMatch(/faint/);
    f.theme.tokens.light.faint = "#5e5b6b";
    f.theme.tokens.dark.faint = "#6c6a79"; // 2.53:1 on the dark mint tint
    expect(errors(f).join(" ")).toMatch(/faint/);
  });
});

describe("the stylesheet", () => {
  const css = themePackCss(pack(nightFile()));
  const rule = (selector: string) => css.split("\n").find((l) => l.startsWith(`${selector}{`)) ?? "";

  it("does nothing until the pack is on, and splits light from dark", () => {
    for (const line of css.split("\n")) expect(line).toContain('[data-theme-pack="night"]');
    expect(rule(':root.dark[data-theme-pack="night"]')).toContain("--ground:#07080c");
    expect(rule(':root:not(.dark)[data-theme-pack="night"]')).toContain("--ground:#eaeff5");
    expect(css).toContain(':root.dark[data-theme-pack="night"]{--ink:#e1e5ee;'); // a second rule on the same selector: the surfaces have their own
    expect(css).toContain("--x-lamp-hot:#e0f4ff");
  });

  it("gives the accent only while the person's accent is on System", () => {
    const r = rule(':root.dark[data-theme-pack="night"]:not([data-accent])');
    expect(r).toContain("--sys-accent:#7cc8ff");
    expect(r).toContain("--on-accent:#04101a");
    expect(css.match(/--sys-accent/g)).toHaveLength(2);
    expect(themePackCss(pack(changed((f) => { for (const m of ["light", "dark"] as const) { delete f.theme.tokens[m].accent; delete f.theme.tokens[m]["on-accent"]; } })))).not.toContain("--sys-accent");
  });

  it("draws selection, hover, press, fills and the focus line in the pack's own ink", () => {
    const inkRule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel}{--ink:`)) ?? "";
    const light = inkRule(':root:not(.dark)[data-theme-pack="night"]'), dark = inkRule(':root.dark[data-theme-pack="night"]');
    // Night's light ink is #212b3d and its dark ink is #e1e5ee; the alphas are the kit's.
    for (const want of ["--sel:#212b3d0f", "--hover:#212b3d09", "--press:#212b3d11", "--focus-line:#212b3d24"]) expect(light).toContain(want);
    for (const want of ["--sel:#e1e5ee16", "--hover:#e1e5ee0b", "--press:#e1e5ee13", "--focus-line:#e1e5ee33"]) expect(dark).toContain(want);
  });

  it("sits the popover, pill and sheet on the pack's raised surface instead of the kit's fixed white and grey", () => {
    const light = rule(':root:not(.dark)[data-theme-pack="night"]'), dark = rule(':root.dark[data-theme-pack="night"]');
    const p = pack(changed(() => {}));
    expect(light).toContain(`--pop:${p.light.raised};--pill:${p.light.raised};--sheet:${p.light.raised}`);
    expect(dark).toContain(`--pop:${p.dark.raised2};--pill:${p.dark.raised2};--sheet:${p.dark.raised}`);
    // A liquid-glass app frame keeps the kit's own surfaces, as it does for the rest of them.
    const glass = pack(changed((f) => { f.theme.material = "any"; }));
    expect(packTokens(glass, "dark", { liquid: true, contrastMore: false })).not.toHaveProperty("sheet");
    expect(packTokens(p, "dark", { liquid: false, contrastMore: false })).toMatchObject({ sheet: p.dark.raised, hover: alphaOf(p.dark.ink, 0.045) });
  });

  it("tints the translucent materials from the pack's popover surface by setting one token, never the tints themselves", () => {
    const light = rule(':root:not(.dark)[data-theme-pack="night"]'), dark = rule(':root.dark[data-theme-pack="night"]');
    const p = pack(changed(() => {}));
    const channels = (hex: string) => parseColor(hex)?.rgb.map((n) => Math.round(n * 255)).join(" ");
    expect(light).toContain(`--mat-rgb:${channels(p.light.raised)}`);
    expect(dark).toContain(`--mat-rgb:${channels(p.dark.raised2)}`);
    // A rule on the tints would out-rank the kit's reduced-transparency and Increase-contrast fallbacks (written as
    // attributes, media queries and @supports blocks), so no rule of any pack may set them.
    expect(css).not.toMatch(/--mat-(thin|regular|chrome)\s*:/);
    expect(packTokens(p, "dark", { liquid: false, contrastMore: false })).toMatchObject({ "mat-rgb": channels(p.dark.raised2) });
    const glass = pack(changed((f) => { f.theme.material = "any"; }));
    expect(packTokens(glass, "dark", { liquid: true, contrastMore: false })).not.toHaveProperty("mat-rgb");
  });

  it("keeps ink readable on every shipped pack's material tint, with no blur, over a black or a white page", () => {
    const fails: string[] = [];
    for (const p of BUILTIN_PACKS) for (const mode of ["light", "dark"] as const) {
      const base = packTokens(p, mode, { liquid: false, contrastMore: false });
      const rgb = must(base["mat-rgb"]).split(" ").map((n) => Number(n) / 255) as [number, number, number];
      const ink = must(parseColor(p[mode].ink)).rgb;
      for (const alpha of [0.94, 0.96, 0.97]) for (const page of [[0, 0, 0], [1, 1, 1]] as const) {
        const r = contrastRatio(ink, blendOver(rgb, alpha, page));
        if (r < 4.5) fails.push(`${p.id} ${mode} at ${alpha} over ${page[0]}: ${r.toFixed(2)}:1`);
      }
    }
    expect(fails).toEqual([]);
  });

  it("sets a pack's own --hair on :root itself, the element the kit derives --hair-0 on, so the faint line follows it", () => {
    const p = pack(changed(() => {}));
    expect(p.dark.hair).toBeTruthy();
    const own = css.split("\n").filter((l) => l.startsWith(':root.dark[data-theme-pack="night"]{') && l.includes(`--hair:${p.dark.hair}`));
    expect(own).toHaveLength(1);
    expect(css).not.toContain("--hair-0");
  });

  it("leaves the stronger hairlines to Increase contrast, in Mini and from the system", () => {
    const p = pack(changed(() => {}));
    expect(rule('@media (prefers-contrast: no-preference){:root.dark[data-theme-pack="night"]:not([data-contrast="more"])')).toContain(`--hair2:${alphaOf(p.dark.ink, 0.145)};--hair3:${alphaOf(p.dark.ink, 0.21)}`);
    expect(packTokens(p, "dark", { liquid: false, contrastMore: false })).toHaveProperty("hair3");
    expect(packTokens(p, "dark", { liquid: false, contrastMore: true })).not.toHaveProperty("hair3");
    expect(packTokens(p, "dark", { liquid: false, contrastMore: true })).toHaveProperty("hover");
  });

  it("leaves the greys to Increase contrast", () => {
    expect(rule(':root.dark[data-theme-pack="night"]:not([data-contrast="more"])')).toBe(':root.dark[data-theme-pack="night"]:not([data-contrast="more"]){--muted:#a7aebf;--faint:#838b9e}');
    // Each mode names its greys three times: as drawn, under Mini's Increase contrast, and while the system asks for it.
    expect(css.match(/--muted/g)).toHaveLength(6);
  });

  it("gives Increase contrast the kit's stronger greys and a stronger hairline, chosen in Mini or asked for by the system", () => {
    const more = "--muted:#c4c6ce;--faint:#a3a5ae;--hair:#e1e5ee33";
    expect(rule(':root.dark[data-theme-pack="night"][data-contrast="more"]')).toBe(`:root.dark[data-theme-pack="night"][data-contrast="more"]{${more}}`);
    expect(css).toContain(`@media (prefers-contrast: more){:root.dark[data-theme-pack="night"]:not([data-contrast="more"]){${more}}}`);
    // A pack with no hairline of its own is given none: the kit's applies.
    const bare = themePackCss(pack(changed((f) => { for (const m of ["light", "dark"] as const) delete f.theme.tokens[m].hair; })));
    expect(bare).toContain(':root.dark[data-theme-pack="night"][data-contrast="more"]{--muted:#c4c6ce;--faint:#a3a5ae}');
  });

  it("keeps its surfaces out of the glass only when the pack allows any material", () => {
    expect(css).not.toContain("data-material");
    const any = themePackCss(pack(changed((f) => { f.theme.material = "any"; })));
    expect(any).toContain(':root.dark[data-theme-pack="night"]:not([data-material="liquid"]){--ground:#07080c');
    expect(any.match(/--ground:/g)).toHaveLength(2);
  });

  it("scales the kit's seven radii by the one number, the palette and stage radius (3xl) included", () => {
    expect(css.split("\n")[0]).toBe(':root[data-theme-pack="night"]{--r-xs:4px;--r-sm:6px;--r-md:8px;--r-lg:10px;--r-xl:12px;--r-2xl:14px;--r-3xl:16px}');
    expect(themePackCss(pack(changed((f) => { f.theme.radius = 0.5; }))).split("\n")[0]).toContain("--r-2xl:7px;--r-3xl:8px");
    expect(themePackCss(pack(changed((f) => { f.theme.radius = 0; }))).split("\n")[0]).toContain("--r-xs:0px;--r-sm:0px");
    expect(themePackCss(pack(changed((f) => { f.theme.radius = 0.35; }))).split("\n")[0]).toContain("--r-md:2.8px");
  });
});

describe("Increase contrast in every built-in pack", () => {
  const tokensCss = readFileSync(join(here, "../../../kit/src/tokens.css"), "utf8");
  const SURFACES = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
  /** A colour that may be see-through, as it is drawn on an opaque surface. */
  const drawn = (c: string, bg: string) => { const p = must(parseColor(c)); return blendOver(p.rgb, p.alpha, must(parseColor(bg)).rgb); };
  const worst = (c: string, p: ThemePack["light"]) => Math.min(...SURFACES.map((s) => contrastRatio(drawn(c, p[s]), must(parseColor(p[s])).rgb)));

  it("starts from the kit's own values", () => {
    const light = tokensCss.split("\n").find((l) => l.startsWith(':root[data-contrast="more"], :root[data-contrast="more"] .mini {')) ?? "";
    const dark = tokensCss.split("\n").find((l) => l.startsWith(':root[data-contrast="more"].dark,')) ?? "";
    for (const [line, k, white] of [[light, KIT_CONTRAST_MORE.light, 0], [dark, KIT_CONTRAST_MORE.dark, 255]] as const) {
      expect(line).toContain(`--muted: ${k.muted};`);
      expect(line).toContain(`--faint: ${k.faint};`);
      expect(line).toContain(`--hair: rgba(${white},${white},${white},${String(k.hair).replace(/^0/, "")});`);
    }
  });

  it("never lowers the contrast of the greys or the hairline, and reaches the kit's where the pack's own is weaker", () => {
    for (const pk of BUILTIN_PACKS) for (const mode of ["light", "dark"] as const) {
      const p = pk[mode], more = packContrastMore(p, mode), kit = KIT_CONTRAST_MORE[mode], at = `${pk.id} ${mode}`;
      for (const g of ["muted", "faint"] as const) {
        expect(worst(must(more[g]), p), `${at} ${g}`).toBeGreaterThanOrEqual(worst(p[g], p));
        expect(worst(must(more[g]), p), `${at} ${g}`).toBeGreaterThanOrEqual(worst(kit[g], p));
      }
      expect(worst(must(more.muted), p), `${at} muted`).toBeGreaterThanOrEqual(7);
      expect(worst(must(more.faint), p), `${at} faint`).toBeGreaterThanOrEqual(4.5);
      if (p.hair) expect(worst(must(more.hair), p), `${at} hair`).toBeGreaterThanOrEqual(worst(p.hair, p));
      else expect(more, at).not.toHaveProperty("hair");
    }
  });

  it("sends an app frame a pack's own grey only where it is stronger than the kit's", () => {
    for (const pk of BUILTIN_PACKS) for (const mode of ["light", "dark"] as const) {
      const p = pk[mode], more = packContrastMore(p, mode), sent = packTokens(pk, mode, { liquid: false, contrastMore: true });
      for (const g of ["muted", "faint"] as const) {
        if (more[g] === p[g] && p[g] !== KIT_CONTRAST_MORE[mode][g]) expect(sent[g], `${pk.id} ${mode} ${g}`).toBe(p[g]);
        else if (more[g] !== p[g]) expect(sent, `${pk.id} ${mode} ${g}`).not.toHaveProperty(g);
      }
      expect(packTokens(pk, mode, { liquid: false, contrastMore: false })).toMatchObject({ muted: p.muted, faint: p.faint });
    }
  });
});

describe("putting a pack on the page", () => {
  /** The few parts of a document the module touches. */
  function fakeDoc() {
    const attrs = new Map<string, string>();
    const head: { id: string; textContent: string; remove(): void }[] = [];
    const doc = {
      documentElement: { setAttribute: (k: string, v: string) => void attrs.set(k, v), removeAttribute: (k: string) => void attrs.delete(k) },
      head: { appendChild: (el: (typeof head)[number]) => void head.push(el) },
      getElementById: (id: string) => head.find((e) => e.id === id) ?? null,
      createElement: () => { const el = { id: "", textContent: "", remove: () => void head.splice(head.indexOf(el), 1) }; return el; },
    };
    return { doc: doc as unknown as Document, attrs, head };
  }

  it("adds one stylesheet, replaces it, and takes it off again", () => {
    const { doc, attrs, head } = fakeDoc();
    const n = pack(nightFile());
    applyThemePack(n, doc); applyThemePack(n, doc);
    expect(head).toHaveLength(1);
    expect(head[0]).toMatchObject({ id: PACK_STYLE_ID, textContent: themePackCss(n) });
    expect(attrs.get("data-theme-pack")).toBe("night");
    applyThemePack(null, doc);
    expect([head.length, attrs.has("data-theme-pack")]).toEqual([0, false]);
  });

  it("never marks the root for the retired switcher and lists placements, even on a classic pack that names them", () => {
    const { doc, attrs } = fakeDoc();
    const withLayout = (layout: Record<string, unknown>) => {
      const r = parseThemePack(classicWith(layout));
      if (!r.ok) throw new Error(r.errors.join("; "));
      return r.pack;
    };
    for (const layout of [{ sidebar: "rail", switcher: "dock" }, { sidebar: "rail", switcher: "island", lists: "card" }, { switcher: "strip", lists: "shelf" }, { switcher: "fan", lists: "drawer" }]) {
      applyThemePack(withLayout(layout), doc);
      expect([attrs.has("data-pack-switcher"), attrs.has("data-pack-lists")], JSON.stringify(layout)).toEqual([false, false]);
    }
    applyThemePack(null, doc);
    expect([attrs.has("data-pack-switcher"), attrs.has("data-pack-lists")]).toEqual([false, false]);
  });

  it("still takes the retired marks off a page that was marked before, and loads any value of a retired key but keeps none", () => {
    const { doc, attrs } = fakeDoc();
    attrs.set("data-pack-switcher", "dock");
    attrs.set("data-pack-lists", "card");
    applyThemePack(null, doc);
    expect([attrs.has("data-pack-switcher"), attrs.has("data-pack-lists")]).toEqual([false, false]);
    const kept = parseThemePack(classicWith({ sidebar: "rail", switcher: "dock", lists: "card" }));
    expect(kept.ok ? kept.pack.layout : null).toEqual({ sidebar: "rail" });
    const junk = parseThemePack(classicWith({ switcher: "wheel", lists: 7, field: { a: 1 } }));
    expect(junk.ok ? junk.pack.layout : null).toEqual({});
  });

  it("marks the root with a pack's working signal and narrow rule, and leaves Mini's own values unmarked", () => {
    const { doc, attrs } = fakeDoc();
    const withLayout = (layout: Record<string, unknown>) => {
      const r = parseThemePack(classicWith(layout));
      if (!r.ok) throw new Error(r.errors.join("; "));
      return r.pack;
    };
    applyThemePack(withLayout({ working: "banner", narrow: "sheet" }), doc);
    expect(attrs.get("data-pack-working")).toBe("banner");
    expect(attrs.get("data-pack-narrow")).toBe("sheet");
    applyThemePack(withLayout({ working: "pill", narrow: "drawer" }), doc);
    expect(attrs.has("data-pack-working")).toBe(false);
    expect(attrs.has("data-pack-narrow")).toBe(false);
    applyThemePack(withLayout({ working: "dot", narrow: "strip" }), doc);
    applyThemePack(null, doc);
    expect(attrs.has("data-pack-working")).toBe(false);
    expect(attrs.has("data-pack-narrow")).toBe(false);
  });

  it("leaves the layout marks off under a frame of its own, which draws its own chrome, and takes them off when the frame changes", () => {
    const { doc, attrs } = fakeDoc();
    const LAYOUT = { sidebar: "rail", working: "banner", narrow: "sheet" };
    const MARKS = ["data-pack-working", "data-pack-narrow"];
    applyThemePack(pack(classicWith(LAYOUT)), doc);
    expect(MARKS.map((m) => attrs.get(m))).toEqual(["banner", "sheet"]);
    applyThemePack(pack(changed((f) => { f.theme.frame = "wall"; delete f.theme.frameOptions; f.theme.layout = LAYOUT; })), doc);
    expect(attrs.get("data-frame")).toBe("wall");
    expect(MARKS.filter((m) => attrs.has(m))).toEqual([]);
  });

  it("refuses a working signal or a narrow rule the shell does not have", () => {
    const bad = parseThemePack(changed((f) => { f.theme.layout = { working: "spinner", narrow: "fan" }; }));
    expect(bad.ok ? [] : bad.errors).toEqual([
      "layout.working must be one of pill, dot, banner, mark",
      "layout.narrow must be one of drawer, sheet, strip",
    ]);
  });

  it("Dial's and Pearl's frames draw their own switcher, lists and field, so no built-in pack's layout carries them", () => {
    const retired = ["switcher", "lists", "field"];
    expect(BUILTIN_PACKS.filter((p) => Object.keys(p.layout).some((k) => retired.includes(k))).map((p) => p.id)).toEqual([]);
  });
  it("a pack that names a field place still reads, and the place is dropped, whatever the value", () => {
    for (const place of ["top", "bottom", "island"]) {
      const named = parseThemePack(changed((f) => { f.theme.layout = { field: place }; }));
      if (!named.ok) throw new Error(named.errors.join("; "));
      expect(named.pack.layout).toEqual({});
      expect(packFile(named.pack).theme.layout).toBeUndefined();
    }
    const junk = parseThemePack(changed((f) => { f.theme.layout = { field: "middle" }; }));
    expect(junk.ok ? junk.pack.layout : null).toEqual({});
  });

  it("does nothing without a document", () => {
    expect(() => applyThemePack(pack(nightFile()), undefined)).not.toThrow();
  });

  it("writes a pack back as a file that reads as the same pack", () => {
    for (const p of BUILTIN_PACKS) expect(pack(packFile(p))).toEqual(p);
  });

  it("keeps a person's own pack, refuses a built-in's id, and falls back when the pack in use is taken out", () => {
    const mine = changed((f) => { f.theme.id = "dusk"; f.theme.name = "Dusk"; });
    expect(addUserPack(nightFile())).toMatchObject({ ok: false });
    expect(addUserPack(changed((f) => { f.theme.id = "dusk"; f.theme.tokens.dark.ink = "#0a0a0a"; }))).toMatchObject({ ok: false });
    expect(userPacks.value).toHaveLength(0);
    expect(addUserPack(mine)).toMatchObject({ ok: true });
    expect(addUserPack(changed((f) => { f.theme.id = "dusk"; f.theme.name = "Dusk two"; }))).toMatchObject({ ok: true });
    expect(userPacks.value.map((p) => p.name)).toEqual(["Dusk two"]);
    expect([isUserPack("dusk"), isUserPack("night")]).toEqual([true, false]);
    expect(setThemePack("dusk")).toBe(true);
    expect(dropUserPack("night")).toBe(false);
    expect(dropUserPack("dusk")).toBe(true);
    expect([themePackPref.value, userPacks.value.length, packById("dusk")]).toEqual([null, 0, null]);
  });

  it("chooses only a pack that exists", () => {
    expect(setThemePack("sepia")).toBe(false);
    expect(themePackPref.value).toBeNull();
    expect(setThemePack("night")).toBe(true);
    expect(themePackPref.value).toBe("night");
    expect(setThemePack(null)).toBe(true);
    expect(themePackPref.value).toBeNull();
  });
});

describe("packs that came as installed packages", () => {
  it("reads the Dusk package that ships in the catalogue (apps/theme-dusk)", () => {
    const manifest = JSON.parse(readFileSync(join(here, "../../../../apps/theme-dusk/manifest.json"), "utf8"));
    expect(readInstalledPacks([{ id: manifest.id, manifest }]).map((p) => [p.id, p.name, p.layout.sidebar])).toEqual([["dusk", "Dusk", "rail"]]);
  });
  const themeOf = (id: string, name: string) => changed((f) => { f.theme.id = id; f.theme.name = name; }).theme;
  const pkg = (id: string, theme: unknown, more: Record<string, unknown> = {}) => ({ id, manifest: { pack: { type: "theme", theme } }, ...more });

  it("reads the theme block of each theme pack, with the same checks as a file", () => {
    const got = readInstalledPacks([
      pkg("com.example.dusk", themeOf("dusk", "Dusk")),
      { id: "dev.mini.notes", manifest: {} },
      { id: "com.example.engine", manifest: { pack: { type: "engine" } } },
      pkg("com.example.old", { accent: "#3b82f6", radius: "8px" }),
      pkg("com.example.off", themeOf("off", "Off"), { enabled: false }),
      pkg("com.example.night", themeOf("night", "Not Night")),
      pkg("com.example.dusk2", themeOf("dusk", "Dusk again")),
    ]);
    expect(got.map((p) => [p.id, p.name])).toEqual([["dusk", "Dusk"]]);
  });

  it("draws the chosen pack once the installed apps are read, when this device had not kept it", () => {
    const mem = new Map<string, string>([[PACK_LS, JSON.stringify("dusk")]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    reloadThemePacksForTests();
    expect(themePackPref.value).toBeNull();
    setInstalledPacks([pkg("com.example.dusk", themeOf("dusk", "Dusk"))]);
    expect(themePackPref.value).toBe("dusk");
    setThemePack(null);
    setInstalledPacks([pkg("com.example.dusk", themeOf("dusk", "Dusk"))]);
    expect(themePackPref.value).toBeNull();
    setInstalledPacks([]);
    vi.unstubAllGlobals();
    reloadThemePacksForTests();
  });
  it("lists them after the built-ins, can be chosen, and are gone when the package is", () => {
    setInstalledPacks([pkg("com.example.dusk", themeOf("dusk", "Dusk"))]);
    expect(allPacks.value.map((p) => p.id)).toEqual([...BUILTIN_PACKS.map((p) => p.id), "dusk"]);
    expect(setThemePack("dusk")).toBe(true);
    expect(packById(themePackPref.value)?.name).toBe("Dusk");
    setInstalledPacks([]);
    expect(packById(themePackPref.value)).toBeNull();
    setThemePack(null);
  });

  it("keeps them on the device, so the pack is there at the next start before the host answers", () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    setInstalledPacks([pkg("com.example.dusk", themeOf("dusk", "Dusk"))]);
    installedPacks.value = [];
    reloadThemePacksForTests();
    expect(installedPacks.value.map((p) => p.id)).toEqual(["dusk"]);
    setInstalledPacks([]);
    reloadThemePacksForTests();
    expect(installedPacks.value).toEqual([]);
    vi.unstubAllGlobals();
    reloadThemePacksForTests();
  });
});

describe("a mod of another pack", () => {
  const mod = (theme: Record<string, unknown>): unknown => ({ kind: "pack", theme });

  it("gives only what it changes and keeps the rest", () => {
    const r = addUserPack(mod({ extends: "night", id: "night-amber", name: "Night, amber", tokens: { dark: { "x-lamp": "#ffb454" } } }));
    if (!r.ok) throw new Error(r.errors.join("; "));
    const night = packById("night");
    expect(r.pack.dark.x["x-lamp"]).toBe("#ffb454");
    expect(r.pack.dark.ground).toBe(night?.dark.ground);
    expect(r.pack.light).toEqual(night?.light);
    expect(r.pack.layout).toEqual(night?.layout);
    expect(r.pack.style).toBe(night?.style);
    // What is kept is a whole theme file: `extends` is gone, so the mod no longer depends on Night.
    expect(packFile(r.pack).theme).not.toHaveProperty("extends");
    expect(dropUserPack("night-amber")).toBe(true);
  });
  it("lays layout over name by name", () => {
    const r = addUserPack(mod({ extends: "pearl", id: "pearl-dock", name: "Pearl, docked", layout: { working: "dot" } }));
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(r.pack.layout).toEqual({ ...packById("pearl")?.layout, working: "dot" });
    expect(dropUserPack("pearl-dock")).toBe(true);
  });
  it("still passes every check", () => {
    const r = addUserPack(mod({ extends: "night", id: "night-dim", name: "Night, dim", tokens: { dark: { ink: "#0a0a0a" } } }));
    expect(r.ok).toBe(false);
  });
  it("must name a pack that exists, and take its own id", () => {
    const none = addUserPack(mod({ extends: "sepia", id: "mine", name: "Mine" }));
    expect(none.ok ? [] : none.errors).toEqual([expect.stringContaining("theme.extends must name a pack you have: night")]);
    const same = addUserPack(mod({ extends: "night", name: "Night again" }));
    expect(same.ok).toBe(false);
    const own = addUserPack(mod({ extends: "night", id: "night", name: "Night again" }));
    expect(own.ok ? [] : own.errors).toEqual(['theme.id must differ from the pack it extends ("night")']);
  });
  it("is not part of a file read on its own", () => {
    const r = parseThemePack(mod({ ...(packFile(BUILTIN_PACKS[0] as ThemePack).theme), extends: "night" }));
    expect(r.ok ? [] : r.errors).toEqual(["theme.extends is not part of a theme file"]);
  });
});

describe("a pack's frame, options and extra tokens", () => {
  const noFrame = () => changed((f) => { delete f.theme.frame; delete f.theme.frameOptions; });
  /** Night with no frame and none of the optional extra tokens. */
  const plainNight = () => changed((f) => {
    delete f.theme.frame; delete f.theme.frameOptions;
    for (const mode of ["light", "dark"] as const) for (const k of ["hair", "find", "on-find"]) delete tokensOf(f, mode)[k];
  });
  const lampSpecs = { gap: { kind: "px", min: 2, max: 20, def: 8 }, edge: { kind: "choice", values: ["top", "bottom"], def: "top" } } as const;
  const saved = FRAME_OPTIONS.lamp;
  afterEach(() => { FRAME_OPTIONS.lamp = saved; });

  it("with no frame in the file the frame is classic and there are no options", () => {
    const n = pack(noFrame());
    expect(n.frame).toBe("classic");
    expect(n.options).toEqual({});
  });
  it("night selects the lamp frame and still parses", () => {
    expect(errors(nightFile())).toEqual([]);
    const n = pack(nightFile());
    expect([n.frame, n.options]).toEqual(["lamp", { glow: true }]);
    expect(n.style).toBe("");
    expect(n.dark).toMatchObject({ hair: "#181b25", find: "#7cc8ff", onFind: "#04101a" });
    expect(n.light).toMatchObject({ hair: "#cdd6e2", find: "#1d4ed8", onFind: "#ffffff" });
  });
  it("refuses a frame this Mini does not have, and accepts every one it has", () => {
    expect(errors(changed((f) => { f.theme.frame = "nope"; }))).toContain('theme.frame "nope" is not a frame this Mini has');
    expect(pack(changed((f) => { f.theme.frame = "lamp"; })).frame).toBe("lamp");
  });
  it("accepts frame and frameOptions as top-level keys, and refuses an option the frame lacks", () => {
    expect(errors(changed((f) => { f.theme.frame = "lamp"; f.theme.frameOptions = {}; }))).toEqual([]);
    expect(errors(changed((f) => { f.theme.frame = "lamp"; f.theme.frameOptions = { gap: 3 }; }))).toEqual(["frameOptions.gap is not an option of the lamp frame"]);
  });
  it("reads hair with or without transparency, and keeps it out of the contrast checks", () => {
    expect(errors(changed((f) => { tokensOf(f, "light").hair = "#00000022"; }))).toEqual([]);
    expect(pack(changed((f) => { tokensOf(f, "light").hair = "#00000022"; })).light.hair).toBe("#00000022");
    expect(errors(changed((f) => { tokensOf(f, "light").hair = "#ffffff"; }))).toEqual([]);
    expect(errors(changed((f) => { tokensOf(f, "light").hair = "red"; }))).toEqual(["tokens.light.hair must be a hex colour"]);
  });
  it("needs find and on-find together, and the pair at 4.5:1", () => {
    expect(errors(changed((f) => { tokensOf(f, "light").find = "#ffe24d"; })).length).toBeGreaterThan(0);
    expect(errors(changed((f) => { tokensOf(f, "light")["on-find"] = "#000000"; })).length).toBeGreaterThan(0);
    expect(errors(changed((f) => { tokensOf(f, "light").find = "#ffe24d"; tokensOf(f, "light")["on-find"] = "#fff3a0"; })).join(";")).toContain("on-find");
    const ok = pack(changed((f) => { tokensOf(f, "light").find = "#ffe24d"; tokensOf(f, "light")["on-find"] = "#000000"; }));
    expect([ok.light.find, ok.light.onFind]).toEqual(["#ffe24d", "#000000"]);
  });
  it("leaves hair, find and on-find null when a pack does not give them", () => {
    const n = pack(plainNight());
    expect([n.light.hair, n.light.find, n.light.onFind]).toEqual([null, null, null]);
  });

  it("writes hair, find and on-find into the stylesheet only when set", () => {
    const plain = themePackCss(pack(plainNight()));
    for (const t of ["--hair:", "--find:", "--on-find:"]) expect(plain).not.toContain(t);
    const css = themePackCss(pack(changed((f) => { Object.assign(tokensOf(f, "dark"), { hair: "#ffffff22", find: "#ffe24d", "on-find": "#000000" }); })));
    for (const t of ["--hair:#ffffff22", "--find:#ffe24d", "--on-find:#000000"]) expect(css).toContain(t);
  });
  it("writes px options as --fo-* in the radius rule", () => {
    FRAME_OPTIONS.lamp = lampSpecs;
    const p = pack(changed((f) => { f.theme.frame = "lamp"; f.theme.frameOptions = { gap: 12 }; }));
    expect(p.options).toEqual({ gap: 12, edge: "top" });
    const line = themePackCss(p).split("\n").find((l) => l.startsWith(':root[data-theme-pack="night"]{')) ?? "";
    expect(line).toContain("--fo-gap:12px");
    expect(line).not.toContain("edge");
  });

  function fakeDoc() {
    const attrs = new Map<string, string>();
    const head: { id: string; textContent: string; remove(): void }[] = [];
    const doc = {
      documentElement: { setAttribute: (k: string, v: string) => void attrs.set(k, v), removeAttribute: (k: string) => void attrs.delete(k) },
      head: { appendChild: (el: (typeof head)[number]) => void head.push(el) },
      getElementById: (id: string) => head.find((e) => e.id === id) ?? null,
      createElement: () => { const el = { id: "", textContent: "", remove: () => void head.splice(head.indexOf(el), 1) }; return el; },
    };
    return { doc: doc as unknown as Document, attrs };
  }
  it("marks the root with data-frame, and with data-fo-* for choices, and takes every one off again", () => {
    FRAME_OPTIONS.lamp = lampSpecs;
    const { doc, attrs } = fakeDoc();
    applyThemePack(pack(changed((f) => { f.theme.frame = "lamp"; f.theme.frameOptions = { edge: "bottom" }; })), doc);
    expect(attrs.get("data-frame")).toBe("lamp");
    expect(attrs.get("data-fo-edge")).toBe("bottom");
    applyThemePack(pack(changed((f) => { f.theme.frame = "lamp"; })), doc);
    expect(attrs.get("data-fo-edge")).toBe("top");
    applyThemePack(pack(changed((f) => { f.theme.frame = "lamp"; f.theme.frameOptions = { edge: "bottom" }; })), doc);
    applyThemePack(null, doc);
    expect([...attrs.keys()].filter((k) => k.startsWith("data-frame") || k.startsWith("data-fo-"))).toEqual([]);
  });
  it("carries a classic pack with no data-frame mark beyond its own name, as the stub shows", () => {
    const { doc, attrs } = fakeDoc();
    applyThemePack(pack(noFrame()), doc);
    expect(attrs.get("data-frame")).toBe("classic");
  });

  it("round-trips frame and frameOptions through packFile", () => {
    FRAME_OPTIONS.lamp = lampSpecs;
    const p = pack(changed((f) => { f.theme.frame = "lamp"; f.theme.frameOptions = { gap: 5, edge: "bottom" }; Object.assign(tokensOf(f, "light"), { hair: "#00000022", find: "#ffe24d", "on-find": "#000000" }); }));
    const file = packFile(p);
    expect(file.theme).toMatchObject({ frame: "lamp", frameOptions: { gap: 5, edge: "bottom" } });
    expect(pack(JSON.parse(JSON.stringify(file)))).toEqual(p);
    expect(packFile(pack(noFrame())).theme).not.toHaveProperty("frame");
  });

  it("loads a saved pack that names a retired placement, keeps its id and its choice, and writes it back without the key", () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    try {
      const saved = classicWith({ sidebar: "rail", working: "dot", switcher: "dock", lists: "card", field: "island" });
      saved.theme.id = "kept";
      saved.theme.name = "Kept";
      mem.set(USER_PACKS_LS, JSON.stringify([saved]));
      mem.set(PACK_LS, JSON.stringify("kept"));
      reloadThemePacksForTests();
      expect(packById("kept")?.layout).toEqual({ sidebar: "rail", working: "dot" });
      expect(themePackPref.value).toBe("kept");
      const kept = packById("kept");
      expect(kept && packFile(kept).theme.layout).toEqual({ sidebar: "rail", working: "dot" });
      // Written again (here: another pack is added), the saved list no longer carries either key.
      expect(addUserPack(changed((f) => { f.theme.id = "other"; f.theme.name = "Other"; })).ok).toBe(true);
      const stored: unknown = JSON.parse(mem.get(USER_PACKS_LS) ?? "[]");
      expect(Array.isArray(stored) ? stored.map((s: { theme: { layout?: unknown } }) => s.theme.layout)[0] : null).toEqual({ sidebar: "rail", working: "dot" });
      expect(Array.isArray(stored) ? stored.map((s: { theme: { id: string } }) => s.theme.id) : []).toEqual(["kept", "other"]);
    } finally {
      vi.unstubAllGlobals();
      reloadThemePacksForTests();
    }
  });

  it("is classic with no pack, with the chosen pack's frame, and with a saved choice whose pack is refused for its frame", () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    try {
      reloadThemePacksForTests();
      expect(packFrame.value).toBe("classic");
      const lamp = changed((f) => { f.theme.id = "lit"; f.theme.name = "Lit"; f.theme.frame = "lamp"; });
      expect(addUserPack(lamp).ok).toBe(true);
      expect(setThemePack("lit")).toBe(true);
      expect(packFrame.value).toBe("lamp");
      setThemePack(null);
      expect(packFrame.value).toBe("classic");
      // A file from a newer Mini: its frame is one this Mini lacks, so the pack is refused and the saved choice finds no pack.
      const future = changed((f) => { f.theme.id = "later"; f.theme.name = "Later"; f.theme.frame = "nope"; });
      mem.set(USER_PACKS_LS, JSON.stringify([future]));
      mem.set(PACK_LS, JSON.stringify("later"));
      reloadThemePacksForTests();
      expect(packById("later")).toBeNull();
      expect(themePackPref.value).toBeNull();
      expect(packFrame.value).toBe("classic");
    } finally {
      vi.unstubAllGlobals();
      reloadThemePacksForTests();
    }
  });
});
