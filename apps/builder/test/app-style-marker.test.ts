// The style marker and the kit for old apps (core/app/look.ts, sanitize.ts, kit.ts, core/look.ts). A style element is found,
// and its attributes read, by one reader that reads tags as a browser does, so no spelling of the marker can keep model text
// in a style element the sanitizer skips; an app made before styles keeps the kit it was made with; a person's own accent is
// written by code as one checked hex and survives the sanitizer.
import { describe, expect, it } from "vitest";
import { appKitCss } from "../src/core/app/kit";
import { DEFAULT_STYLE, attrsOf, fitAccent, frameFor, isMarked, parseStyle, readStyle, styleCss, styleElement, styleElements, HELPER_SIGNATURES } from "../src/core/app/look";
import { sanitize } from "../src/core/app/sanitize";
import { applyLook, readLook } from "../src/core/look";

const NEW_APP = (extra: string) =>
  `<!doctype html><html><head><style data-mini-style="focus teal regular sans"></style>${extra}</head><body><main class="page"><h1>Hi</h1></main><script>const n = 1;</script></body></html>`;
const OLD_APP = (extra: string) => `<!doctype html><html><head><style>.x{color:red}</style>${extra}</head><body><p>Hi</p></body></html>`;
const EVIL = ":root.dark{--accent:#ff0}";
const marked = (html: string) => styleElements(html).filter((el) => isMarked(el.attrs));

describe("the style marker in any spelling", () => {
  const payloads = [
    `<style/data-mini-style>${EVIL}</style>`,
    `<style data-mini-style="focus"x>${EVIL}</style>`,
    `<style data-mini-style=a=b>${EVIL}</style>`,
    `<STYLE DATA-MINI-STYLE='focus red'>${EVIL}</STYLE>`,
    `<style title=">" data-mini-style>${EVIL}</style>`,
    `<style data-mini-style>${EVIL}</style x>`,
    `<style data-mini-style>${EVIL}</style >`,
    `<style data-mini-bridge>${EVIL}</style>`,
    `<style title=">" data-mini-bridge>${EVIL}</style>`,
    `<style title=" data-mini-style ">${EVIL}</style>`,
    `<style data-mini-style-x>${EVIL}</style>`,
    // In <svg> a <title> or <textarea> holds elements, and a style there applies.
    `<svg><title><style>${EVIL}</style></title></svg>`,
    `<svg><textarea><style data-mini-style>${EVIL}</style></textarea></svg>`,
  ];

  for (const payload of payloads) {
    it(`keeps no model text from ${payload.slice(0, 40)} in a new app or an old one, and a second pass changes nothing`, () => {
      for (const app of [NEW_APP(payload), OLD_APP(payload)]) {
        const once = sanitize(app).html;
        expect(once).not.toContain("#ff0");
        expect(sanitize(once).html).toBe(once);
        const style = readStyle(once);
        // At most one marked element, and it is byte for byte the one code writes.
        const own = marked(once);
        if (style) {
          expect(own).toHaveLength(1);
          expect(once.slice(own[0].start, own[0].end)).toBe(styleElement(style));
        } else {
          expect(own).toHaveLength(0);
        }
      }
    });
  }

  it("drops a marked element left open at the end of the page, which a browser would run to the end", () => {
    const html = NEW_APP("").replace("</html>", `</html><style data-mini-style>${EVIL}`);
    const out = sanitize(html).html;
    expect(out).not.toContain("#ff0");
    expect(marked(out)).toHaveLength(1);
  });

  it("reads the marker only where a browser sees an attribute: not in a quoted value, a comment, a script or another element", () => {
    expect(readStyle(`<style title=" data-mini-style ">a{}</style>`)).toBeNull();
    expect(readStyle(`<!-- <style data-mini-style="board red"></style> --><p>x</p>`)).toBeNull();
    expect(readStyle(`<script>"<style data-mini-style='board red'></style>"</script>`)).toBeNull();
    expect(readStyle(`<style-x data-mini-style="board red"></style-x>`)).toBeNull();
    expect(readStyle(`<style title=">" DATA-Mini-Style="board red">a{}</style>`)).toMatchObject({ layout: "board", accent: "red" });
  });

  it("reads attributes as the HTML tokenizer does", () => {
    expect([...attrsOf(` data-mini-style="focus"x`)]).toEqual([["data-mini-style", "focus"], ["x", ""]]);
    expect([...attrsOf(`/data-mini-style`)]).toEqual([["data-mini-style", ""]]);
    expect([...attrsOf(` a=b=c d`)]).toEqual([["a", "b=c"], ["d", ""]]);
    expect([...attrsOf(` ="x" y`)]).toEqual([['="x"', ""], ["y", ""]]);
    expect([...attrsOf(` t='a>b' A=1 a=2`)]).toEqual([["t", "a>b"], ["a", "1"]]);
  });

  it("finds each style element's edges as a browser does", () => {
    const html = `<style title="a>b">x{}</style ><style>y{}</style/><style-x>z</style-x><style>w{}`;
    expect(styleElements(html).map((el) => el.css)).toEqual(["x{}", "y{}", "w{}"]);
  });
});

describe("the kit for an app made before styles", () => {
  const old = `<html><head><style>.stage canvas{width:100%}.item{gap:4px}</style></head><body><div class="stage"></div></body></html>`;

  it("gets only the classes and base rules it was made with, so a class name it uses for itself keeps its look", () => {
    const css = appKitCss(old);
    for (const gone of [".stage{", ".lane{", ".tile{", ".result{", ".fit{", "[hidden]{", 'aria-current="true"', "var(--pad", "var(--gap"]) expect(css).not.toContain(gone);
    expect(css).toContain(".page{max-width:760px;");
    expect(css).not.toContain(".item{"); // its own .item rule wins, as before
  });

  it("is frozen: what an old app gets never changes by accident", () => {
    expect(appKitCss(`<html><head></head><body><p>x</p></body></html>`)).toMatchSnapshot();
  });

  it("a new app gets the whole kit", () => {
    const css = appKitCss(sanitize(NEW_APP("")).html);
    for (const rule of [".stage{", "[hidden]{display:none!important}", ".page{max-width:var(--page-max,760px)"]) expect(css).toContain(rule);
  });
});

describe("the person's own accent", () => {
  it("is read from the STYLE line as one six-digit hex, in lower case, and nothing else that looks like a colour", () => {
    expect(parseStyle("list-detail #7C3AED compact book")).toEqual({ layout: "list-detail", accent: "#7c3aed", density: "compact", display: "book" });
    for (const bad of ["focus #fff", "focus #12345g", "focus red;color:x", "focus #1234567"]) expect(parseStyle(bad).accent).not.toMatch(/^#/);
    expect(parseStyle("focus #zzzzzz teal").accent).toBe("teal");
  });

  it("is written by code, as given where it reads and lightened or darkened only as far as it must where it does not", () => {
    const css = styleCss({ ...DEFAULT_STYLE, accent: "#7c3aed" });
    expect(css).toContain("body{--accent:#7c3aed;--on-accent:#ffffff;");
    expect(fitAccent("#7c3aed", "light")).toEqual(["#7c3aed", "#ffffff"]);
    expect(fitAccent("#7c3aed", "dark")[0]).not.toBe("#7c3aed"); // too dark on a dark page
    expect(css).toContain(`:root.dark body,:root[data-theme="dark"] body{--accent:${fitAccent("#7c3aed", "dark")[0]};`);
    expect(fitAccent("#fde047", "dark")).toEqual(["#fde047", "#18181b"]);
  });

  // The same bars test/app-look.test.ts holds the four named accents to, over a spread of colours a person might name.
  const SURFACES = { light: ["#f8f8fa", "#ffffff", "#fafafb"], dark: ["#0f0f12", "#17171c", "#0c0c0e", "#18181b"] } as const;
  const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const lum = (hex: string) => {
    const [r, g, b] = rgb(hex).map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  };
  const contrast = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };
  const mix = (a: string, b: string, t: number) => `#${rgb(a).map((v, i) => Math.round(v * t + (rgb(b)[i] ?? 0) * (1 - t)).toString(16).padStart(2, "0")).join("")}`;
  const colours = ["#ffffff", "#000000", "#111827", "#fde047", "#7c3aed", "#ec4899", "#22c55e", "#808080", "#00ffff", "#ff0000", "#1e3a8a", "#f5f5dc"] as const;
  for (const theme of ["light", "dark"] as const) {
    it(`reads in ${theme} for any colour: text on it, it as text, and it on its own soft fill`, () => {
      for (const hex of colours) {
        const [fill, on] = fitAccent(hex, theme);
        expect(contrast(on, fill), `${hex} on`).toBeGreaterThanOrEqual(4.5);
        for (const surface of SURFACES[theme]) {
          expect(contrast(fill, surface), `${hex} on ${surface}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(fill, mix(fill, surface, 0.12)), `${hex} soft on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  it("survives the sanitizer, and a second pass changes nothing", () => {
    const out = sanitize(NEW_APP("").replace("focus teal regular sans", "focus #7c3aed regular sans")).html;
    expect(readStyle(out)?.accent).toBe("#7c3aed");
    expect(out).toContain("--accent:#7c3aed");
    expect(sanitize(out).html).toBe(out);
  });
});

describe("Quick style on a new app", () => {
  it("puts the accent into the marker, so it survives the sanitizer that the preview and the installed page run", () => {
    const app = sanitize(NEW_APP("")).html;
    const got = applyLook(app, { accent: "#C42D72" });
    expect("html" in got).toBe(true);
    if (!("html" in got)) return;
    expect(readStyle(got.html)?.accent).toBe("#c42d72");
    const shown = sanitize(got.html).html;
    const [light] = fitAccent("#c42d72", "light");
    expect(shown).toContain(`--accent:${light}`);
    // The Style panel marks the colour that was picked, not the shade that the page is written in.
    expect(readLook(shown).accent).toBe("#c42d72");
  });

  it("writes a chosen typeface into the app's own styles, where it outranks the bridge that sets Mini's", () => {
    const own = sanitize(NEW_APP(`<style>body{font-family:system-ui, -apple-system, "Segoe UI", sans-serif}</style>`)).html;
    const font = 'ui-serif, Georgia, "Times New Roman", serif';
    for (const got of [applyLook(own, { font }), applyLook(sanitize(NEW_APP("")).html, { font })]) {
      if (!("html" in got)) throw new Error("expected a page");
      expect(got.html).toContain(`html body h3 { font-family: ${font} !important; }`);
      expect(sanitize(got.html).html).toBe(got.html);
      expect(readStyle(got.html)).toEqual(readStyle(own));
    }
  });

  it("writes nothing the sanitizer would change, for a new app and one made before styles", () => {
    const old = sanitize(`<html><head><style>:root{--accent:#2563eb}body{font-family:system-ui}</style></head><body><p>x</p></body></html>`).html;
    const font = 'ui-serif, Georgia, "Times New Roman", serif';
    // The sanitizer already took the old app's --accent out of its :root block, so only its typeface is written in place.
    for (const [app, look] of [[sanitize(NEW_APP(`<style>body{font-family:system-ui}</style>`)).html, { accent: "#c42d72", font }], [old, { font }]] as const) {
      const got = applyLook(app, look);
      expect("html" in got).toBe(true);
      if ("html" in got) expect(sanitize(got.html).html).toBe(got.html);
    }
  });

  it("leaves an app made before styles to its own --accent, as before", () => {
    const old = `<html><head><style>:root{--accent:#2563eb}</style></head><body></body></html>`;
    const got = applyLook(old, { accent: "#c42d72" });
    expect(got).toEqual({ html: old.replace("#2563eb", "#c42d72") });
  });
});

describe("the page structures", () => {
  it("give every action a keyboard path: list rows are buttons, and the board is Mini's own, whose cards move by keys too", () => {
    expect(frameFor({ ...DEFAULT_STYLE, layout: "list-detail" }).markup).toMatch(/<li class="item"[^>]*><button /);
    const board = frameFor({ ...DEFAULT_STYLE, layout: "board" }).markup;
    expect(board).not.toContain("draggable"); // drag by hand is what app-blocks.test.ts holds the supplied board to
    expect(board).toContain("board(boardDiv, { ... })");
    expect(HELPER_SIGNATURES).toContain("drag, keys and a Move menu");
  });

  it("leaves the dashboard's chart to Mini's own", () => {
    expect(frameFor({ ...DEFAULT_STYLE, layout: "dashboard" }).markup).toMatch(/<div id="per-day"><\/div><\/section><!-- chart\(perDay, /);
  });

  it("says save keeps the examples: only export and reminders take real(list)", () => {
    expect(HELPER_SIGNATURES).toContain("(export and reminders take real(list))");
    expect(HELPER_SIGNATURES).not.toMatch(/save, export/);
  });
});
