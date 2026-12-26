// The theme as the canvas draws with it, read from the page. This is the one place the Canvas asks the DOM for a
// computed style: the renderer (render.ts) is handed a Palette and never looks one up.
import { FILLS } from "./model";
import { FILL_TOKENS, INK_TOKENS, type Palette } from "./render";
import { INKS } from "./wordStyle";

/** The theme's colours as the canvas needs them. Read again whenever the theme changes. */
export function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string) => (name ? css.getPropertyValue(name).trim() : "") || "transparent";
  const fills = {} as Palette["fills"], hair = css.getPropertyValue("--hair3").trim(), shadow = css.getPropertyValue("--scrim-picker").trim(), danger = css.getPropertyValue("--danger-ink").trim(), warn = css.getPropertyValue("--warn-wash").trim();
  for (const f of FILLS) fills[f] = { fill: v(FILL_TOKENS[f][0]), stroke: v(FILL_TOKENS[f][1]) };
  // A colour this theme does not have is left out: words in it are then in the plain ink.
  const inks = Object.fromEntries(INKS.map((k) => [k, css.getPropertyValue(INK_TOKENS[k]).trim()])) as NonNullable<Palette["inks"]>;
  // Under Liquid Glass the board itself is see-through (`--ground`), while what has to hide a line needs a colour (`--ground-solid`).
  const stage = v("--ground"), ground = css.getPropertyValue("--ground-solid").trim() || stage;
  return {
    ground, ...(stage === ground ? {} : { stage }), ink: v("--ink"), muted: v("--muted"), accent: v("--accent"), sel: v("--sel"),
    font: css.getPropertyValue("--font").trim() || "system-ui, sans-serif",
    ...(css.getPropertyValue("--mono").trim() ? { mono: css.getPropertyValue("--mono").trim() } : {}),
    fills, inks, peers: Array.from({ length: 8 }, (_, i) => v(`--peer-${i}`)),
    ...(css.colorScheme === "dark" ? { dark: true } : {}),
    // No hair colour in this theme: the grid falls back to the muted ink.
    ...(hair ? { hair } : {}),
    // No soft shade in this theme: stickies and shapes in hand are drawn flat.
    ...(shadow ? { shadow } : {}),
    ...(danger ? { danger } : {}),
    ...(warn ? { warn: { fill: warn, stroke: v("--warn") } } : {}),
  };
}
