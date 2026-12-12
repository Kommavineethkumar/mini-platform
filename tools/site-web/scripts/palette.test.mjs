import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { STORAGE_KEY, setupSurprise } from "../public/palette-ui.js";
import { packPalette, readPacks } from "./packs.mjs";
import vm from "node:vm";
import { MIN_CONTRAST, PALETTE_VARS, SURFACE_VARS, TEXT_VARS, contrast, hslToHex, parsePalette, randomPalette } from "../public/palette.js";

// A small deterministic generator so failures reproduce.
const seeded = (start) => {
  let seed = start;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
};

test("contrast matches the WCAG reference values", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(2), "21.00");
  assert.equal(contrast("#777777", "#ffffff").toFixed(2), "4.48");
  assert.equal(hslToHex(0, 100, 50), "#ff0000");
  assert.equal(hslToHex(120, 0, 100), "#ffffff");
});

test("every random palette sets all tokens as hex colors", () => {
  const palette = randomPalette(seeded(1));
  assert.deepEqual(Object.keys(palette).sort(), [...PALETTE_VARS].sort());
  for (const value of Object.values(palette)) assert.match(value, /^#[0-9a-f]{6}$/);
});

test("text and accent keep 4.5:1 on every surface across many palettes", () => {
  const rand = seeded(42);
  for (let i = 0; i < 2000; i += 1) {
    const p = randomPalette(rand);
    for (const surface of ["--ink", "--ink-deep", "--surface", "--cell", "--raised"]) {
      for (const text of ["--bright", "--silver", "--dot"]) {
        assert.ok(contrast(p[text], p[surface]) >= MIN_CONTRAST, `${text} on ${surface}: ${p[text]} on ${p[surface]}`);
      }
    }
  }
});

test("different random draws give different palettes", () => {
  assert.notEqual(randomPalette(seeded(1))["--ink"], randomPalette(seeded(2))["--ink"]);
});

test("the homepage ships the button and loads the module", () => {
  const html = readFileSync(fileURLToPath(new URL("../public/index.html", import.meta.url)), "utf8");
  assert.match(html, /id="surprise"[^>]*>Surprise me</);
  assert.match(html, /id="surprise-pack"[^>]*>Mini themes</);
  assert.match(html, /<script type="module" src="\/surprise\.js"><\/script>/);
});

test("a stored palette is read back exactly when it is whole and readable", () => {
  const palette = randomPalette(seeded(7));
  assert.deepEqual(parsePalette(JSON.stringify(palette)), palette);
});

test("a stored palette that is missing, broken, incomplete or unreadable is ignored", () => {
  const palette = randomPalette(seeded(7));
  assert.equal(parsePalette(null), null);
  assert.equal(parsePalette("not json"), null);
  assert.equal(parsePalette("[]"), null);
  assert.equal(parsePalette(JSON.stringify({ ...palette, "--dot": "red" })), null);
  const { "--bright": _gone, ...incomplete } = palette;
  assert.equal(parsePalette(JSON.stringify(incomplete)), null);
  assert.equal(parsePalette(JSON.stringify({ ...palette, "--silver": palette["--ink"] })), null);
});

test("a stored palette whose text is unreadable on any surface is ignored", () => {
  const palette = randomPalette(seeded(7));
  for (const surface of ["--ink-deep", "--surface", "--cell"]) {
    assert.equal(parsePalette(JSON.stringify({ ...palette, [surface]: palette["--bright"] })), null, surface);
  }
});

/** Stub page, storage and buttons for the apply / remember / reset flow. */
function stage(initial = null, loadPacks = async () => []) {
  const store = new Map(initial === null ? [] : [[STORAGE_KEY, initial]]);
  const props = new Map();
  const button = (hidden) => {
    const el = { hidden, textContent: "", focused: false, handlers: {} };
    el.addEventListener = (type, fn) => { el.handlers[type] = fn; };
    el.focus = () => { el.focused = true; };
    return el;
  };
  const els = { surprise: button(true), "surprise-reset": button(true), "surprise-pack": button(true), "surprise-status": button(false) };
  const doc = {
    getElementById: (id) => els[id],
    documentElement: { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } },
  };
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  setupSurprise({ doc, reducedMotion: () => true, storage: () => storage, random: () => randomPalette(seeded(3)), loadPacks });
  return { els, props, store };
}

test("Surprise me paints a palette, remembers it and shows Reset", () => {
  const { els, props, store } = stage();
  assert.equal(els.surprise.hidden, false);
  assert.equal(els["surprise-reset"].hidden, true);
  els.surprise.handlers.click();
  assert.deepEqual(Object.fromEntries(props), randomPalette(seeded(3)));
  assert.deepEqual(JSON.parse(store.get(STORAGE_KEY)), randomPalette(seeded(3)));
  assert.equal(els["surprise-reset"].hidden, false);
  assert.equal(els["surprise-status"].textContent, "New colors applied.");
});

test("Reset colors clears the palette and the stored choice and returns focus", () => {
  const { els, props, store } = stage();
  els.surprise.handlers.click();
  els["surprise-reset"].handlers.click();
  assert.equal(props.size, 0);
  assert.equal(store.has(STORAGE_KEY), false);
  assert.equal(els["surprise-reset"].hidden, true);
  assert.equal(els.surprise.focused, true);
  assert.equal(els["surprise-status"].textContent, "Original colors restored.");
});

test("a readable stored palette is applied on load and offers Reset", () => {
  const palette = randomPalette(seeded(9));
  const { els, props } = stage(JSON.stringify(palette));
  assert.deepEqual(Object.fromEntries(props), palette);
  assert.equal(els["surprise-reset"].hidden, false);
});

test("an unreadable stored palette is cleared from the page and from storage", () => {
  const palette = { ...randomPalette(seeded(9)) };
  palette["--silver"] = palette["--ink"];
  const { els, props, store } = stage(JSON.stringify(palette));
  assert.equal(props.size, 0);
  assert.equal(store.has(STORAGE_KEY), false);
  assert.equal(els["surprise-reset"].hidden, true);
});

/** Runs palette-boot.js in a bare context with a stub sessionStorage and document; returns the properties it set. */
function runBoot(stored, { throws = false } = {}) {
  const props = new Map();
  const sessionStorage = { getItem: (key) => { if (throws) throw new Error("blocked"); return key === STORAGE_KEY ? stored : null; } };
  const document = { documentElement: { style: { setProperty: (k, v) => props.set(k, v) } } };
  vm.runInNewContext(readFileSync(fileURLToPath(new URL("../public/palette-boot.js", import.meta.url)), "utf8"), { sessionStorage, document });
  return Object.fromEntries(props);
}

test("the early script paints a stored palette before the page script runs, and ignores junk", () => {
  const palette = randomPalette(seeded(5));
  assert.deepEqual(runBoot(JSON.stringify(palette)), palette);
  assert.deepEqual(runBoot(null), {});
  assert.deepEqual(runBoot("not json"), {});
  assert.deepEqual(runBoot(JSON.stringify({ "--ink": "red", "--bad name": "#000000", "--dot": "#abcdef" })), { "--dot": "#abcdef" });
  assert.deepEqual(runBoot(JSON.stringify(palette), { throws: true }), {});
});

test("the early script runs before first paint", () => {
  const dir = (name) => readFileSync(fileURLToPath(new URL(`../public/${name}`, import.meta.url)), "utf8");
  assert.ok(dir("palette-boot.js").includes(`"${STORAGE_KEY}"`));
  const html = dir("index.html");
  const head = html.slice(0, html.indexOf("</head>"));
  assert.match(head, /<script src="\/palette-boot\.js"><\/script>/);
  assert.ok(head.indexOf("/palette-boot.js") > head.indexOf("/site.css"), "boot script must follow the stylesheet link so it blocks the first paint");
});

test("a stored palette is rejected when any text token is unreadable on any surface", () => {
  const palette = randomPalette(seeded(7));
  for (const text of TEXT_VARS) {
    for (const surface of SURFACE_VARS) {
      assert.equal(parsePalette(JSON.stringify({ ...palette, [surface]: palette[text] })), null, `${text} on ${surface}`);
    }
  }
});

test("every palette token used as text colour in site.css is one parsePalette checks", () => {
  const css = readFileSync(fileURLToPath(new URL("../public/site.css", import.meta.url)), "utf8");
  const asText = new Set([...css.matchAll(/(?<![-\w])color:\s*var\((--[a-z-]+)\)/g)].map((m) => m[1]).filter((name) => PALETTE_VARS.includes(name)));
  assert.ok(asText.size > 0);
  // --ink is also text, on the --bright buttons and banner; contrast is symmetric, so the --bright-on---ink check covers it.
  for (const name of asText) assert.ok(TEXT_VARS.includes(name) || name === "--ink", `${name} is text on the page but its contrast is not checked`);
});

test("--dim is a border colour, never a text colour, so parsePalette does not hold it to the text contrast", () => {
  const css = readFileSync(fileURLToPath(new URL("../public/site.css", import.meta.url)), "utf8");
  const js = ["palette-ui.js", "surprise.js", "site.js"].map((f) => readFileSync(fileURLToPath(new URL(`../public/${f}`, import.meta.url)), "utf8")).join("\n");
  // Every use of --dim in the page, outside the token's own definition.
  const uses = [...css.matchAll(/[^;{}]*var\(--dim\)[^;}]*/g)].map((m) => m[0].trim());
  assert.ok(uses.length > 0, "--dim is no longer used: drop it from PALETTE_VARS");
  for (const use of uses) assert.match(use, /^box-shadow:|^border|^outline/, `--dim as text or fill: ${use}`);
  assert.ok(!js.includes("--dim"));
  // The shipped default is itself below 4.5:1 on the raised surface, which is fine for a ring and would not be for text.
  const palette = randomPalette(seeded(3));
  assert.ok(contrast(palette["--dim"], palette["--raised"]) < MIN_CONTRAST);
  assert.notEqual(parsePalette(JSON.stringify(palette)), null);
});

test("the page is dark only: it declares a dark colour scheme and has no light variant to check", () => {
  const css = readFileSync(fileURLToPath(new URL("../public/site.css", import.meta.url)), "utf8");
  const html = readFileSync(fileURLToPath(new URL("../public/index.html", import.meta.url)), "utf8");
  assert.match(html, /<meta name="color-scheme" content="dark">/);
  assert.ok(!/prefers-color-scheme/.test(css), "site.css gained a light variant: check it, then drop this test");
  assert.ok(!/prefers-color-scheme/.test(html));
});

test("page chrome colours follow the palette tokens instead of fixed greys", () => {
  const css = readFileSync(fileURLToPath(new URL("../public/site.css", import.meta.url)), "utf8");
  for (const grey of ["color: #e6e6e8", "#d4d5d8", "#c9cace", "#1a1b1e", "rgba(18,19,20"]) assert.ok(!css.includes(grey), `${grey} is still hard-coded`);
});

const themesDir = fileURLToPath(new URL("../../../ui/shell/src/themes", import.meta.url));
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("every shipped pack maps to a readable palette, and the ones left out are named", () => {
  const { packs, skipped } = readPacks(themesDir);
  assert.ok(packs.length >= 6, `only ${packs.length} packs map`);
  for (const pack of packs) assert.deepEqual(parsePalette(JSON.stringify(pack.palette)), pack.palette, pack.id);
  assert.deepEqual(new Set(packs.map((p) => p.id)).size, packs.length);
  assert.ok(!packs.some((p) => skipped.includes(p.id)));
});

test("a pack whose text is too faint, or that has no dark tokens, is left out", () => {
  const dark = { ground: "#101010", raised: "#181818", field: "#202020", hair: "#ffffff20", ink: "#f0f0f0", muted: "#b0b0b0", faint: "#909090", accent: "#ffaa44" };
  assert.ok(packPalette({ tokens: { dark } }));
  assert.equal(packPalette({ tokens: { dark: { ...dark, muted: "#202020" } } }), null);
  assert.equal(packPalette({ tokens: {} }), null);
  assert.equal(packPalette({ tokens: { dark: { ...dark, ground: "red" } } }), null);
});

test("a translucent hairline is laid over the pack's ground", () => {
  const dark = { ground: "#000000", raised: "#181818", field: "#202020", hair: "#ffffff80", ink: "#f0f0f0", muted: "#b0b0b0", faint: "#909090", accent: "#ffaa44" };
  assert.equal(packPalette({ tokens: { dark } })["--hair"], "#808080");
});

test("the checked-in packs.js is what sync-assets would write", async () => {
  const { default: written } = await import("../public/vendor/packs.js");
  assert.deepEqual(written, readPacks(themesDir).packs);
});

test("Mini themes stays hidden until packs load, and hidden when none or loading fails", async () => {
  const none = stage();
  await flush();
  assert.equal(none.els["surprise-pack"].hidden, true);
  const failed = stage(null, async () => { throw new Error("offline"); });
  await flush();
  assert.equal(failed.els["surprise-pack"].hidden, true);
  const { packs } = readPacks(themesDir);
  const ok = stage(null, async () => packs);
  assert.equal(ok.els["surprise-pack"].hidden, true);
  await flush();
  assert.equal(ok.els["surprise-pack"].hidden, false);
});

test("Mini themes cycles through the packs, remembers each and wraps around", async () => {
  const { packs } = readPacks(themesDir);
  const { els, props, store } = stage(null, async () => packs);
  await flush();
  for (const round of [...packs, packs[0]]) {
    els["surprise-pack"].handlers.click();
    assert.deepEqual(Object.fromEntries(props), round.palette);
    assert.deepEqual(JSON.parse(store.get(STORAGE_KEY)), round.palette);
    assert.equal(els["surprise-status"].textContent, `${round.name} theme colors applied.`);
    assert.equal(els["surprise-reset"].hidden, false);
  }
  els["surprise-reset"].handlers.click();
  assert.equal(props.size, 0);
  assert.equal(store.has(STORAGE_KEY), false);
});

test("after a reload Mini themes carries on from the stored pack", async () => {
  const { packs } = readPacks(themesDir);
  assert.ok(packs.length >= 3);
  const last = packs.length - 1;
  for (const at of [1, last]) {
    const { els, props } = stage(JSON.stringify(packs[at].palette), async () => packs);
    await flush();
    els["surprise-pack"].handlers.click();
    const want = packs[(at + 1) % packs.length];
    assert.deepEqual(Object.fromEntries(props), want.palette);
    assert.equal(els["surprise-status"].textContent, `${want.name} theme colors applied.`);
  }
  // A random (non-pack) stored palette leaves the cycle at the start.
  const random = stage(JSON.stringify(randomPalette(seeded(9))), async () => packs);
  await flush();
  random.els["surprise-pack"].handlers.click();
  assert.deepEqual(Object.fromEntries(random.props), packs[0].palette);
});

test("a click on Surprise me before the packs load moves the cycle to the start, not on from the stored pack", async () => {
  const { packs } = readPacks(themesDir);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { els, props } = stage(JSON.stringify(packs[1].palette), async () => { await gate; return packs; });
  els.surprise.handlers.click();
  release();
  await flush();
  els["surprise-pack"].handlers.click();
  assert.deepEqual(Object.fromEntries(props), packs[0].palette);
});

test("a pack applied before the packs load is the one the cycle carries on from", async () => {
  const { packs } = readPacks(themesDir);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  // Stored pack 1 on load; the list arrives after a Reset, which leaves nothing to resume from.
  const { els, props } = stage(JSON.stringify(packs[1].palette), async () => { await gate; return packs; });
  els["surprise-reset"].handlers.click();
  release();
  await flush();
  els["surprise-pack"].handlers.click();
  assert.deepEqual(Object.fromEntries(props), packs[0].palette);
});

test("a pack entry that no longer passes the contrast check is not offered", async () => {
  const { packs } = readPacks(themesDir);
  const broken = { ...packs[0], palette: { ...packs[0].palette, "--silver": packs[0].palette["--ink"] } };
  const { els } = stage(null, async () => [broken]);
  await flush();
  assert.equal(els["surprise-pack"].hidden, true);
});
