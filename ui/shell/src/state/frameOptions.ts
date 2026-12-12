// Frames and what a pack may tune on them (state/themePack.ts reads them). A frame is a named way the shell draws around
// its pages; a pack only names one and gives numbers or choices from the frame's own table. Nothing here is CSS or script:
// every option is checked by type and range, and written out as a `--fo-*` px value or a `data-fo-*` mark.
// Leaf module: themePack.ts imports it, never the reverse.

export const PACK_FRAMES = ["classic", "lamp", "ruler", "leaf", "wall", "poster", "island", "dial", "sheet", "tint"] as const;
export type PackFrame = (typeof PACK_FRAMES)[number];

/** Which field of the page a frame reads from: the pane, the focused app, or none (the classic shell). */
export const FRAME_FIELD: Record<PackFrame, "pane" | "focused" | "none"> = {
  classic: "none", lamp: "pane", ruler: "pane", leaf: "pane", wall: "pane", poster: "pane",
  island: "focused", dial: "pane", sheet: "focused", tint: "pane",
};

export type OptionSpec =
  | { kind: "px"; min: number; max: number; def: number }
  | { kind: "choice"; values: readonly string[]; def: string }
  | { kind: "bool"; def: boolean };
export type FrameOptions = Readonly<Record<string, number | string | boolean>>;

/** The options each frame has. Every frame starts with none; a frame's own task adds its table here. */
export const FRAME_OPTIONS: Record<PackFrame, Readonly<Record<string, OptionSpec>>> = {
  classic: {},
  // The lamp's halo in the dark (the mock's --glow); off leaves the bare line.
  lamp: { glow: { kind: "bool", def: true } },
  // The ruler's closed width (the stage's left edge) and its open width (it opens over the page).
  ruler: { width: { kind: "px", min: 48, max: 72, def: 56 }, open: { kind: "px", min: 240, max: 360, def: 300 } },
  // The leaf's width; it pushes the stage. The narrow drawer keeps the mock's own width.
  leaf: { width: { kind: "px", min: 200, max: 280, def: 236 } },
  // The wall's width; the paper starts where it ends. The narrow rail keeps the mock's own width.
  wall: { width: { kind: "px", min: 240, max: 300, def: 272 } },
  poster: {},
  // The island's and the tag's glass (the mock's translucent fill and blur); off draws them on --raised with a hairline.
  island: { glass: { kind: "bool", def: true } },
  // Which bottom corner the dial's hub sits in; the arcs and the card mirror with it.
  dial: { corner: { kind: "choice", values: ["bottom-left", "bottom-right"], def: "bottom-left" } },
  // Where the sheet's bar sits at the start, and the mock's grain over the window; a person can drag the bar to the other edge.
  sheet: { dock: { kind: "choice", values: ["bottom", "top"], def: "bottom" }, grain: { kind: "bool", def: true } },
  // The mock's tint: the three soft colours and the desk behind the window. The accent stays the pack's own.
  tint: { preset: { kind: "choice", values: ["lilac", "peach", "mint", "sky", "graphite"], def: "lilac" } },
};

type Parsed = { ok: true; options: FrameOptions } | { ok: false; errors: string[] };

/** Read a pack's `frameOptions` for its frame: unknown names and wrong types are errors, a px value is clamped, a missing one takes its default. */
export function parseFrameOptions(frame: PackFrame, raw: unknown): Parsed {
  const specs = FRAME_OPTIONS[frame];
  if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw))) return { ok: false, errors: ["frameOptions must be an object"] };
  const given = (raw ?? {}) as Record<string, unknown>;
  const errors: string[] = [];
  const options: Record<string, number | string | boolean> = {};
  for (const k of Object.keys(given)) if (!Object.hasOwn(specs, k)) errors.push(`frameOptions.${k} is not an option of the ${frame} frame`);
  for (const [name, spec] of Object.entries(specs)) {
    const v = given[name];
    if (v === undefined) { options[name] = spec.def; continue; }
    if (spec.kind === "px") {
      if (typeof v !== "number" || !Number.isFinite(v)) errors.push(`frameOptions.${name} must be a number`);
      else options[name] = Math.min(spec.max, Math.max(spec.min, v));
    } else if (spec.kind === "choice") {
      if (typeof v === "string" && spec.values.includes(v)) options[name] = v;
      else errors.push(`frameOptions.${name} must be one of ${spec.values.join(", ")}`);
    } else if (typeof v === "boolean") options[name] = v;
    else errors.push(`frameOptions.${name} must be true or false`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, options };
}

/** The px options as custom properties without the leading dashes: `{ "fo-gap": "12px" }`. */
export function frameOptionCss(options: FrameOptions, specs: Readonly<Record<string, OptionSpec>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, spec] of Object.entries(specs)) if (spec.kind === "px" && typeof options[name] === "number") out[`fo-${name}`] = `${options[name]}px`;
  return out;
}

/** The choice and bool options as root attributes: `{ "data-fo-edge": "bottom" }`. */
export function frameOptionAttrs(options: FrameOptions, specs: Readonly<Record<string, OptionSpec>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, spec] of Object.entries(specs)) if (spec.kind !== "px" && options[name] !== undefined) out[`data-fo-${name}`] = String(options[name]);
  return out;
}
