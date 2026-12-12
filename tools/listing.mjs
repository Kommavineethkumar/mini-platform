// The rules for a package's `listing/` folder (screenshots and listing.json), shared by the packer and its tests.
// Spec: docs/design/app-kinds.md § 5.2 (AK5, D30). The Rust twin is crates/mini-host/src/listing.rs (also run at install);
// both pass sdk/js/contract/listing.cases.json, so they cannot drift.

export const MAX_SCREENSHOTS = 6;
export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
export const MAX_LISTING_JSON_BYTES = 32 * 1024;
export const MAX_LISTING_BYTES = 12 * 1024 * 1024;
export const MAX_SIDE = 4096;
export const SUMMARY_MAX = 140;
export const KEYWORDS_MAX = 8;
export const KEYWORD_LEN = 32;
export const ALT_MAX = 200;
export const SURFACE_MAX = 40;
export const WHATS_NEW_MAX = 600;
export const NEEDS_MAX = 8;
export const NEED_LEN = 64;
export const URL_MAX = 200;
export const HEAD_BYTES = 32;

const mb = (n) => `${(n / (1024 * 1024)).toFixed(1)} MB`;
const nameOk = (name) => /^[a-z0-9][a-z0-9._-]*$/.test(name) && name.length <= 64;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngSize(head) {
  if (head.length < 24 || PNG_SIG.some((b, i) => head[i] !== b)) return null;
  if (String.fromCharCode(...head.slice(12, 16)) !== "IHDR") return null;
  const be = (o) => ((head[o] << 24) | (head[o + 1] << 16) | (head[o + 2] << 8) | head[o + 3]) >>> 0;
  return [be(16), be(20)];
}
const isWebp = (head) => head.length >= 12 && String.fromCharCode(...head.slice(0, 4)) === "RIFF" && String.fromCharCode(...head.slice(8, 12)) === "WEBP";

const chars = (s) => [...s].length;
function textField(v, key, max, what) {
  const x = v[key];
  if (x === undefined || x === null) return undefined;
  if (typeof x !== "string") throw new Error(`listing.json: ${what} must be text.`);
  if (chars(x) > max) throw new Error(`listing.json: ${what} is ${chars(x)} characters; the most is ${max}.`);
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(x)) throw new Error(`listing.json: ${what} has a control character.`);
  return x;
}

/**
 * Check the files a package holds under `listing/`.
 * @param {{path: string, size: number, head: Uint8Array|number[], body?: Uint8Array}[]} all  every file of the package (others are ignored)
 * @returns {null | {summary: string, keywords: string[], homepage?: string, support?: string, license?: string, screenshots: {file: string, alt: string, surface?: string}[], whatsNew?: string, needs?: string[]}}
 *   null when there is no listing. Throws Error with one plain sentence otherwise.
 */
export function checkListing(all) {
  const files = all.filter((f) => f.path.startsWith("listing/"));
  if (!files.length) return null;
  const shots = [];
  let json;
  let total = 0;
  for (const f of files) {
    total += f.size;
    const rest = f.path.slice("listing/".length);
    if (rest === "listing.json") json = f;
    else if (rest.startsWith("screenshots/") && !rest.slice("screenshots/".length).includes("/")) {
      const name = rest.slice("screenshots/".length);
      if (!(name.endsWith(".png") || name.endsWith(".webp"))) throw new Error(`${f.path} is not a PNG or WebP image. Screenshots must be .png or .webp.`);
      if (!nameOk(name)) throw new Error(`${f.path} has an unusual name. Use lowercase letters, digits, dots, dashes and underscores.`);
      shots.push(f);
    } else throw new Error(`${f.path} does not belong in listing/. It may hold listing.json and a screenshots/ folder only.`);
  }
  if (total > MAX_LISTING_BYTES) throw new Error(`listing/ is ${mb(total)}; the most is ${mb(MAX_LISTING_BYTES)}.`);
  if (shots.length > MAX_SCREENSHOTS) throw new Error(`listing/ has ${shots.length} screenshots; the most is ${MAX_SCREENSHOTS}.`);
  for (const f of shots) {
    if (f.size > MAX_SCREENSHOT_BYTES) throw new Error(`${f.path} is ${mb(f.size)}. Each screenshot can be ${mb(MAX_SCREENSHOT_BYTES).replace(".0", "")} at most.`);
    const head = Array.from(f.head);
    if (f.path.endsWith(".png")) {
      const s = pngSize(head);
      if (!s) throw new Error(`${f.path} is not a PNG image.`);
      const [w, h] = s;
      if (w === 0 || h === 0) throw new Error(`${f.path} has no pixels.`);
      if (w > MAX_SIDE || h > MAX_SIDE) throw new Error(`${f.path} is ${w} by ${h} pixels; the most is ${MAX_SIDE} on a side.`);
    } else if (!isWebp(head)) throw new Error(`${f.path} is not a WebP image.`);
  }
  const out = { summary: "", keywords: [], screenshots: [] };
  if (!json) {
    if (shots.length) throw new Error("Screenshots need alt text. Add listing/listing.json with an alt for each one.");
    return out;
  }
  if (json.size > MAX_LISTING_JSON_BYTES) throw new Error(`listing/listing.json is ${json.size} bytes; the most is ${MAX_LISTING_JSON_BYTES}.`);
  if (!json.body) throw new Error("listing/listing.json could not be read.");
  let v;
  try { v = JSON.parse(new TextDecoder().decode(json.body)); } catch (e) { throw new Error(`listing/listing.json is not valid JSON: ${e.message}.`); }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("listing/listing.json must be a JSON object.");
  out.summary = textField(v, "summary", SUMMARY_MAX, "summary") ?? "";
  for (const k of ["homepage", "support"]) { const x = textField(v, k, URL_MAX, k); if (x !== undefined) out[k] = x; }
  const lic = textField(v, "license", 64, "license"); if (lic !== undefined) out.license = lic;
  const wn = textField(v, "whatsNew", WHATS_NEW_MAX, "whatsNew"); if (wn !== undefined) out.whatsNew = wn;
  if (v.needs !== undefined && v.needs !== null) {
    if (!Array.isArray(v.needs)) throw new Error("listing.json: needs must be a list.");
    if (v.needs.length > NEEDS_MAX) throw new Error(`listing.json: ${v.needs.length} needs; the most is ${NEEDS_MAX}.`);
    out.needs = [];
    for (const n of v.needs) {
      if (typeof n !== "string") throw new Error("listing.json: each need must be text.");
      if (n.length > NEED_LEN || !/^[a-z0-9][a-z0-9._+-]*$/.test(n)) throw new Error(`listing.json: a need must be a program name in lower case (such as python3), not ${JSON.stringify(n)}.`);
      if (out.needs.includes(n)) throw new Error(`listing.json: ${n} is listed twice in needs.`);
      out.needs.push(n);
    }
  }
  if (v.keywords !== undefined && v.keywords !== null) {
    if (!Array.isArray(v.keywords)) throw new Error("listing.json: keywords must be a list.");
    if (v.keywords.length > KEYWORDS_MAX) throw new Error(`listing.json: ${v.keywords.length} keywords; the most is ${KEYWORDS_MAX}.`);
    for (const k of v.keywords) {
      if (typeof k !== "string") throw new Error("listing.json: each keyword must be text.");
      if (!k || chars(k) > KEYWORD_LEN) throw new Error(`listing.json: a keyword must be 1 to ${KEYWORD_LEN} characters.`);
      out.keywords.push(k);
    }
  }
  const listed = v.screenshots ?? [];
  if (!Array.isArray(listed)) throw new Error("listing.json: screenshots must be a list.");
  if (listed.length > MAX_SCREENSHOTS) throw new Error(`listing.json lists ${listed.length} screenshots; the most is ${MAX_SCREENSHOTS}.`);
  for (const s of listed) {
    const file = s?.file;
    if (typeof file !== "string") throw new Error("listing.json: each screenshot needs a file.");
    const alt = typeof s.alt === "string" ? s.alt.trim() : "";
    if (!alt) throw new Error(`listing.json: the screenshot ${file} needs alt text.`);
    if (chars(alt) > ALT_MAX) throw new Error(`listing.json: the alt text of ${file} is longer than ${ALT_MAX} characters.`);
    const surface = textField(s, "surface", SURFACE_MAX, "surface");
    if (!shots.some((f) => f.path === `listing/${file}`)) throw new Error(`listing.json lists ${file}, but listing/${file} is not in the package.`);
    if (out.screenshots.some((x) => x.file === file)) throw new Error(`listing.json lists ${file} twice.`);
    out.screenshots.push(surface === undefined ? { file, alt } : { file, alt, surface });
  }
  for (const f of shots) {
    const rel = f.path.slice("listing/".length);
    if (!out.screenshots.some((s) => s.file === rel)) throw new Error(`${f.path} has no alt text in listing.json. List it there.`);
  }
  return out;
}

/** Top section of a CHANGELOG.md: the text under the first `## ` heading, up to the next one. */
export function changelogTop(text) {
  const lines = text.split("\n");
  const i = lines.findIndex((l) => l.startsWith("## "));
  if (i < 0) return undefined;
  const rest = lines.slice(i + 1);
  const j = rest.findIndex((l) => l.startsWith("## "));
  const body = (j < 0 ? rest : rest.slice(0, j)).join("\n").trim();
  return body ? [...body].slice(0, WHATS_NEW_MAX).join("") : undefined;
}

/** Facts about a file from its bytes, for `checkListing`. */
export function describe(path, bytes) {
  const f = { path, size: bytes.length, head: bytes.slice(0, HEAD_BYTES) };
  if (path === "listing/listing.json" && bytes.length <= MAX_LISTING_JSON_BYTES) f.body = bytes;
  return f;
}

/** Build the same stand-in bytes the Rust test builds from a fixture file spec (see listing.cases.json). */
export function synth(spec) {
  const enc = new TextEncoder();
  const kind = spec.kind ?? "bytes";
  const size = spec.size ?? 0;
  const pad = (b, n) => { const o = new Uint8Array(Math.max(n, b.length)); o.set(b); return o; };
  if (kind === "png") {
    const b = new Uint8Array(33);
    b.set(PNG_SIG, 0); b.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
    new DataView(b.buffer).setUint32(16, spec.w ?? 16); new DataView(b.buffer).setUint32(20, spec.h ?? 16);
    return pad(b, size);
  }
  if (kind === "webp") return pad(enc.encode("RIFF\0\0\0\0WEBPVP8 "), Math.max(size, 32));
  if (kind === "json") return enc.encode(JSON.stringify(spec.json));
  if (kind === "text") return pad(enc.encode(spec.text ?? "hello"), size);
  return new Uint8Array(size);
}
