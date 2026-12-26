// @vitest-environment happy-dom
// The look the home apps share: a tile says nothing to a screen reader, a name always gets the same colour, and a picture is found from
// whole words in a fixed order.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { HOME_TONES, KindTile, toneOf } from "./homeApp";
import * as glyphs from "./homeGlyphs";
import { pictureOf } from "./homePictures";

const here = dirname(fileURLToPath(import.meta.url)), css = readFileSync(join(here, "homeApp.css"), "utf8");
const box = document.createElement("div");
const drawn = (node: preact.ComponentChild): HTMLElement => { render(node, box); return box.firstElementChild as HTMLElement; };
afterEach(() => render(null, box));

describe("KindTile", () => {
  it("is hidden from a screen reader, whatever it draws", () => {
    for (const el of [drawn(<KindTile icon="cal" tone="blue" />), drawn(<KindTile glyph={glyphs.carGlyph} />), drawn(<KindTile text="M" size="lg" />)]) expect(el.getAttribute("aria-hidden")).toBe("true");
  });
  it("draws the picture before the letter, and the letter before the icon", () => {
    expect(drawn(<KindTile glyph={glyphs.carGlyph} text="M" icon="cal" tone="red" />).textContent).toBe("");
    expect(drawn(<KindTile text="M" icon="cal" />).textContent).toBe("M");
    expect(drawn(<KindTile icon="cal" />).querySelector("svg")).toBeTruthy();
  });
  it("is grey without a tone", () => { expect(drawn(<KindTile icon="cal" />).hasAttribute("data-tone")).toBe(false); });
});

describe("the tones", () => {
  it("are each one of the kit's eight checked colours", () => {
    for (const [i, tone] of HOME_TONES.entries()) expect(css).toContain(`[data-tone="${tone}"]:is(.mini-home, .mini-kind, .mini-tone) { --home-tone: var(--peer-${i}); }`);
  });
  it("stay with a name, however it is written", () => {
    expect(toneOf(" Goa ")).toBe(toneOf("goa"));
    expect(new Set(["Goa", "Paris", "Flat 4B", "Office", "Trek", "Band", "Book club", "Camp"].map(toneOf)).size).toBeGreaterThan(3);
  });
});

describe("pictureOf", () => {
  const glyph = (name: string) => pictureOf(name)?.glyph;
  it("finds what a name speaks of, in one or in many, with or without a hyphen", () => {
    expect(glyph("Water the plants")).toBe(glyphs.sproutGlyph);
    expect(glyph("Plant")).toBe(glyphs.sproutGlyph);
    expect(glyph("Home Wi-Fi")).toBe(glyphs.wifiGlyph);
    expect(glyph("Amma's birthday")).toBe(glyphs.cakeGlyph);
  });
  it("takes the more telling word, wherever it stands", () => {
    expect(glyph("Car insurance")).toBe(glyphs.shieldCheckGlyph);
    expect(glyph("Insurance for the car")).toBe(glyphs.shieldCheckGlyph);
    expect(glyph("Call home")).toBe(glyphs.phoneCallGlyph);
  });
  it("reads whole words only, and says so when it knows none", () => {
    expect(pictureOf("Carpet")).toBeNull();
    expect(pictureOf("")).toBeNull();
    const other = { glyph: glyphs.receiptGlyph, tone: "amber" } as const;
    expect(pictureOf("Zorb", other)).toBe(other);
  });
});

describe("the apps that have taken the look", () => {
  const apps = join(here, "../../../../apps");
  const taken = readdirSync(apps).filter((a) => { try { return readFileSync(join(apps, a, "index.html"), "utf8").includes('class="mini-home"'); } catch { return false; } });
  it("each name one of the tones on their page", () => {
    expect(taken.length).toBeGreaterThanOrEqual(17);
    for (const a of taken) expect(HOME_TONES as readonly string[], a).toContain(/<body class="mini-home" data-tone="(\w+)">/.exec(readFileSync(join(apps, a, "index.html"), "utf8"))?.[1]);
  });
});
