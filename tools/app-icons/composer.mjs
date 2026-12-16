// Writes an Icon Composer document (`icon.json` and an `Assets/` folder of SVGs) from an icon's layers.
// The output is plain text and the same on every run, so a check can compare it byte for byte. Compiling the
// document into `Assets.car` needs Apple's tools and happens elsewhere.
import { layerBody } from "./layers.mjs";

/** Icon Composer takes at most four groups. */
export const MAX_GROUPS = 4;

/** The Mini mark sits on a deep midnight tile: top colour, bottom colour. It is the same in light and dark. */
export const MARK_TILE = ["#211742", "#101124"];

/**
 * Roles drawn on the surface of the layer before them. Icon Composer gives every layer its own glass edge, so a
 * mark on another layer's face would show a rim of its own; it is merged into that layer's file instead.
 */
const DRAWN_ON_PREVIOUS = new Set(["detail", "eyes"]);

const CANVAS = 1024;
const SCALE = 12;

/** `#RRGGBB` as Icon Composer writes colours. */
function srgb(hex) {
  const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  return `extended-srgb:${channels.map((v) => v.toFixed(4)).join(",")},1.0000`;
}

/** Joins each layer drawn on a surface into the layer under it. Returns `{ file, role, shapes }` back to front. */
function mergeLayers(layers) {
  const merged = [];
  for (const layer of layers) {
    const shapes = layerBody(layer);
    if (merged.length && DRAWN_ON_PREVIOUS.has(layer.role)) merged.at(-1).shapes.push(shapes);
    else merged.push({ file: layer.file, role: layer.role, shapes: [shapes] });
  }
  return merged;
}

/**
 * Neighbouring layers with the same role move together, so they share a group. Past the fourth group the
 * remaining layers join the front one. Icon Composer lists the front group first, and the front layer first
 * inside each group.
 */
function groupsFor(layers) {
  const sets = [];
  let role = null;
  for (const layer of layers) {
    if (layer.role !== role && sets.length < MAX_GROUPS) sets.push([]);
    role = layer.role;
    sets.at(-1).push(layer);
  }
  return sets.reverse().map((set) => ({
    layers: [...set].reverse().map((layer) => ({
      glass: true,
      "image-name": layer.file,
      name: layer.file.replace(/\.svg$/, ""),
    })),
    shadow: { kind: "neutral", opacity: 0.5 },
    translucency: { enabled: false, value: 0.5 },
  }));
}

/**
 * Maps paths inside the `.icon` folder to their text. `tile` is the two colours of the background fill.
 * The artwork is centred on a 1024-unit canvas at a fixed scale.
 */
export function composerFiles(layers, tile = MARK_TILE) {
  const merged = mergeLayers(layers);
  const fill = { "linear-gradient": tile.map(srgb) };
  const document = {
    "fill-specializations": [{ value: fill }, { appearance: "dark", value: fill }],
    groups: groupsFor(merged),
    "supported-platforms": { circles: ["watchOS"], squares: "shared" },
  };
  const shift = (CANVAS - 64 * SCALE) / 2;
  const files = { "icon.json": `${JSON.stringify(document, null, 2)}\n` };
  for (const { file, shapes } of merged) {
    files[`Assets/${file}`] =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CANVAS} ${CANVAS}">` +
      `<g transform="translate(${shift} ${shift}) scale(${SCALE})">\n${shapes.join("\n")}\n</g></svg>\n`;
  }
  return files;
}
