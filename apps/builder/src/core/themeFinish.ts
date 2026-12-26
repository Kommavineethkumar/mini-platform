// The finish of a made theme: what turns ten colours into a place. A theme's maker chooses colours, how round things are and how deep
// they sit; this works out the rest the way Mini's own packs do it by hand (ui/shell/src/themes): corners that belong together,
// shadows in the theme's own dark, a chosen row in its accent, controls that sit on their surface, and a side bar shaded from top to foot.
//
// Everything here is written in the words a theme pack takes (ui/mock/THEME-FORMAT.md, format 2) and is checked again by Mini when it
// is applied. Each fill is moved until every text that can sit on it still reads, so a finish can never cost a theme its readability.
// Pure: no DOM.
import { type Rgb, channels, contrast, luminance, mix, toHex } from "./themeColour";

export const DEPTHS = ["flat", "soft", "lifted"] as const;
export type Depth = (typeof DEPTHS)[number];
/** One mode's colours, with the surfaces Mini derives already filled in. `side2` is the foot of the side bar, `pick` the chosen row. */
export type Surfaced = Readonly<Record<"ground" | "raised" | "raised2" | "desk" | "side" | "wash" | "field" | "hair" | "ink" | "muted" | "faint" | "accent" | "on-accent", string>> & { readonly side2?: string; readonly pick?: string };

/** Just past Mini's 4.5 to 1, so rounding in its own blends never tips a pass into a refusal. */
const READS = 4.6;
/** What Mini lays over a control, black in light and white in dark: a tab under the pointer, a chip under it and then pressed. */
const over = (c: string, dark: boolean, light: number, night: number) => mix(c, dark ? "#ffffff" : "#000000", dark ? night : light); // style-ok: Mini's own washes, to measure text on
const tabHover = (c: string, dark: boolean): string[] => [over(c, dark, 0.035, 0.045)];
const chipStates = (c: string, dark: boolean): string[] => { const hover = over(c, dark, 0.06, 0.085); return [hover, over(hover, dark, 0.065, 0.075)]; };
const ink2 = (t: Surfaced): string => mix(t.ink, t.ground, 0.08);
const holds = (t: Surfaced, c: string): boolean => [t.ink, ink2(t), t.muted, t.faint].every((i) => contrast(i, c) >= READS);
const holdsWashed = (t: Surfaced, c: string, washed: readonly string[]): boolean => holds(t, c) && washed.every((w) => [t.ink, ink2(t), t.muted].every((i) => contrast(i, w) >= READS));

/** `want`, moved towards `home`, a surface the text already reads on, until it holds; undefined when even that surface does not. */
function settle(want: string, home: string, ok: (c: string) => boolean): string | undefined {
  for (let i = 0; i <= 12; i++) { const c = mix(want, home, i / 12); if (ok(c)) return c; }
  return undefined;
}
/** The accent as deep as the surface it tints at night: its colour without its light, so a chosen row is coloured and still reads. */
const deepened = (accent: string, by: string): string => {
  let c = accent;
  for (let i = 1; i <= 20 && luminance(c) > luminance(by) * 2.2 + 0.012; i++) c = toHex(channels(accent).map((n) => n * (1 - i / 22)) as Rgb);
  return c;
};
const alpha = (hex: string, a: number): string => `${hex}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
/** The theme's own dark, for shadows: its ink in light, a deep version of its ground at night. Never plain black. */
const shadeOf = (t: Surfaced, dark: boolean): string => dark ? toHex(channels(t.ground).map((n) => n * 0.25) as Rgb) : t.ink;

/** What a finish adds to one mode's tokens. The same names are given in light and dark, as a pack must. */
export interface FinishTokens { side2: string; pick: string; hover: string; lift: string; fill: string; tile: string; tab?: string; chip?: string; ring: string; edge: string; near: string; far: string }

const STRENGTH: Readonly<Record<Depth, { light: readonly [number, number]; dark: readonly [number, number] }>> = {
  flat: { light: [0.04, 0.14], dark: [0.2, 0.5] }, soft: { light: [0.09, 0.18], dark: [0.4, 0.62] }, lifted: { light: [0.13, 0.26], dark: [0.55, 0.78] },
};

export function finishTokens(t: Surfaced, depth: Depth): FinishTokens {
  const dark = luminance(t.ground) < luminance(t.ink);
  const reads = (c: string) => holds(t, c);
  const settled = (want: string, home: string) => settle(want, home, reads) ?? home;
  const surfaces = [t.ground, t.raised, t.raised2, t.desk, t.side, t.wash, t.field];
  // The edge a menu or a field keeps on every surface: a line that can be seen, no more.
  let edge = t.hair;
  for (let i = 0; i <= 40 && surfaces.some((s) => contrast(edge, s) < 1.16); i++) edge = mix(t.hair, t.ink, i / 40);
  const chip = settle(dark ? mix(t.raised, t.ink, 0.05) : t.raised, t.ground, (c) => holdsWashed(t, c, chipStates(c, dark)));
  const pick = settled(t.pick ?? (dark ? mix(t.raised, deepened(t.accent, t.raised), 0.62) : mix(t.raised, t.accent, 0.18)), t.wash);
  const tab = settle(pick, t.ground, (c) => holdsWashed(t, c, tabHover(c, dark)));
  const shade = shadeOf(t, dark), [near, far] = STRENGTH[depth][dark ? "dark" : "light"];
  return {
    side2: settled(t.side2 ?? (dark ? mix(t.side, shade, 0.4) : mix(t.side, t.ground, 0.55)), t.side),
    pick,
    hover: settled(mix(t.wash, t.accent, 0.04), t.wash),
    lift: settled(dark ? mix(t.raised, t.ink, 0.1) : t.raised, t.raised),
    fill: settled(dark ? mix(t.raised, t.ink, 0.06) : mix(t.raised, t.wash, 0.35), t.raised),
    tile: settled(dark ? mix(t.raised, deepened(t.accent, t.raised), 0.5) : mix(t.raised, t.accent, 0.12), t.raised),
    ...(tab ? { tab } : {}), ...(chip ? { chip } : {}),
    ring: dark ? alpha(t.ink, depth === "flat" ? 0.12 : 0.09) : alpha(t.ink, depth === "flat" ? 0.14 : 0.09),
    edge, near: alpha(shade, near), far: alpha(shade, far),
  };
}

const own = (f: FinishTokens): Record<string, string> => Object.fromEntries(Object.entries(f).map(([k, v]) => [`x-${k}`, v]));

/** Corners from one number: small things less round than large ones, so a button always sits well inside a card. */
export function cornersOf(radius: number): { btn: number; row: number; tile: number; field: number; card: number; pop: number; dialog: number; round: boolean } {
  const r = (n: number) => Math.round(n * radius);
  return { btn: r(9), row: r(9), tile: r(10), field: r(11), card: r(15), pop: r(13), dialog: r(20), round: radius >= 1.25 };
}

/**
 * The parts of a pack that say how controls are drawn: `scales` and `components` (format 2) and the few rules for Mini's own frame.
 * `has` names the two controls Mini washes under the pointer: they are drawn in the theme's way only where their text then still reads.
 */
export function finishLook(radius: number, depth: Depth, has: { chip: boolean; tab: boolean }): { scales: Record<string, unknown>; components: Record<string, unknown>; style: string } {
  const c = cornersOf(radius), ring = { spread: 1, color: "$x-ring" };
  const pill = c.round ? "round" as const : c.btn;
  const card = { flat: [ring], soft: [ring, { y: 3, blur: 14, spread: -4, color: "$x-near" }], lifted: [ring, { y: 14, blur: 34, spread: -14, color: "$x-far" }] }[depth];
  const button = { flat: [ring], soft: [ring, { y: 1, blur: 2, color: "$x-near" }], lifted: [ring, { y: 2, blur: 5, spread: -1, color: "$x-near" }] }[depth];
  return {
    scales: {
      radii: { ctl: pill, btn: c.btn, row: c.row, tile: c.tile, field: c.field, card: c.card, pop: c.pop, dialog: c.dialog },
      // The card's shadow carries the depth's name, so a saved theme says how deep it is.
      shadows: { [depth]: card, button, press: [ring, { y: 3, blur: 10, spread: -2, color: "$x-near" }], chip: [ring], field: [{ spread: 1, color: "$x-edge" }], pop: [{ spread: 1, color: "$x-edge" }, { y: 14, blur: 40, spread: -8, color: "$x-far" }] },
    },
    components: {
      tab: { ...(c.round ? { rest: { shape: "pill" } } : {}), ...(has.tab ? { selected: { fill: "$x-tab" } } : {}) },
      seg: { rest: { fill: "$field", radius: "$ctl" } },
      "seg-thumb": { rest: { fill: "$x-lift", radius: "$ctl", elevation: "$button" } },
      row: { rest: { radius: "$row" }, hover: { fill: "$x-hover" }, selected: { fill: "$x-pick", ink: "$ink", "tile-fill": "$x-lift", "badge-fill": "$x-lift" } },
      tile: { rest: { fill: "$x-fill", radius: "$tile", elevation: "$button" } },
      "tile-accent": { rest: { fill: "$x-tile", elevation: "$button" } },
      badge: { rest: { fill: "$wash", radius: "$ctl" } },
      ...(has.chip ? { chip: { rest: { fill: "$x-chip", radius: "$ctl", elevation: "$chip" } } } : {}),
      button: { rest: { fill: "$x-fill", radius: "$ctl", elevation: "$button" }, hover: { elevation: "$press" } },
      ...(c.round ? { check: { rest: { shape: "circle" } } } : {}),
      field: { rest: { radius: "$field", elevation: "$field" } },
      card: { rest: { fill: "$raised", radius: "$card", elevation: `$${depth}` } },
      group: { rest: { fill: "$raised", radius: "$card", elevation: `$${depth}` } },
      popover: { rest: { fill: "$raised", radius: "$pop", elevation: "$pop" } },
      dialog: { rest: { radius: "$dialog" } },
    },
    style: [
      '[data-part="sidebar"]{background:linear-gradient(180deg,var(--side),var(--x-side2))}',
      `[data-part="app"][data-state~="current"]{background:var(--x-lift);box-shadow:0 0 0 1px var(--x-ring),0 2px 6px -1px var(--x-near);border-radius:${Math.min(14, c.tile)}px}`,
      `[data-part="item"][data-state~="current"]{background:var(--x-pick);box-shadow:0 0 0 1px var(--x-ring);border-radius:${c.row}px}`,
    ].join("\n"),
  };
}

/** The extra tokens as a pack writes them, `x-side2` and the rest. */
export const finishOwn = (t: Surfaced, depth: Depth): Record<string, string> => own(finishTokens(t, depth));
