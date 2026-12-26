// Tests for the Jelly icon tool: one test per layer rule, the flatten, the Icon Composer document, and the
// committed files. Each rule test builds a tiny icon in a temp folder.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { APPLE_CAR, APPLE_ICNS, APPLE_RECORD } from "./apple.mjs";
import { BRAND_DOCUMENT, MARK_DIR, HOST_LIST, PACK_DIR, REPO, brandFiles, brandSvgFiles, build, check } from "./build.mjs";
import { composerFiles } from "./composer.mjs";
import { APP_RULES, checkLayers, flatten, readLayers } from "./layers.mjs";
import { ramp, toneProblems } from "./ramp.mjs";

const CLI = fileURLToPath(new URL("./build.mjs", import.meta.url));
const ROOT_TAG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">';
const APP = "dev.example.demo";

const layer = (shapes, title = "") => `${ROOT_TAG}${title}\n${shapes}\n</svg>\n`;
const SQUARE = '<rect x="8" y="8" width="48" height="48" fill="#1D589A"/>';
const GOOD = { "1-back.svg": layer(SQUARE), "2-body.svg": layer('<circle cx="32" cy="32" r="20" fill="#42BDFF"/>') };

const temps = [];
/** A temp repository holding one app's layer files (and nothing else). */
function appRoot(files = GOOD, id = APP) {
  const root = mkdtempSync(join(tmpdir(), "app-icons-"));
  temps.push(root);
  const dir = join(root, PACK_DIR, id);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return root;
}
const problemsFor = (files, id) => build(appRoot(files, id)).problems;
const refusal = (files, pattern, id) => {
  const problems = problemsFor(files, id);
  assert.ok(problems.some((p) => pattern.test(p)), `expected ${pattern}, got:\n${problems.join("\n")}`);
  return problems;
};
const withLayer = (name, text) => ({ ...GOOD, [name]: text });

test.after(() => {
  for (const root of temps) rmSync(root, { recursive: true, force: true });
});

test("a clean layer set has no problems", () => {
  assert.deepEqual(problemsFor(GOOD), []);
});

test("a layer whose viewBox is not 0 0 64 64 is refused", () => {
  const svg = layer(SQUARE).replace('viewBox="0 0 64 64"', 'viewBox="0 0 24 24"');
  const problems = refusal(withLayer("1-back.svg", svg), /viewBox must be "0 0 64 64"/);
  assert.match(problems[0], /1-back\.svg/);
});

test("a colour that is not hex is refused, and the message names the file", () => {
  for (const colour of ["hsl(210 80% 40%)", "rgb(1,2,3)", "red", "currentColor"]) {
    const svg = layer(`<rect width="8" height="8" fill="${colour}"/>`);
    const problems = refusal(withLayer("1-back.svg", svg), /must be a hex colour/);
    assert.match(problems[0], /1-back\.svg/);
  }
});

test("a filter, text, script, image, foreignObject or style is refused", () => {
  const banned = {
    filter: '<filter id="f"><feGaussianBlur stdDeviation="2"/></filter>',
    text: '<text x="4" y="4">Hi</text>',
    script: "<script></script>",
    image: '<image width="8" height="8"/>',
    foreignObject: "<foreignObject></foreignObject>",
    style: "<style></style>",
  };
  for (const [name, markup] of Object.entries(banned)) {
    refusal(withLayer("1-back.svg", layer(`${SQUARE}${markup}`)), new RegExp(`<${name}> is not allowed`));
  }
});

test("a style or class attribute is refused", () => {
  refusal(withLayer("1-back.svg", layer('<rect width="8" height="8" style="fill:#000"/>')), /style attributes are not allowed/);
  refusal(withLayer("1-back.svg", layer('<rect width="8" height="8" class="a"/>')), /class attributes are not allowed/);
});

test("a link to something outside the file is refused", () => {
  refusal(withLayer("1-back.svg", layer('<use href="https://example.com/a.svg#x"/>')), /links outside the file/);
  refusal(withLayer("1-back.svg", layer('<rect width="8" height="8" fill="url(https://example.com/g)"/>')), /links outside the file/);
});

test("the same id in two layers is refused", () => {
  const gradient = (id) =>
    layer(
      `<defs><linearGradient id="${id}"><stop offset="0" stop-color="#42BDFF"/></linearGradient></defs><rect width="8" height="8" fill="url(#${id})"/>`,
    );
  const files = { "1-back.svg": gradient("shared"), "2-body.svg": gradient("shared") };
  refusal(files, /the id "shared" is used twice/);
  assert.deepEqual(problemsFor({ "1-back.svg": gradient("a"), "2-body.svg": gradient("b") }), []);
});

test("a layer file over the size cap is refused", () => {
  const big = layer(`<path d="M0 0${" L1 1".repeat(1500)}" fill="#1D589A"/>`);
  refusal(withLayer("1-back.svg", big), /size cap/);
});

test("an app has one to six layers and the mark up to twelve", () => {
  const many = (count) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [`${i + 1}-${i === 0 ? "body" : "detail"}.svg`, layer(SQUARE)]),
    );
  assert.deepEqual(problemsFor(many(1)), []);
  assert.deepEqual(problemsFor(many(6)), []);
  refusal(many(7), /7 layers; an icon here has 1 to 6 layers/);
  refusal({}, /0 layers/);

  const mark = appRoot({}, "unused");
  const dir = join(mark, MARK_DIR);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(many(12))) writeFileSync(join(dir, name.replace("detail", "petal")), text);
  assert.deepEqual(build(mark).problems.filter((p) => p.startsWith(MARK_DIR)), []);
  writeFileSync(join(dir, "13-petal.svg"), layer(SQUARE));
  assert.ok(build(mark).problems.some((p) => /13 layers; an icon here has 1 to 12 layers/.test(p)));
});

test("an app without a body layer is refused", () => {
  refusal({ "1-back.svg": layer(SQUARE) }, /a body layer \(N-body\.svg\) is required/);
});

test("layer names must be N-role.svg, numbered from 1 with no gaps", () => {
  refusal(withLayer("shine.svg", layer(SQUARE)), /the name must be N-role\.svg/);
  refusal({ "1-back.svg": layer(SQUARE), "3-body.svg": layer(SQUARE) }, /numbered from 1 with no gaps \(expected 2\)/);
  refusal({ "2-back.svg": layer(SQUARE), "3-body.svg": layer(SQUARE) }, /numbered from 1 with no gaps \(expected 1\)/);
  refusal(withLayer("3-glow.svg", layer(SQUARE)), /the role "glow" is not one of/);
  assert.deepEqual(problemsFor(withLayer("3-body2.svg", layer(SQUARE))), []);
});

test("orange is refused outside the Mini mark and the Agent app", () => {
  const orange = { ...GOOD, "2-body.svg": layer('<circle cx="32" cy="32" r="20" fill="#fc9e3d"/>') };
  refusal(orange, /#FC9E3D is orange/);
  assert.deepEqual(problemsFor(orange, "dev.mini.agent"), []);
});

test("a gradient that points at an id no layer defines is refused", () => {
  refusal(withLayer("1-back.svg", layer('<rect width="8" height="8" fill="url(#missing)"/>')), /id "missing", which no layer defines/);
});

test("flatten keeps layer order, back first, and the app's title", () => {
  const files = {
    "1-back.svg": layer('<rect id="a" width="8" height="8" fill="#111111"/>', "<title>Demo, layer 1</title>"),
    "2-body.svg": layer('<rect id="b" width="8" height="8" fill="#222222"/>', "<title>Demo, layer 2</title>"),
    "10-detail.svg": layer('<rect id="c" width="8" height="8" fill="#333333"/>', "<title>Demo, layer 10</title>"),
    "3-detail.svg": layer('<rect id="d" width="8" height="8" fill="#444444"/>', "<title>Demo, layer 3</title>"),
  };
  const root = appRoot(files);
  const svg = flatten(readLayers(join(root, PACK_DIR, APP)));
  assert.ok(svg.startsWith(`${ROOT_TAG}<title>Demo</title>\n<g>\n`));
  assert.deepEqual([...svg.matchAll(/id="(\w)"/g)].map((m) => m[1]), ["a", "b", "d", "c"]);
  assert.equal([...svg.matchAll(/<g>/g)].length, 4);
});

test("the composer document is identical on two runs and merges marks drawn on a surface", () => {
  const layers = readLayers(join(REPO, MARK_DIR));
  const first = composerFiles(layers);
  assert.deepEqual(composerFiles(layers), first);
  assert.deepEqual(brandFiles(REPO), brandFiles(REPO));

  const document = JSON.parse(first["icon.json"]);
  assert.ok(document.groups.length <= 4);
  const names = document.groups.flatMap((g) => g.layers.map((l) => l["image-name"]));
  assert.ok(!names.includes("8-eyes.svg"), "the eyes belong to the centre layer");
  assert.match(first["Assets/7-centre.svg"], /cx="26" cy="31"/);
  assert.deepEqual(Object.keys(first).sort(), ["Assets/1-petal.svg", "Assets/2-petal.svg", "Assets/3-petal.svg", "Assets/4-petal.svg", "Assets/5-petal.svg", "Assets/6-petal.svg", "Assets/7-centre.svg", "icon.json"]);
});

test("the ramp gives four hex tones and the committed hues pass their contrast rules", () => {
  const tones = ramp(250);
  assert.deepEqual(Object.keys(tones), ["light", "mid", "deep", "shade"]);
  for (const tone of Object.values(tones)) assert.match(tone, /^#[0-9A-F]{6}$/);
  assert.deepEqual(toneProblems(tones), []);
  assert.equal(ramp("orange").mid, "#FC9E3D");
});

/** A temp copy of everything --check reads from the repository. */
function repoCopy() {
  const root = mkdtempSync(join(tmpdir(), "app-icons-copy-"));
  temps.push(root);
  // Every file `--check` reads, Apple's compiled icon and its record among them: only a Mac can make those again, so a copy
  // without them never passes anywhere else.
  for (const path of [PACK_DIR, HOST_LIST, MARK_DIR, BRAND_DOCUMENT, APPLE_RECORD, APPLE_CAR, APPLE_ICNS, ...Object.keys(brandSvgFiles(REPO))]) cpSync(join(REPO, path), join(root, path), { recursive: true });
  return root;
}
const run = (root, ...args) => spawnSync(process.execPath, [CLI, "--root", root, ...args], { encoding: "utf8" });

test("--check passes on the committed pack", () => {
  const result = run(REPO, "--check");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(check(REPO), []);
});

test("--check fails, naming the file, after a layer is changed in a copy", () => {
  const root = repoCopy();
  const file = join(root, PACK_DIR, "dev.mini.files", "1-back.svg");
  writeFileSync(file, readFileSync(file, "utf8").replace("#1D589A", "#1D589B"));
  const result = run(root, "--check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /dev\.mini\.files\/icon\.svg: is not what its layers produce/);
});

test("--check fails on a broken rule and writes nothing", () => {
  const root = repoCopy();
  const file = join(root, PACK_DIR, "dev.mini.files", "2-body.svg");
  const before = readFileSync(file, "utf8");
  writeFileSync(file, before.replace('fill="url(#files-body-2)"', 'fill="hsl(200 80% 50%)"'));
  const result = run(root, "--check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /dev\.mini\.files\/2-body\.svg: fill "hsl\(200 80% 50%\)" must be a hex colour/);
  assert.equal(readFileSync(join(root, PACK_DIR, "dev.mini.files", "icon.svg"), "utf8"), readFileSync(join(REPO, PACK_DIR, "dev.mini.files", "icon.svg"), "utf8"));
});

test("a build repairs a stale icon.svg and --brand repairs the Mini document", () => {
  const root = repoCopy();
  assert.equal(run(root, "--check").status, 0, "a fresh copy passes, so what fails below is the damage done here");
  writeFileSync(join(root, PACK_DIR, "dev.mini.files", "icon.svg"), "stale");
  writeFileSync(join(root, BRAND_DOCUMENT, "Assets", "stray.svg"), "stray");
  assert.equal(run(root, "--check").status, 1);
  assert.equal(run(root).status, 0);
  assert.equal(run(root, "--brand").status, 0);
  assert.equal(run(root, "--check").status, 0);
});

test("the pack's lists import every icon and layer by name, and a stale list fails --check", () => {
  const { files } = build(appRoot());
  assert.match(files[`${PACK_DIR}/icons.ts`], /import f0 from "\.\/dev\.example\.demo\/icon\.svg\?raw";\n[\s\S]*"dev\.example\.demo": f0,/);
  assert.match(
    files[`${PACK_DIR}/layers.ts`],
    /import f0 from "\.\/dev\.example\.demo\/1-back\.svg\?raw";\nimport f1 from "\.\/dev\.example\.demo\/2-body\.svg\?raw";\n[\s\S]*"dev\.example\.demo": \[f0, f1\],/,
  );

  const root = repoCopy();
  const list = join(root, PACK_DIR, "layers.ts");
  writeFileSync(list, readFileSync(list, "utf8").replace(/^import f0 .*\n/m, ""));
  const result = run(root, "--check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /jelly\/layers\.ts: is not what its layers produce/);
  assert.equal(run(root).status, 0);
  assert.equal(readFileSync(list, "utf8"), readFileSync(join(REPO, PACK_DIR, "layers.ts"), "utf8"));
});

test("--ramp prints four tones and rejects a bad hue", () => {
  const ok = run(REPO, "--ramp", "250");
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /light #[0-9A-F]{6} {2}mid #[0-9A-F]{6} {2}deep #[0-9A-F]{6} {2}shade #[0-9A-F]{6}/);
  assert.equal(run(REPO, "--ramp", "purple").status, 1);
});

test("--dir checks one folder as an app icon and writes or compares its flat file", () => {
  const root = appRoot();
  const folder = join(root, PACK_DIR, APP);
  const flat = join(root, "flat.svg");
  assert.equal(run(root, "--dir", folder, "--flat", flat).status, 0);
  assert.equal(readFileSync(flat, "utf8"), flatten(readLayers(folder)));
  assert.equal(run(root, "--dir", folder, "--flat", flat, "--check").status, 0);
  writeFileSync(flat, "stale");
  assert.equal(run(root, "--dir", folder, "--flat", flat, "--check").status, 1);
  writeFileSync(join(folder, "3-detail.svg"), layer('<rect width="8" height="8" fill="red"/>'));
  const result = run(root, "--dir", folder);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /3-detail\.svg: fill "red" must be a hex colour/);
  assert.equal(run(root, "--dir", join(root, "missing")).status, 1);
});

test("the app template's starter icon passes the rules and flattens to its icon.svg", () => {
  const template = join(REPO, "tools", "templates", "app");
  const layers = readLayers(join(template, "icon"));
  assert.deepEqual(checkLayers("tools/templates/app/icon", layers, APP_RULES), []);
  assert.equal(readFileSync(join(template, "icon.svg"), "utf8"), flatten(layers));
});

test("brand output is identical on two runs and has no lettering or stray filters", () => {
  const first = brandSvgFiles(REPO);
  assert.deepEqual(brandSvgFiles(REPO), first);
  assert.equal(Object.keys(first).length, 17);
  for (const [path, text] of Object.entries(first)) {
    assert.match(text, /<title>Mini/, path);
    assert.doesNotMatch(text, /<text|<image|<script/, path);
    if (!path.endsWith("mini-icon.svg")) assert.doesNotMatch(text, /<filter/, path);
  }
});

test("the Linux icons leave clear space, and their small eyes are whole pixels apart", () => {
  const files = brandSvgFiles(REPO);
  const rects = (name) =>
    [...files[`assets/brand/linux/${name}.svg`].matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"[^>]*? fill="([^"]+)"/g)].map(([, x, y, w, fill]) => ({ x: +x, y: +y, w: +w, fill }));
  for (const size of [16, 22, 24, 32, 48]) {
    const [tile, , ...eyes] = rects(`mini-${size}`);
    assert.ok(size === 16 || tile.x > 0, `${size}: a full tile looks larger than the icons beside it`);
    assert.equal(tile.x * 2 + tile.w, size, `${size}: the tile is centred`);
    assert.equal(eyes.length, 2);
    for (const n of [tile.x, tile.w, ...eyes.flatMap((e) => [e.x, e.y, e.w])]) assert.ok(Number.isInteger(n), `${size}: ${n} is not a whole pixel`);
    assert.ok(eyes[1].x - (eyes[0].x + eyes[0].w) >= 2, `${size}: the eyes run together`);
    assert.equal(eyes[0].x, size - eyes[1].x - eyes[1].w, `${size}: the eyes are mirrored`);
  }
  assert.doesNotMatch(files["assets/brand/linux/mini-symbolic.svg"], /<mask|url\(#mini-tile/, "a panel recolours every fill");
  for (const form of ["16", "22", "24", "32", "48", "scalable", "symbolic"]) {
    const target = form === "symbolic" ? "symbolic/apps/mini-symbolic.svg" : form === "scalable" ? "scalable/apps/mini.svg" : `${form}x${form}/apps/mini.png`;
    const file = join(REPO, "assets/brand/linux/hicolor", target);
    assert.ok(existsSync(file), file);
    if (file.endsWith(".svg")) assert.equal(readFileSync(file, "utf8"), files[`assets/brand/linux/mini-${form}.svg`], "run python3 assets/brand/build_icons.py --linux");
  }
});

test("a changed mark layer makes check report the brand files and the Apple build as stale", () => {
  const root = repoCopy();
  const file = join(root, MARK_DIR, "7-centre.svg");
  writeFileSync(file, readFileSync(file, "utf8").replace('r="18"', 'r="17"'));
  const result = run(root, "--check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /assets\/brand\/mini-icon\.svg: is not what its layers produce/);
});
