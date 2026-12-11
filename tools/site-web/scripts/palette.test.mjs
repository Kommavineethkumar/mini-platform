import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { STORAGE_KEY, setupSurprise } from "../public/palette-ui.js";
import { MIN_CONTRAST, PALETTE_VARS, contrast, hslToHex, parsePalette, randomPalette } from "../public/palette.js";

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
function stage(initial = null) {
  const store = new Map(initial === null ? [] : [[STORAGE_KEY, initial]]);
  const props = new Map();
  const button = (hidden) => {
    const el = { hidden, textContent: "", focused: false, handlers: {} };
    el.addEventListener = (type, fn) => { el.handlers[type] = fn; };
    el.focus = () => { el.focused = true; };
    return el;
  };
  const els = { surprise: button(true), "surprise-reset": button(true), "surprise-status": button(false) };
  const doc = {
    getElementById: (id) => els[id],
    documentElement: { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } },
  };
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  setupSurprise({ doc, reducedMotion: () => true, storage: () => storage, random: () => randomPalette(seeded(3)) });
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

test("the early script reads the same storage key and runs before first paint", () => {
  const dir = (name) => readFileSync(fileURLToPath(new URL(`../public/${name}`, import.meta.url)), "utf8");
  assert.ok(dir("palette-boot.js").includes(`"${STORAGE_KEY}"`));
  const html = dir("index.html");
  const head = html.slice(0, html.indexOf("</head>"));
  assert.match(head, /<script src="\/palette-boot\.js"><\/script>/);
  assert.ok(head.indexOf("/palette-boot.js") > head.indexOf("/site.css"), "boot script must follow the stylesheet link so it blocks the first paint");
});

test("page chrome colours follow the palette tokens instead of fixed greys", () => {
  const css = readFileSync(fileURLToPath(new URL("../public/site.css", import.meta.url)), "utf8");
  for (const grey of ["color: #e6e6e8", "#d4d5d8", "#c9cace", "#1a1b1e", "rgba(18,19,20"]) assert.ok(!css.includes(grey), `${grey} is still hard-coded`);
});
