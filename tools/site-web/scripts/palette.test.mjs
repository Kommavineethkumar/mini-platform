import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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

test("the surprise script remembers the palette for the session and drops it on reset", () => {
  const js = readFileSync(fileURLToPath(new URL("../public/surprise.js", import.meta.url)), "utf8");
  assert.match(js, /parsePalette\(sessionStorage\.getItem/);
  assert.match(js, /remember\(palette\)/);
  assert.match(js, /remember\(null\)/);
});

test("page chrome colours follow the palette tokens instead of fixed greys", () => {
  const css = readFileSync(fileURLToPath(new URL("../public/site.css", import.meta.url)), "utf8");
  for (const grey of ["color: #e6e6e8", "#d4d5d8", "#c9cace", "#1a1b1e", "rgba(18,19,20"]) assert.ok(!css.includes(grey), `${grey} is still hard-coded`);
});
