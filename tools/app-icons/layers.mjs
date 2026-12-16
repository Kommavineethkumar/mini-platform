// Reads an icon's layer files, checks them against the family rules, and flattens them into one SVG.
//
// A layer is a file named `N-role.svg`, numbered from 1 with no gaps, back to front. The flat icon is the layers
// stacked in that order, each in its own <g>, under one root and the app's name as the <title>.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const ROOT_TAG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">';

/** The most bytes one layer file may hold. Layers are small shapes; a larger file is a traced picture. */
export const MAX_LAYER_BYTES = 4096;

/** The roles an app icon's layers may play. The Mini mark names its parts freely. */
export const APP_ROLES = ["back", "body", "detail", "accent"];

/** The colour only the Mini mark and the Agent app may use. */
export const ORANGE = "#FC9E3D";

/** What an app icon must satisfy, and what the Mini mark may do instead. */
export const APP_RULES = { least: 1, most: 6, roles: APP_ROLES, needsBody: true, orange: false };
export const MARK_RULES = { least: 1, most: 12, roles: null, needsBody: false, orange: true };

// A second layer with the same role may end its role in 2 (3-body2.svg).
const LAYER_NAME = /^(\d+)-([a-z]+?)2?\.svg$/;
const COLOUR_ATTRS = new Set(["fill", "stroke", "stop-color", "flood-color", "lighting-color", "color"]);
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const LOCAL_URL = /^url\(#[\w-]+\)$/;
const NOT_ALLOWED = new Set(["filter", "text", "tspan", "textPath", "script", "image", "foreignObject", "style", "svg"]);
const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;
const ATTRIBUTE = /([\w:-]+)="([^"]*)"/g;

/**
 * Lists the layer files in `dir`, back to front. Files that do not follow the naming rule are kept (with a null
 * number) so the check can name them; `icon.svg`, the flat output, is not a layer.
 */
export function readLayers(dir) {
  const layers = readdirSync(dir)
    .filter((file) => file.endsWith(".svg") && file !== "icon.svg")
    .map((file) => {
      const match = LAYER_NAME.exec(file);
      return {
        file,
        number: match ? Number(match[1]) : null,
        role: match ? match[2] : null,
        svg: readFileSync(join(dir, file), "utf8"),
      };
    });
  return layers.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || a.file.localeCompare(b.file));
}

/** Splits a layer file into its optional title and the shapes between the root tag and `</svg>`. */
function parts(svg) {
  let inner = svg.startsWith(ROOT_TAG) ? svg.slice(ROOT_TAG.length) : svg.replace(/^[\s\S]*?<svg[^>]*>/, "");
  inner = inner.replace(/<\/svg>\s*$/, "");
  const title = /^<title>([^<]*)<\/title>/.exec(inner);
  if (title) inner = inner.slice(title[0].length);
  return { title: title?.[1] ?? null, body: inner.replace(/^\n/, "").replace(/\n$/, "") };
}

/** The shapes of one layer, without the root, the title or the closing tag. */
export const layerBody = (layer) => parts(layer.svg).body;

/**
 * Returns one SVG with each layer's shapes in a <g>, first layer at the back. The first layer's title, minus its
 * ", layer 1" ending, becomes the icon's title.
 */
export function flatten(layers) {
  const first = parts(layers[0].svg).title;
  const title = first === null ? "" : `<title>${first.replace(/, layer \d+$/, "")}</title>`;
  const groups = layers.map((layer) => `<g>\n${parts(layer.svg).body}\n</g>\n`);
  return `${ROOT_TAG}${title}\n${groups.join("")}</svg>\n`;
}

/** Problems with the layer file names and how many layers there are. */
function checkSet(label, layers, rules) {
  const problems = [];
  const numbered = [];
  for (const layer of layers) {
    const where = `${label}/${layer.file}`;
    if (layer.number === null) {
      problems.push(`${where}: the name must be N-role.svg, such as 2-body.svg (a second layer of a role may be 3-body2.svg)`);
    } else if (rules.roles && !rules.roles.includes(layer.role)) {
      problems.push(`${where}: the role "${layer.role}" is not one of ${rules.roles.join(", ")}`);
    } else numbered.push(layer);
  }
  numbered.forEach((layer, index) => {
    if (layer.number !== index + 1) {
      problems.push(`${label}/${layer.file}: the layers must be numbered from 1 with no gaps (expected ${index + 1})`);
    }
  });
  if (layers.length < rules.least || layers.length > rules.most) {
    const range = rules.least === rules.most ? `${rules.least}` : `${rules.least} to ${rules.most}`;
    problems.push(`${label}: ${layers.length} layers; an icon here has ${range} layers`);
  }
  if (rules.needsBody && !layers.some((layer) => layer.role === "body")) {
    problems.push(`${label}: a body layer (N-body.svg) is required`);
  }
  return problems;
}

/** Problems inside one layer file. Pushes each as "<file>: <rule>" and records the ids it defines or uses. */
function checkFile(where, layer, rules, ids, refs) {
  const problems = [];
  const say = (text) => problems.push(`${where}: ${text}`);
  const { svg } = layer;
  if (Buffer.byteLength(svg) > MAX_LAYER_BYTES) say(`the file is over the ${MAX_LAYER_BYTES}-byte size cap`);

  const root = /^<svg\b[^>]*>/.exec(svg);
  if (!root) {
    say("the file must start with an <svg> root element");
    return problems;
  }
  if (!/\sviewBox="0 0 64 64"/.test(root[0])) say('viewBox must be "0 0 64 64"');
  else if (root[0] !== ROOT_TAG) say(`the root element must be exactly ${ROOT_TAG}`);
  if (!svg.trimEnd().endsWith("</svg>")) say("the file must end with </svg>");

  // Everything between the root and the closing tag, with the one allowed <title> taken out.
  const rest = svg
    .slice(root[0].length)
    .replace(/<\/svg>\s*$/, "")
    .replace(/<title>[^<]*<\/title>/, "");
  const leftover = rest.replace(TAG, "");
  if (leftover.trim()) say(`markup this check cannot read: "${leftover.trim().slice(0, 30)}"`);

  for (const [, closing, name, attributes] of rest.matchAll(TAG)) {
    if (closing) continue;
    const element = name.replace(/^svg:/, "");
    if (NOT_ALLOWED.has(element) || /^fe[A-Z]/.test(element)) {
      say(`<${element}> is not allowed (no filter, text, script, image, foreignObject or style)`);
    }
    for (const [, key, value] of attributes.matchAll(ATTRIBUTE)) {
      if (key === "style" || key === "class") say(`${key} attributes are not allowed; use plain attributes`);
      else if (key === "id") {
        if (ids.has(value)) say(`the id "${value}" is used twice in this icon; ids must be unique`);
        ids.add(value);
      } else if (key === "href" || key === "xlink:href") {
        if (!value.startsWith("#")) say(`${key} "${value}" links outside the file`);
        else refs.add(value.slice(1));
      } else if (COLOUR_ATTRS.has(key)) {
        if (LOCAL_URL.test(value) && key !== "stop-color") refs.add(value.slice(5, -1));
        else if (/url\s*\(/i.test(value)) say(`${key} "${value}" links outside the file`);
        else if (value !== "none" && !HEX.test(value)) say(`${key} "${value}" must be a hex colour such as #1D589A`);
        else if (!rules.orange && value.toUpperCase() === ORANGE) {
          say(`${ORANGE} is orange, which only the Mini mark and the Agent app may use`);
        }
      } else if (/url\s*\(/i.test(value)) {
        if (LOCAL_URL.test(value)) refs.add(value.slice(5, -1));
        else say(`${key} "${value}" links outside the file`);
      } else if (/:\/\//.test(value)) say(`${key} "${value}" links outside the file`);
    }
  }
  return problems;
}

/**
 * Checks one icon's layers and returns one plain sentence per problem, each starting with the file it is about.
 * `label` is the icon's folder as shown to people; `rules` is APP_RULES or MARK_RULES, with `orange` set when the
 * icon may use the reserved colour.
 */
export function checkLayers(label, layers, rules) {
  const problems = checkSet(label, layers, rules);
  const ids = new Set();
  const refs = new Set();
  for (const layer of layers) problems.push(...checkFile(`${label}/${layer.file}`, layer, rules, ids, refs));
  for (const ref of refs) {
    if (!ids.has(ref)) problems.push(`${label}: something points at the id "${ref}", which no layer defines`);
  }
  return problems;
}
