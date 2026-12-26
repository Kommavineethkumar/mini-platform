// Draws Mini's brand SVGs from the mark's layers: the app icon on its tile in each size form, the one-colour tray
// silhouettes, and the two files the About page stacks. Plain text, the same on every run, so a check can compare it
// byte for byte. The layers are inlined as they are; nothing here redraws them.
import { MARK_TILE } from "./composer.mjs";
import { ROOT_TAG, flatten, layerBody } from "./layers.mjs";

const NS = "http://www.w3.org/2000/svg";

/** The width and height of the flower's petals on the layers' 64 × 64 grid; the flower is centred on (32, 32). */
const FLOWER_WIDTH = 55.8;

/** The two colours of the tray silhouette: black for macOS template images, white for dark panels. */
const TRAY_BLACK = "#000";
const TRAY_WHITE = "#fff";

/**
 * Each tile form of the app icon. `size` is the canvas, `x`/`w`/`rx` the tile, `share` how much of the tile's width
 * the flower spans. `shadow` is the soft shadow under the macOS tile; `rim` a hairline highlight round the tile.
 */
const TILES = {
  "mini-icon.svg": { size: 1024, x: 100, w: 824, rx: 185, share: 0.62, shadow: true, rim: true },
  "mini-icon-flat.svg": { size: 1024, x: 0, w: 1024, rx: 230, share: 0.62, shadow: false, rim: true },
  "mini-icon-small.svg": { size: 1024, x: 0, w: 1024, rx: 210, share: 0.76, shadow: false, rim: true },
  "mini-icon-16.svg": { size: 16, x: 0, w: 16, rx: 3.5, share: 0.76, shadow: false, rim: false },
  "mini-icon-store.svg": { size: 1024, x: 0, w: 1024, rx: 0, share: 0.62, shadow: false, rim: false },
};

/**
 * The tile forms for the Linux icon theme. Icons beside it in GNOME's and KDE's launchers leave clear space round their
 * shape, so the tile does too, and its rim is a full pixel wide: it is what shows the tile's edge on a dark panel. The
 * forms up to 48 are drawn for that many pixels: every edge sits on a pixel, and `eyes` places the left eye (the right
 * one mirrors it) as a block of whole pixels, `[left, top, side]`, because the mark's own round eyes run together there.
 */
const LINUX_TILES = {
  "scalable": { size: 1024, x: 64, w: 896, rx: 200, share: 0.66, rim: 14 },
  "48": { size: 48, x: 3, w: 42, rx: 9.5, share: 0.7, rim: 1, eyes: [18, 21, 4] },
  "32": { size: 32, x: 2, w: 28, rx: 6.5, share: 0.78, rim: 1, eyes: [12, 14, 3] },
  "24": { size: 24, x: 1, w: 22, rx: 5, share: 0.77, rim: 1, eyes: [9, 11, 2] },
  "22": { size: 22, x: 1, w: 20, rx: 4.5, share: 0.77, rim: 1, eyes: [8, 10, 2] },
  "16": { size: 16, x: 0, w: 16, rx: 3.5, share: 0.78, rim: 1, eyes: [5, 7, 2] },
};

const number = (value) => String(Number(value.toFixed(3)));

const isEyes = (layer) => layer.role === "eyes";

/** The shapes of every layer, each in its own group, back to front. */
const stacked = (layers) => layers.map((layer) => `<g>\n${layerBody(layer)}\n</g>`).join("\n");

/** The eyes as two blocks of whole pixels on a `size` px canvas, mirrored about its middle. */
function pixelEyes(size, [left, top, side], fill) {
  const round = { 2: 0, 3: 0.9 }[side] ?? side / 2; // two pixels stay a solid block; rounding would only grey them
  const at = (x) => `<rect x="${x}" y="${top}" width="${side}" height="${side}" rx="${round}" fill="${fill}"/>`;
  return `<g>\n${at(left)}\n${at(size - left - side)}\n</g>`;
}

/** The flower at `share` of `w`, centred on `centre`; `eyes` swaps the mark's eyes for whole pixels (LINUX_TILES). */
function flowerSvg(layers, { size, w, share, eyes }, centre) {
  const scale = (share * w) / FLOWER_WIDTH;
  const drawn = eyes ? layers.filter((layer) => !isEyes(layer)) : layers;
  const flower = `<g transform="translate(${number(centre)} ${number(centre)}) scale(${number(scale)}) translate(-32 -32)">\n${stacked(drawn)}\n</g>`;
  return eyes ? `${flower}\n${pixelEyes(size, eyes, MARK_TILE[0])}` : flower;
}

/** One tile with the flower centred on it. */
function tileSvg(layers, { size, x, w, rx, share, shadow, rim }) {
  const centre = x + w / 2;
  const defs =
    `<linearGradient id="mini-tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${MARK_TILE[0]}"/><stop offset="1" stop-color="${MARK_TILE[1]}"/></linearGradient>` +
    (rim
      ? '<linearGradient id="mini-rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".5" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#fff" stop-opacity=".13"/></linearGradient>'
      : "");
  const under = shadow
    ? '<filter id="mini-shadow" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="14"/></filter>' +
      `<rect x="${x}" y="${x + 12}" width="${w}" height="${w}" rx="${rx}" fill="#000" opacity=".38" filter="url(#mini-shadow)"/>`
    : "";
  const rimLine = rim
    ? `<rect x="${x + 3}" y="${x + 3}" width="${w - 6}" height="${w - 6}" rx="${Math.max(rx - 3, 0)}" fill="none" stroke="url(#mini-rim)" stroke-width="6"/>`
    : "";
  const flower = flowerSvg(layers, { size, w, share }, centre);
  const body = `<rect x="${x}" y="${x}" width="${w}" height="${w}" rx="${rx}" fill="url(#mini-tile)"/>${rimLine}`;
  return (
    `<svg xmlns="${NS}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><title>Mini</title>` +
    `<defs>${defs}</defs>${under}\n${body}\n${flower}\n</svg>\n`
  );
}

/** One tile of LINUX_TILES. */
function linuxTileSvg(layers, tile) {
  const { size, x, w, rx, rim } = tile;
  const stop = (offset, colour, opacity) => `<stop offset="${offset}" stop-color="${colour}"${opacity ? ` stop-opacity="${opacity}"` : ""}/>`;
  const down = (id, stops) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.join("")}</linearGradient>`;
  const defs = down("mini-tile", [stop(0, MARK_TILE[0]), stop(1, MARK_TILE[1])]) + down("mini-rim", [stop(0, "#fff", ".22"), stop(1, "#fff", ".12")]);
  const side = w - rim;
  return (
    `<svg xmlns="${NS}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><title>Mini</title><defs>${defs}</defs>\n` +
    `<rect x="${x}" y="${x}" width="${w}" height="${w}" rx="${rx}" fill="url(#mini-tile)"/>` +
    `<rect x="${x + rim / 2}" y="${x + rim / 2}" width="${side}" height="${side}" rx="${rx - rim / 2}" fill="none" stroke="url(#mini-rim)" stroke-width="${rim}"/>\n` +
    `${flowerSvg(layers, tile, size / 2)}\n</svg>\n`
  );
}

/**
 * The coloured tray icon for Linux panels, drawn for 22 px: the flower with no tile, because a dark tile vanishes in a
 * dark panel and leaves a small flower. The thin dark line round the petals keeps them clear of a light panel.
 */
function traySvg(layers) {
  const tray = { size: 22, w: 22, share: 0.9, eyes: [8, 10, 2] };
  const scale = number((tray.share * tray.w) / FLOWER_WIDTH);
  const petals = layers.filter((layer) => !isEyes(layer)).map((layer) => layerBody(layer).replace(/<defs>[\s\S]*?<\/defs>\n?/g, "").replace(/ fill="[^"]*"/g, "")).join("\n");
  return (
    `<svg xmlns="${NS}" viewBox="0 0 22 22" width="22" height="22"><title>Mini</title>\n` +
    `<g transform="translate(11 11) scale(${scale}) translate(-32 -32)" fill="${MARK_TILE[0]}" stroke="${MARK_TILE[0]}" stroke-width="4" opacity=".55">\n${petals}\n</g>\n` +
    `${flowerSvg(layers, tray, 11)}\n</svg>\n`
  );
}

/** One circle as a closed path, so it can be a hole in an even-odd outline. */
function circlePath(tag) {
  const [cx, cy, r] = ["cx", "cy", "r"].map((name) => Number(new RegExp(` ${name}="([^"]+)"`).exec(tag)?.[1]));
  if (!tag.startsWith("<circle ") || ![cx, cy, r].every(Number.isFinite)) {
    throw new Error(`The eyes must be circles to be cut out of the silhouette: ${tag}`);
  }
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
}

const eyeHoles = (layers) =>
  layers
    .filter(isEyes)
    .flatMap((layer) => layerBody(layer).replace(/<defs>[\s\S]*?<\/defs>\n?/g, "").match(/<[a-z][^>]*>/g) ?? [])
    .map(circlePath)
    .join("");

/** The symbolic icon's eyes: two 2 px blocks on its 16 px grid (4 units a pixel), where round ones blur to grey. */
const SYMBOLIC_INK = "#2e3436"; // what GNOME and KDE expect before they recolour the icon
const SYMBOLIC_EYES = "M20 28h8v8h-8ZM36 28h8v8h-8Z";

/**
 * The flower as one colour with the eyes cut out, no tile. The eyes are holes in a clip path, not a mask: a desktop
 * that recolours a one-colour icon repaints every fill, which blanks a mask and leaves a clip path as it was.
 */
function silhouetteSvg(layers, colour, holes = eyeHoles(layers), side = 1024) {
  const outline = layers
    .filter((layer) => !isEyes(layer))
    .map((layer) => layerBody(layer).replace(/<defs>[\s\S]*?<\/defs>\n?/g, "").replace(/ fill="[^"]*"/g, ""))
    .join("\n");
  return (
    `<svg xmlns="${NS}" viewBox="0 0 64 64" width="${side}" height="${side}"><title>Mini</title>\n` +
    `<defs><clipPath id="mini-eyes"><path clip-rule="evenodd" d="M0 0H64V64H0Z${holes}"/></clipPath></defs>\n` +
    `<g fill="${colour}" clip-path="url(#mini-eyes)">\n${outline}\n</g>\n</svg>\n`
  );
}

/** A free-standing part of the flower, on the layers' own grid, with a title. */
const partSvg = (layers, title) => flatten(layers).replace(ROOT_TAG, `${ROOT_TAG}<title>${title}</title>`);

/** Where the About page's two files live. */
export const MARK_FACE = "ui/shell/src/pages/settings/miniMarkFace.svg";
export const MARK_EYES = "ui/shell/src/pages/settings/miniMarkEyes.svg";

/** Maps repo-relative paths to the brand SVGs for one set of mark layers. */
export function brandSvgs(layers) {
  const files = {};
  for (const [name, tile] of Object.entries(TILES)) files[`assets/brand/${name}`] = tileSvg(layers, tile);
  for (const [name, tile] of Object.entries(LINUX_TILES)) files[`assets/brand/linux/mini-${name}.svg`] = linuxTileSvg(layers, tile);
  files["assets/brand/linux/mini-symbolic.svg"] = silhouetteSvg(layers, SYMBOLIC_INK, SYMBOLIC_EYES, 16);
  files["assets/brand/linux/mini-tray.svg"] = traySvg(layers);
  files["assets/brand/mini-tray-template.svg"] = silhouetteSvg(layers, TRAY_BLACK);
  files["assets/brand/mini-tray-white.svg"] = silhouetteSvg(layers, TRAY_WHITE);
  files[MARK_FACE] = partSvg(layers.filter((layer) => !isEyes(layer)), "Mini");
  files[MARK_EYES] = partSvg(layers.filter(isEyes), "Mini, eyes");
  return files;
}
