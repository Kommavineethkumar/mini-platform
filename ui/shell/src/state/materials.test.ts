import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@mini/kit";
import {
  MATERIALS, MATERIAL_IDS, MAX_NUDGE, NOT_ENOUGH, PAIRS, PALETTE_KEYS, applyMaterial, checkPalette, derivePalette, derivePhotoMaterial, fixPalette, formatRatio,
  fromLch, isMaterialChoice, materialName, photoColours, photoCss, readMaterialState, readPalette, toHex, toLch, writeMaterialState, type ChromePalette,
} from "./materials";

const here = dirname(fileURLToPath(import.meta.url));
const tokens = readFileSync(join(here, "../../../kit/src/tokens.css"), "utf8");

/** The value, or a failed test when it is missing. */
function must<T>(x: T | null | undefined, what = "value"): T {
  if (x === null || x === undefined) throw new Error(`missing ${what}`);
  return x;
}

/** The `--material-<id>-<key>` values of the light (`:root, .mini`) or dark (`.dark, .mini.dark`) material block. */
function builtin(id: string, mode: "light" | "dark"): ChromePalette {
  const start = tokens.indexOf("---------------------------------------------------------------- materials");
  const head = mode === "light" ? ":root, .mini {" : ".dark, .mini.dark {";
  const at = tokens.indexOf(head, start);
  const body = tokens.slice(at, tokens.indexOf("}", at));
  const get = (k: string) => {
    const m = new RegExp(`--material-${id}-${k}:([^;]+);`).exec(body);
    if (!m) throw new Error(`missing --material-${id}-${k} (${mode})`);
    return must(m[1]).trim();
  };
  return { plane: get("plane"), head: get("head"), ink: get("ink"), ink2: get("ink2"), muted: get("muted"), faint: get("faint"), hair: get("hair"), sel: get("sel"), grain: get("grain"), accent: get("ink") };
}

/** A solid block of one colour, as RGBA pixels. */
const solid = (n: number, r: number, g: number, b: number, a = 255) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) d.set([r, g, b, a], i * 4); return d; };
const concat = (...xs: Uint8ClampedArray[]) => { const out = new Uint8ClampedArray(xs.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of xs) { out.set(x, o); o += x.length; } return out; };

describe("built-in materials", () => {
  it("names three materials, each with a sentence, and Glass is not one of them", () => {
    expect(MATERIALS.map((m) => m.id)).toEqual(["paper", "slate", "linen"]);
    expect(must(MATERIALS.find((m) => m.id === "paper")).sentence).toBe("Paper: opaque and quiet, with a faint grain.");
    expect(isMaterialChoice("glass")).toBe(false);
    expect(isMaterialChoice("liquid")).toBe(false);
    expect(materialName("none")).toBe("Plain");
    expect(materialName("photo")).toBe("Your photo");
  });

  for (const id of MATERIAL_IDS) for (const mode of ["light", "dark"] as const) {
    it(`${id} (${mode}) keeps every text pair at 4.5:1 or more`, () => {
      const p = builtin(id, mode);
      const results = checkPalette(p).filter((r) => r.pair.fg !== "accent"); // a built-in's mark is the person's accent
      for (const r of results) expect(r.ratio, `${id} ${mode}: ${r.pair.label}`).toBeGreaterThanOrEqual(r.pair.needs);
      expect(readPalette(p)).not.toBeNull();
    });
  }

  it("maps each material onto the chrome tokens, with the person's accent as its mark", () => {
    for (const id of MATERIAL_IDS) {
      const rule = new RegExp(`:root\\[data-chrome-material="${id}"\\] \\{([^}]*)\\}`).exec(tokens)?.[1] ?? "";
      for (const k of PALETTE_KEYS) expect(rule).toContain(k === "accent" ? "--chrome-accent:var(--sys-accent)" : `--chrome-${k}:var(--material-${id}-${k})`);
    }
  });

  it("light and dark faces go the theme's way: a light plane with dark ink, a dark plane with light ink", () => {
    for (const id of MATERIAL_IDS) {
      expect(toLch(fromHex(builtin(id, "light").plane)).l).toBeGreaterThan(0.85);
      expect(toLch(fromHex(builtin(id, "dark").plane)).l).toBeLessThan(0.35);
    }
  });
});

const fromHex = (h: string) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255] as const;

describe("reading a photo", () => {
  it("finds the main colour and the most colourful colour that covers enough of the photo", () => {
    const sand = solid(3000, 214, 196, 160), sea = solid(600, 20, 110, 170), speck = solid(20, 255, 0, 0);
    const c = must(photoColours(concat(sand, sea, speck)));
    expect(c.pixels).toBe(3620);
    expect(toHex(c.dominant)).toBe("#d6c4a0");
    expect(toHex(c.accent)).toBe("#146eaa"); // the red speck is under 2% and does not count
  });

  it("skips transparent pixels and gives up on too little of a photo", () => {
    expect(photoColours(solid(4000, 10, 10, 10, 0))).toBeNull();
    expect(photoColours(solid(10, 200, 100, 50))).toBeNull();
    expect(derivePhotoMaterial(solid(10, 200, 100, 50))).toEqual({ ok: false, reason: NOT_ENOUGH });
  });

  it("a grey photo still gives a palette, with an accent that is not grey", () => {
    const d = derivePhotoMaterial(solid(500, 128, 128, 128));
    expect(d.ok).toBe(true);
    if (d.ok) expect(toLch(fromHex(d.material.light.accent)).c).toBeGreaterThan(0.04);
  });
});

describe("deriving and checking", () => {
  const photos: [string, Uint8ClampedArray][] = [
    ["a beach", concat(solid(3000, 214, 196, 160), solid(800, 20, 110, 170))],
    ["a forest at night", concat(solid(3000, 18, 40, 22), solid(500, 200, 160, 40))],
    ["a neon sign", concat(solid(2000, 255, 0, 180), solid(2000, 0, 255, 240))],
    ["snow", solid(4000, 250, 250, 252)],
    ["mid grey stone", solid(4000, 120, 118, 115)],
  ];
  for (const [name, px] of photos) {
    it(`${name}: every pair passes in light and dark after fixing`, () => {
      const d = derivePhotoMaterial(px);
      expect(d.ok).toBe(true);
      if (!d.ok) return;
      for (const p of [d.material.light, d.material.dark]) for (const r of checkPalette(p)) expect(r.ratio, `${name}: ${r.pair.label}`).toBeGreaterThanOrEqual(r.pair.needs);
      expect(readPalette(d.material.light)).toEqual(d.material.light);
      expect(readPalette(d.material.dark)).toEqual(d.material.dark);
    });
  }

  it("keeps the photo's hue in the plane, at a calm chroma", () => {
    const c = must(photoColours(solid(4000, 20, 110, 170)));
    const p = derivePalette(c, "light");
    const plane = toLch(fromHex(p.plane)), src = toLch(c.dominant);
    expect(Math.abs(plane.h - src.h)).toBeLessThan(6);
    expect(plane.c).toBeLessThanOrEqual(0.041);
  });

  it("nudges a failing pair until it passes and reports how far it moved", () => {
    const p: ChromePalette = { plane: "#c8c8c8", head: "#c0c0c0", ink: "#202020", ink2: "#303030", muted: "#8a8a8a", faint: "#909090", hair: "rgba(0, 0, 0, 0.14)", sel: "rgba(0, 0, 0, 0.08)", grain: "rgba(0, 0, 0, 0.05)", accent: "#1a5fb4" };
    const before = must(checkPalette(p).find((r) => r.pair.id === "muted-plane"));
    expect(before.pass).toBe(false);
    const f = fixPalette(p, "light");
    expect(f.failing).toEqual([]);
    const n = must(f.nudges.find((x) => x.pair.id === "muted-plane"));
    expect(n.from).toBeCloseTo(before.ratio, 5);
    expect(n.to).toBeGreaterThanOrEqual(4.5);
    expect(toLch(fromHex(f.palette.muted)).l).toBeLessThan(toLch(fromHex(p.muted)).l); // darker in light
    expect(p.muted).toBe("#8a8a8a"); // the input is not changed
  });

  it("lightens in dark mode", () => {
    const p: ChromePalette = { plane: "#2a2a2a", head: "#333333", ink: "#f0f0f0", ink2: "#e0e0e0", muted: "#666666", faint: "#606060", hair: "rgba(255, 255, 255, 0.1)", sel: "rgba(255, 255, 255, 0.1)", grain: "rgba(255, 255, 255, 0.04)", accent: "#78aef0" };
    const f = fixPalette(p, "dark");
    expect(f.failing).toEqual([]);
    expect(toLch(fromHex(f.palette.muted)).l).toBeGreaterThan(toLch(fromHex(p.muted)).l);
  });

  it("names the pair it cannot fix without losing the photo, and the check stays failing", () => {
    // A mid-grey plane and a muted colour so close to it that MAX_NUDGE cannot carry it to 4.5:1.
    const p: ChromePalette = { plane: "#777777", head: "#777777", ink: "#000000", ink2: "#000000", muted: "#7a7a7a", faint: "#000000", hair: "rgba(0, 0, 0, 0.1)", sel: "rgba(0, 0, 0, 0.01)", grain: "rgba(0, 0, 0, 0.05)", accent: "#000000" };
    const f = fixPalette(p, "dark");
    const muted = f.failing.find((r) => r.pair.id === "muted-plane");
    expect(muted).toBeTruthy();
    expect(Math.abs(toLch(fromHex(f.palette.muted)).l - toLch(fromHex(p.muted)).l)).toBeLessThanOrEqual(MAX_NUDGE + 0.011);
    expect(readPalette(f.palette)).toBeNull(); // a failing palette can never be kept
  });

  it("formats a ratio rounded down, so 4.49 never reads as 4.5", () => {
    expect(formatRatio(4.499)).toBe("4.4:1");
    expect(formatRatio(12)).toBe("12.0:1");
    expect(PAIRS.filter((p) => p.needs === 3).map((p) => p.id)).toEqual(["accent-plane", "accent-sel"]);
  });

  it("round-trips OKLCH", () => {
    const rgb = [0.2, 0.45, 0.7] as const;
    const back = fromLch(toLch(rgb));
    for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(must(rgb[i]), 4);
    expect(contrastRatio("#000000", "#ffffff")).toBe(21);
  });
});

describe("keeping it", () => {
  const photo = () => { const d = derivePhotoMaterial(solid(4000, 214, 196, 160)); if (!d.ok) throw new Error("no"); return d.material; };

  it("round-trips a choice and a photo's colours, and nothing else", () => {
    const m = photo();
    const raw = writeMaterialState({ choice: "photo", photo: m });
    expect(JSON.parse(raw)).toEqual({ v: 1, choice: "photo", photo: m });
    expect(readMaterialState(raw)).toEqual({ choice: "photo", photo: m });
    expect(readMaterialState(writeMaterialState({ choice: "slate", photo: null }))).toEqual({ choice: "slate", photo: null });
  });

  it("refuses anything that is not a plain colour, and falls back to the plain shell", () => {
    const m = photo();
    const evil = { ...m, light: { ...m.light, plane: "red;}body{display:none" } };
    expect(readMaterialState(JSON.stringify({ choice: "photo", photo: evil }))).toEqual({ choice: "none", photo: null });
    expect(readMaterialState(JSON.stringify({ choice: "photo", photo: { ...m, dark: { ...m.dark, ink: "var(--x)" } } }))).toEqual({ choice: "none", photo: null });
    expect(readMaterialState(JSON.stringify({ choice: "photo", photo: { ...m, light: { ...m.light, plane: "rgba(1,2,3,.5)" } } })).choice).toBe("none"); // the plane must be opaque
    expect(readMaterialState("{not json")).toEqual({ choice: "none", photo: null });
    expect(readMaterialState(JSON.stringify({ choice: "glass" }))).toEqual({ choice: "none", photo: null });
    expect(readMaterialState(null)).toEqual({ choice: "none", photo: null });
  });

  it("writes the photo's colours as custom properties for both modes", () => {
    const m = photo();
    const css = photoCss(m);
    expect(css).toContain(`:root[data-chrome-material="photo"]:not(.dark){--chrome-plane:${m.light.plane};`);
    expect(css).toContain(`:root[data-chrome-material="photo"].dark{--chrome-plane:${m.dark.plane};`);
    expect(css).not.toContain("url(");
  });

  it("applies a choice to the root, and takes the photo sheet away when it is not the photo", () => {
    const attrs = new Map<string, string>();
    let style: { id: string; textContent: string; remove: () => void } | null = null;
    const doc = {
      documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k) },
      getElementById: () => style,
      createElement: () => ({ id: "", textContent: "", remove() { style = null; } }),
      head: { appendChild: (el: typeof style) => { style = el; } },
    } as unknown as Document;
    applyMaterial("paper", null, doc);
    expect(attrs.get("data-chrome-material")).toBe("paper");
    expect(style).toBeNull();
    applyMaterial("photo", photo(), doc);
    expect(attrs.get("data-chrome-material")).toBe("photo");
    expect((style as { textContent: string } | null)?.textContent).toContain("--chrome-ink:");
    applyMaterial("photo", null, doc); // a photo choice with no colours is the plain shell
    expect(attrs.has("data-chrome-material")).toBe(false);
    expect(style).toBeNull();
    applyMaterial("none", null, doc);
    expect(attrs.has("data-chrome-material")).toBe(false);
  });
});
