// Theme backdrop (Labs, `labs.backdrop`; state/backdrop.ts, state/backdropSim.ts): the `backdrop` block of a theme pack is
// data only and checked like the rest of the pack, every pack that ships with Mini has one, it travels through a saved file,
// a mod and an installed package (how an organisation's theme reaches its joiners through the portal), the particle count
// is capped, and the loop draws nothing while hidden and one still frame when motion is reduced.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { BACKDROP_MAX_PARTICLES, backdropPack, blendBackdrop, sameBackdrop, mixHex, opaqueHex, particleCount, readBackdrop, resolveBackdrop, type PackBackdrop } from "./backdrop";
import { AVOID_MARGIN, BackdropLoop, LEVELS, drawFrame, scatter, seedField, stepField, type Ctx2D, type LoopHost, type StepInput } from "./backdropSim";
import { BUILTIN_PACKS, extendPack, packFile, parseThemePack, readInstalledPacks, type ThemePack } from "./themePack";

const here = dirname(fileURLToPath(import.meta.url));
const nightFile = (): { kind: string; theme: Record<string, unknown> } => JSON.parse(readFileSync(join(here, "../themes/night/theme.json"), "utf8"));
const pack = (raw: unknown): ThemePack => { const r = parseThemePack(raw); if (!r.ok) throw new Error(r.errors.join("; ")); return r.pack; };
const errorsOf = (raw: unknown): string[] => { const e: string[] = []; readBackdrop(raw, e); return e; };
const withBackdrop = (b: unknown) => { const f = nightFile(); f.theme.id = "brand"; f.theme.backdrop = b; return f; };

describe("reading a backdrop block", () => {
  it("is optional, and a pack without one reads as null", () => {
    expect(readBackdrop(undefined, [])).toBeNull();
    const f = nightFile(); delete f.theme.backdrop;
    expect(pack(f).backdrop).toBeNull();
  });

  it("keeps every field it is given", () => {
    const b = { particles: "embers", density: 0.8, speed: 1.5, flow: "swirl", light: "bottom-left", glow: 0.9, shade: 0, grain: 1, react: "none", colors: { dark: { glow: "#FF8800", particle: "#fff" }, light: {} } };
    expect(readBackdrop(b, [])).toEqual({ ...b, colors: { dark: { glow: "#ff8800", particle: "#fff" }, light: {} } });
  });

  it("refuses anything unknown, out of range, or not a plain colour, naming each", () => {
    expect(errorsOf("dust")).toEqual(["theme.backdrop must be an object"]);
    expect(errorsOf({ script: "x.js" })).toEqual(["backdrop.script is not part of a backdrop"]);
    expect(errorsOf({ image: "https://example.com/a.png" })).toEqual(["backdrop.image is not part of a backdrop"]);
    expect(errorsOf({ particles: "fire" })).toEqual(["backdrop.particles must be one of dust, embers, snow, stars, none"]);
    expect(errorsOf({ density: 2, speed: -1, glow: "1", grain: Number.NaN })).toEqual([
      "backdrop.density must be a number from 0 to 1", "backdrop.speed must be a number from 0 to 2", "backdrop.glow must be a number from 0 to 1", "backdrop.grain must be a number from 0 to 1",
    ]);
    expect(errorsOf({ colors: { dim: {} } })).toEqual(["backdrop.colors.dim is not a mode; give light and dark"]);
    expect(errorsOf({ colors: { dark: { glow: "url(x)" } } })).toEqual(["backdrop.colors.dark.glow must be a hex colour with no transparency"]);
    expect(errorsOf({ colors: { dark: { glow: "#ff880080" } } })).toEqual(["backdrop.colors.dark.glow must be a hex colour with no transparency"]);
    expect(errorsOf({ colors: { dark: { ink: "#ffffff" } } })).toEqual(["backdrop.colors.dark.ink is not a backdrop colour; give glow or particle"]);
  });

  it("refuses the whole pack when its backdrop is refused", () => {
    const r = parseThemePack(withBackdrop({ particles: "fire" }));
    expect(r.ok ? [] : r.errors).toEqual(["backdrop.particles must be one of dust, embers, snow, stars, none"]);
  });
});

describe("the packs that ship with Mini", () => {
  it("each bring a backdrop that fills for light and dark", () => {
    for (const p of BUILTIN_PACKS) {
      expect(p.backdrop, p.id).not.toBeNull();
      for (const mode of ["light", "dark"] as const) {
        const r = resolveBackdrop(p.backdrop, { ground: p[mode].ground, ink: p[mode].ink, accent: p[mode].accent }, mode);
        expect(r.ground).toBe(p[mode].ground);
        expect(r.glowColor).toMatch(/^#[0-9a-f]{6}$/);
        expect(r.particleColor).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
    expect(BUILTIN_PACKS.find((p) => p.id === "poster")?.backdrop?.particles).toBe("embers");
    expect(BUILTIN_PACKS.find((p) => p.id === "pearl")?.backdrop?.particles).toBe("snow");
  });
});

describe("carrying a backdrop", () => {
  const brand = { particles: "dust", density: 0.7, light: "top-left", colors: { dark: { glow: "#d4733f" } } };

  it("survives a saved file and reads back the same", () => {
    const p = pack(withBackdrop(brand));
    expect(packFile(p).theme.backdrop).toEqual(brand);
    expect(pack(packFile(p))).toEqual(p);
    const none = pack((() => { const f = nightFile(); delete f.theme.backdrop; return f; })());
    expect("backdrop" in packFile(none).theme).toBe(false);
  });

  it("comes with an installed theme package, as published through the portal", () => {
    const [p] = readInstalledPacks([{ id: "com.acme.theme", manifest: { pack: { type: "theme", theme: withBackdrop(brand).theme } } }]);
    expect(p?.backdrop).toEqual(brand);
    // A package whose backdrop is refused is left out, like any other refused pack.
    expect(readInstalledPacks([{ id: "com.acme.bad", manifest: { pack: { type: "theme", theme: withBackdrop({ script: "x" }).theme } } }])).toEqual([]);
  });

  it("is laid over by a mod, field by field", () => {
    const r = extendPack({ kind: "pack", theme: { extends: "night", id: "night-mine", name: "Night (mine)", backdrop: { particles: "snow" } } });
    expect(r.ok).toBe(true);
    const p = pack(r.ok ? r.file : null);
    expect(p.backdrop).toMatchObject({ particles: "snow", light: "top-left", glow: 0.7 });
  });
});

describe("filling a backdrop", () => {
  const palette = { ground: "#0c0c0e", ink: "#f5f5f7", accent: "#0a84ff" };

  it("defaults a pack with no block to dust lit from the top right, in the palette's accent", () => {
    expect(resolveBackdrop(null, palette, "dark")).toMatchObject({ particles: "dust", flow: "drift", light: "top-right", react: "pointer", glowColor: "#0a84ff", ground: "#0c0c0e", dark: true });
    expect(resolveBackdrop(null, { ...palette, accent: null }, "dark").glowColor).toBe("#f5f5f7");
  });

  it("gives each kind of particle its own movement unless the pack names one", () => {
    expect(resolveBackdrop({ particles: "embers" }, palette, "dark").flow).toBe("rise");
    expect(resolveBackdrop({ particles: "snow" }, palette, "dark").flow).toBe("fall");
    expect(resolveBackdrop({ particles: "snow", flow: "swirl" }, palette, "dark").flow).toBe("swirl");
  });

  it("uses the pack's own colours for the mode in use", () => {
    const r = resolveBackdrop({ colors: { light: { glow: "#ff0000", particle: "#00ff00" } } }, palette, "light");
    expect([r.glowColor, r.particleColor]).toEqual(["#ff0000", "#00ff00"]);
    expect(resolveBackdrop({ colors: { light: { glow: "#ff0000" } } }, palette, "dark").glowColor).toBe("#0a84ff");
  });

  it("never draws more than the cap, and none for none", () => {
    expect(particleCount({ particles: "dust", density: 1 }, 3840, 2160)).toBe(BACKDROP_MAX_PARTICLES);
    expect(particleCount({ particles: "dust", density: 0.5 }, 800, 600)).toBe(750);
    expect(particleCount({ particles: "snow", density: 1 }, 800, 600)).toBeLessThan(particleCount({ particles: "dust", density: 1 }, 800, 600));
    expect(particleCount({ particles: "none", density: 1 }, 800, 600)).toBe(0);
    expect(particleCount({ particles: "dust", density: 0 }, 800, 600)).toBe(0);
  });

  it("reads page colours as hex, and refuses clear ones", () => {
    expect(opaqueHex("rgb(10, 132, 255)")).toBe("#0a84ff");
    expect(opaqueHex("#FAFAFB")).toBe("#fafafb");
    expect(opaqueHex("transparent")).toBeNull();
    expect(opaqueHex("rgba(0,0,0,0.5)")).toBeNull();
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
  });
});

describe("which pack setup draws", () => {
  type P = { id: string; backdrop: PackBackdrop | null };
  const a: P = { id: "a", backdrop: null };
  const org: P = { id: "org", backdrop: { particles: "embers" } };
  it("is the chosen pack, else the first installed pack with a backdrop, else Mini's own", () => {
    expect(backdropPack(a, [org])).toBe(a);
    expect(backdropPack(null, [a, org])).toBe(org);
    expect(backdropPack(null, [a])).toBeNull();
  });
});

describe("the particles", () => {
  const input = (o: Partial<StepInput> = {}): StepInput => ({ dt: 1 / 60, t: 1, w: 400, h: 300, flow: "drift", speed: 1, stars: false, pointer: null, avoid: [], ...o });
  const rnd = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();

  it("stay inside the area whatever the flow", () => {
    for (const flow of ["drift", "swirl", "rise", "fall"] as const) {
      const f = seedField(200, 400, 300, rnd);
      for (let i = 0; i < 120; i++) stepField(f, input({ flow, t: i / 60 }));
      for (let i = 0; i < f.n; i++) { expect(f.x[i]).toBeGreaterThanOrEqual(0); expect(f.x[i]).toBeLessThan(400); expect(f.y[i]).toBeGreaterThanOrEqual(0); expect(f.y[i]).toBeLessThan(300); }
    }
  });

  it("hold still at speed 0", () => {
    const f = seedField(50, 400, 300, rnd);
    const before = [...f.x];
    for (let i = 0; i < 30; i++) stepField(f, input({ speed: 0 }));
    expect([...f.x]).toEqual(before);
  });

  it("move away from the pointer", () => {
    const f = seedField(1, 400, 300); f.x[0] = 210; f.y[0] = 150;
    stepField(f, input({ speed: 0, pointer: { x: 200, y: 150 } }));
    expect(f.x[0]).toBeGreaterThan(210);
  });

  it("part round the card: a particle inside its margin is pushed out through the nearest edge", () => {
    const card = { x: 100, y: 100, w: 200, h: 100 };
    const f = seedField(1, 400, 300); f.x[0] = 110; f.y[0] = 150;
    for (let i = 0; i < 60; i++) stepField(f, input({ speed: 0, avoid: [card] }));
    expect(f.x[0]).toBeLessThanOrEqual(card.x - AVOID_MARGIN + 1);
  });
});

/** A 2D context that only counts what it is asked to draw. */
function stubCtx() {
  const calls = { fill: 0, fillRect: 0, drawImage: 0, rect: 0, arc: 0, styles: [] as string[] };
  const ctx = {
    globalAlpha: 1, globalCompositeOperation: "source-over" as GlobalCompositeOperation,
    set fillStyle(v: string | CanvasGradient | CanvasPattern) { if (typeof v === "string") calls.styles.push(v); },
    get fillStyle(): string { return ""; },
    fillRect: () => { calls.fillRect++; }, beginPath: () => {}, moveTo: () => {},
    rect: () => { calls.rect++; }, arc: () => { calls.arc++; }, fill: () => { calls.fill++; },
    drawImage: () => { calls.drawImage++; },
    createRadialGradient: () => ({ addColorStop: () => {} }) as unknown as CanvasGradient,
  };
  return { ctx: ctx as unknown as Ctx2D, calls };
}

describe("drawing a frame", () => {
  const r = resolveBackdrop({ particles: "dust", grain: 0.5 }, { ground: "#0c0c0e", ink: "#f5f5f7", accent: "#d4733f" }, "dark");
  it("fills the ground first and sets a fill style once per brightness step, not once per particle", () => {
    const f = seedField(2000, 800, 600);
    const { ctx, calls } = stubCtx();
    drawFrame(ctx, f, r, 800, 600, 3, { tile: {} as CanvasImageSource, size: 96 });
    expect(calls.styles[0]).toBe("#0c0c0e");
    expect(calls.fill).toBeLessThanOrEqual(LEVELS - 1);
    expect(calls.rect).toBeLessThanOrEqual(2000);
    expect(calls.drawImage).toBeGreaterThan(0);
  });
  it("draws round particles for snow and no grain when the pack has none", () => {
    const f = seedField(100, 400, 300);
    const { ctx, calls } = stubCtx();
    drawFrame(ctx, f, { ...r, particles: "snow", grain: 0 }, 400, 300, 1, { tile: {} as CanvasImageSource, size: 96 });
    expect(calls.rect).toBe(0);
    expect(calls.drawImage).toBe(0);
  });
});

describe("the loop", () => {
  const host = (o: { hidden?: boolean; reduced?: boolean } = {}) => {
    const state = { hidden: o.hidden ?? false, reduced: o.reduced ?? false };
    const queued: ((now: number) => void)[] = [];
    const h: LoopHost & { state: typeof state; run: (now: number) => void; queued: typeof queued } = {
      state, queued,
      raf: (cb) => { queued.push(cb); return queued.length; },
      caf: () => { queued.length = 0; },
      hidden: () => state.hidden, reduced: () => state.reduced,
      run: (now) => { const cb = queued.shift(); cb?.(now); },
    };
    return h;
  };

  it("runs a frame per animation frame while it is seen", () => {
    const h = host(), frame = vi.fn();
    const loop = new BackdropLoop(h, frame);
    loop.wake();
    h.run(0); h.run(16); h.run(32);
    expect(frame).toHaveBeenCalledTimes(3);
    expect(loop.time).toBeCloseTo(0.032, 3);
    expect(loop.running).toBe(true);
  });

  it("draws nothing while hidden, and starts again when shown", () => {
    const h = host({ hidden: true }), frame = vi.fn();
    const loop = new BackdropLoop(h, frame);
    loop.wake();
    expect(h.queued.length).toBe(0);
    expect(frame).not.toHaveBeenCalled();
    h.state.hidden = false; loop.wake(); h.run(0);
    expect(frame).toHaveBeenCalledTimes(1);
    h.state.hidden = true; h.run(16);
    expect(loop.running).toBe(false);
    expect(frame).toHaveBeenCalledTimes(1);
  });

  it("draws one still frame and no loop when motion is reduced", () => {
    const h = host({ reduced: true }), frame = vi.fn();
    const loop = new BackdropLoop(h, frame);
    loop.wake();
    expect(frame).toHaveBeenCalledWith(0, 0);
    expect(h.queued.length).toBe(0);
    expect(loop.running).toBe(false);
  });

  it("caps a long gap between frames, so a page coming back does not jump", () => {
    const h = host(), frame = vi.fn();
    const loop = new BackdropLoop(h, frame);
    loop.wake(); h.run(0); h.run(5000);
    expect(frame.mock.calls[1]?.[1]).toBe(0.05);
  });
});

describe("changing theme", () => {
  const pal = { ground: "#000000", ink: "#ffffff", accent: "#ff0000" };
  const pal2 = { ground: "#ffffff", ink: "#000000", accent: "#0000ff" };
  const a = resolveBackdrop({ particles: "dust", glow: 0.2 }, pal, "dark");
  const b = resolveBackdrop({ particles: "snow", glow: 1 }, pal2, "light");

  it("moves colours and amounts part way, and switches the kind of particle at once", () => {
    const m = blendBackdrop(a, b, 0.5);
    expect(m.particles).toBe("snow");
    expect(m.glow).toBeCloseTo(0.6);
    expect(m.ground).not.toBe(a.ground);
    expect(m.ground).not.toBe(b.ground);
    expect(blendBackdrop(a, b, 0)).toMatchObject({ ground: a.ground, glow: a.glow });
    expect(blendBackdrop(a, b, 1)).toEqual(b);
    expect(blendBackdrop(a, b, 7)).toEqual(b);
  });

  it("knows when nothing changed, so a repeat choice draws no wave", () => {
    expect(sameBackdrop(a, resolveBackdrop({ particles: "dust", glow: 0.2 }, pal, "dark"))).toBe(true);
    expect(sameBackdrop(a, b)).toBe(false);
  });

  it("sends a wave outward from where the person chose, strongest near it", () => {
    const f = seedField(2, 1000, 1000, () => 0);
    f.x[0] = 510; f.y[0] = 500; f.x[1] = 990; f.y[1] = 500;
    f.vx.fill(0); f.vy.fill(0);
    scatter(f, 500, 500);
    expect(f.vx[0]).toBeGreaterThan(0);
    expect(f.vx[1]).toBeGreaterThan(0);
    expect(f.vx[0]).toBeGreaterThan(f.vx[1]);
    expect(Math.abs(f.vy[0])).toBeLessThan(1e-6);
  });
});
