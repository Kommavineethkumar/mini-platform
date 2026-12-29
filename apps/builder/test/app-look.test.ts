// The style of one generated app (core/app/look.ts): four words from the plan, checked against tables, and every CSS
// value written by code. The accents must read in light and dark, the element must be one, marked and code-written,
// and each layout's example structure must use only classes the kit has.
import { describe, expect, it } from "vitest";
import { APP_HELPERS, APP_KIT_CLASSES, APP_KIT_CSS, APP_KIT_FRAME_CLASSES, APP_KIT_LAYOUT_VARS, APP_KIT_PART_CLASSES, HELPER_NAMES, helpersFor } from "../src/core/app/kit";
import {
  ACCENTS,
  ACCENT_COLOURS,
  DEFAULT_STYLE,
  DENSITIES,
  DISPLAYS,
  HELPER_SIGNATURES,
  LAYOUTS,
  STYLE_ATTR,
  type Style,
  applyStyle,
  frameFor,
  parseStyle,
  readStyle,
  styleCss,
  styleLine,
} from "../src/core/app/look";

// ---- WCAG contrast ----
const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const lum = (hex: string) => {
  const [r = 0, g = 0, b = 0] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
/** `a` at `t` over `b`, as color-mix(in srgb, a t, b) paints it. */
const mix = (a: string, b: string, t: number) => `#${rgb(a).map((v, i) => Math.round(v * t + (rgb(b)[i] ?? 0) * (1 - t)).toString(16).padStart(2, "0")).join("")}`;

/** The kit's fallback surfaces and the tokens.css surfaces the bridge maps --page and --card onto. */
const SURFACES = { light: ["#f8f8fa", "#ffffff", "#fafafb"], dark: ["#0f0f12", "#17171c", "#0c0c0e", "#18181b"] } as const;

/** How many marked elements sit outside scripts. */
const marked = (html: string) => html.replace(/<script\b[\s\S]*?<\/script>/g, "").split(`<style ${STYLE_ATTR}=`).length - 1;

const every = (): Style[] =>
  LAYOUTS.flatMap((layout) => ACCENTS.flatMap((accent) => DENSITIES.flatMap((density) => DISPLAYS.map((display) => ({ layout, accent, density, display })))));

const APP = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tasks</title>
<style>.board{display:grid}</style>
</head>
<body><main class="page"></main>
<script>const s = '<style ${STYLE_ATTR}="board red compact book">x{}</style>'; document.title = s;</script>
</body>
</html>`;

describe("accents", () => {
  for (const accent of ACCENTS) {
    for (const theme of ["light", "dark"] as const) {
      const [fill, on] = ACCENT_COLOURS[accent][theme];
      it(`${accent} in ${theme}: text on the accent, the accent as text, and the accent as a control edge all read`, () => {
        expect(contrast(on, fill)).toBeGreaterThanOrEqual(4.5);
        for (const surface of SURFACES[theme]) {
          expect(contrast(fill, surface), surface).toBeGreaterThanOrEqual(4.5); // links, .tag text
          expect(contrast(fill, mix(fill, surface, 0.12)), `soft on ${surface}`).toBeGreaterThanOrEqual(4.5); // .tag on --accent-soft
          expect(contrast(fill, surface), surface).toBeGreaterThanOrEqual(3); // focus ring, field edge, primary edge
        }
      });
    }
  }

  it("every value is a six-digit hex from the table", () => {
    for (const { light, dark } of Object.values(ACCENT_COLOURS)) for (const v of [...light, ...dark]) expect(v).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("parseStyle", () => {
  it("reads the four words in any order and any case", () => {
    expect(parseStyle("dashboard teal compact book")).toEqual({ layout: "dashboard", accent: "teal", density: "compact", display: "book" });
    expect(parseStyle("BOOK, Compact | TEAL dashboard")).toEqual({ layout: "dashboard", accent: "teal", density: "compact", display: "book" });
    expect(parseStyle("STYLE: list-detail rust regular rounded")).toEqual({ layout: "list-detail", accent: "rust", density: "regular", display: "rounded" });
    expect(parseStyle("list detail red").layout).toBe("list-detail");
  });

  it("falls back field by field for a missing or unknown word", () => {
    expect(parseStyle(undefined)).toEqual(DEFAULT_STYLE);
    expect(parseStyle("")).toEqual(DEFAULT_STYLE);
    expect(parseStyle("sidebar purple airy serif")).toEqual(DEFAULT_STYLE);
    expect(parseStyle("board")).toEqual({ ...DEFAULT_STYLE, layout: "board" });
    expect(parseStyle("red rounded")).toEqual({ ...DEFAULT_STYLE, accent: "red", display: "rounded" });
  });

  it("is the inverse of styleLine", () => {
    expect(styleLine(DEFAULT_STYLE)).toBe("focus blue regular sans");
    for (const style of every()) expect(parseStyle(styleLine(style))).toEqual(style);
  });
});

describe("styleCss", () => {
  it("declares the accent on body, light and dark, and every layout variable the kit reads", () => {
    const css = styleCss({ layout: "board", accent: "teal", density: "compact", display: "book" });
    expect(css).toMatch(/^body\{--accent:#0b7069;--on-accent:#ffffff;/);
    expect(css).toContain(':root.dark body,:root[data-theme="dark"] body{--accent:#3cc7b4;--on-accent:#04211d;');
    expect(css).toContain('@media (prefers-color-scheme:dark){:root:not(.light):not([data-theme="light"]) body{--accent:#3cc7b4');
    // The corners are for a look with a ground: an app from before it keeps the kit's own values.
    for (const name of APP_KIT_LAYOUT_VARS) {
      if (name.startsWith("--r-")) expect(css, name).not.toContain(`${name}:`);
      else expect(css, name).toMatch(new RegExp(`${name}:`));
      expect(styleCss({ layout: "board", accent: "teal", density: "compact", display: "book", soft: true }), name).toMatch(new RegExp(`${name}:`));
    }
    expect(css).toContain("--page-max:1040px");
    expect(css).toContain("h1,h2{font-family:");
  });

  it("caps the focus layout at 760px and uses 1040px for the wide ones", () => {
    expect(styleCss(DEFAULT_STYLE)).toContain("--page-max:760px");
    for (const layout of LAYOUTS.filter((l) => l !== "focus")) expect(styleCss({ ...DEFAULT_STYLE, layout })).toContain("--page-max:1040px");
  });

  it("keeps Mini's own face for sans, and names only installed system faces otherwise", () => {
    expect(styleCss(DEFAULT_STYLE)).not.toContain("font-family");
    for (const display of DISPLAYS) {
      const css = styleCss({ ...DEFAULT_STYLE, display });
      expect(css).not.toMatch(/@font-face|url\(|@import/);
    }
  });

  it("writes only table values: a value from outside the tables falls back", () => {
    const hostile = { layout: "focus}body{background:url(x)", accent: "blue;--x:1", density: "regular", display: "sans" } as unknown as Style;
    const css = styleCss(hostile);
    expect(css).toBe(styleCss(DEFAULT_STYLE));
    expect(css).not.toMatch(/url\(|@import|<\/style/i);
  });
});

describe("applyStyle and readStyle", () => {
  const style: Style = { layout: "dashboard", accent: "rust", density: "compact", display: "rounded" };

  it("puts one marked element right after <head>, before the app's own styles", () => {
    const out = applyStyle(APP, style);
    expect(out).toContain(`<head><style ${STYLE_ATTR}="dashboard rust compact rounded">\n${styleCss(style)}\n</style>`);
    expect(out.indexOf(`${STYLE_ATTR}="dashboard`)).toBeLessThan(out.indexOf(".board{display:grid}"));
  });

  it("is idempotent, and a second style replaces the first", () => {
    const once = applyStyle(APP, style);
    expect(applyStyle(once, style)).toBe(once);
    const twice = applyStyle(once, DEFAULT_STYLE);
    expect(twice).toBe(applyStyle(APP, DEFAULT_STYLE));
    expect(marked(twice)).toBe(1);
  });

  it("round-trips through readStyle for every style", () => {
    for (const s of every()) expect(readStyle(applyStyle(APP, s))).toEqual(s);
  });

  it("reads null from an app made before styles, and never reads the marker inside a script", () => {
    expect(readStyle(APP)).toBeNull();
    const out = applyStyle(APP, style);
    expect(out).toContain(`const s = '<style ${STYLE_ATTR}="board red compact book">x{}</style>'`); // the script is untouched
    expect(readStyle(out)).toEqual(style);
  });

  it("replaces a marked element the model wrote, whatever it held, with code-written CSS", () => {
    const forged = APP.replace("</head>", `<style ${STYLE_ATTR}="canvas red"> body{background:url(https://x.test/a.png)} </style>\n</head>`);
    expect(readStyle(forged)).toEqual({ ...DEFAULT_STYLE, layout: "canvas", accent: "red" });
    const out = applyStyle(forged, readStyle(forged) ?? DEFAULT_STYLE);
    expect(out).not.toContain("x.test");
    expect(marked(out)).toBe(1);
  });

  it("makes a <head> when there is none", () => {
    const out = applyStyle('<html lang="en"><body><p>Hi</p></body></html>', DEFAULT_STYLE);
    expect(out).toMatch(new RegExp(`^<html lang="en"><head><style ${STYLE_ATTR}="focus blue regular sans">`));
    expect(readStyle(out)).toEqual(DEFAULT_STYLE);
  });
});

describe("frameFor", () => {
  const kitClasses = new Set<string>([...APP_KIT_CLASSES.map(([n]) => n), ...APP_KIT_FRAME_CLASSES, ...APP_KIT_PART_CLASSES]);

  for (const layout of LAYOUTS) {
    it(`${layout}: a short structure that uses only kit classes, with one primary action and an empty or result slot`, () => {
      const { markup } = frameFor({ ...DEFAULT_STYLE, layout });
      expect(markup.split("\n").length).toBeLessThanOrEqual(32);
      const used = [...markup.matchAll(/class="([^"]+)"/g)].flatMap((m) => (m[1] ?? "").split(/\s+/));
      expect(used.filter((c) => !kitClasses.has(c))).toEqual([]);
      expect(markup.replace(/<dialog[\s\S]*?<\/dialog>/g, "").match(/button primary/g)).toHaveLength(1);
      expect(markup).toMatch(/^<main class="page">/);
    });
  }

  it("fills the slots the spec names for each layout", () => {
    const m = (layout: Style["layout"]) => frameFor({ ...DEFAULT_STYLE, layout }).markup;
    expect(m("focus")).toContain('class="result big"');
    expect(m("list-detail")).toMatch(/pane-index[\s\S]*pane-detail[\s\S]*class="button quiet back"/);
    // The board and the chart are drawn by Mini's own blocks, so the structure shows where, not a copy to finish by hand.
    expect(m("board")).toMatch(/<div id="find"[^>]*><\/div>.*<\/div><!-- finder\([\s\S]*<div id="board"><\/div><!-- board\(/);
    expect(m("list-detail")).toContain('<div id="find"></div><!-- finder(find, ...) -->');
    const dash = m("dashboard");
    expect(dash.indexOf('class="result"')).toBeLessThan(dash.indexOf("chart(perDay"));
    expect(dash.indexOf("chart(perDay")).toBeLessThan(dash.indexOf('id="insights"'));
    expect(m("canvas")).toMatch(/class="stage"[\s\S]*class="panel inspector"/);
  });

  it("every frame class has a rule in the kit, and the kit's structures carry the widths the spec sets", () => {
    for (const name of APP_KIT_FRAME_CLASSES) expect(APP_KIT_CSS, name).toMatch(new RegExp(`\\.${name}(?![\\w-])`));
    expect(APP_KIT_CSS).toContain(".page{max-width:var(--page-max,760px)");
    expect(APP_KIT_CSS).toMatch(/\.workspace\{[^}]*minmax\(260px,300px\)/);
    expect(APP_KIT_CSS).toMatch(/@media \(max-width:760px\)\{[^\n]*\.panes\[data-view="detail"\]>\.pane-index/);
  });

  it("lists helpers that the kit really has, all of them", () => {
    const { helpers } = frameFor(DEFAULT_STYLE);
    const named = [...helpers.matchAll(/(?:^|[\s;])([a-zA-Z]+)\(/g)].map((m) => m[1] ?? "").filter((n) => n !== "money");
    expect(new Set(named)).toEqual(new Set(HELPER_NAMES));
    expect(helpers).toBe(HELPER_SIGNATURES);
  });
});

describe("helpers", () => {
  // Runs the helper source in a function whose `localStorage` is a Map, as the app's shim is.
  const run = <T>(script: string, body: string): T => {
    const store = new Map<string, string>();
    const shim = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)) };
    return new Function("localStorage", `${helpersFor(script)}\n${body}`)(shim) as T;
  };

  it("adds only what a script calls, with what that needs, and never a name the script declares", () => {
    expect(helpersFor("render();")).toBe("");
    expect(helpersFor("const r = demo(SAMPLE);")).toBe(`${APP_HELPERS.uid}\n${APP_HELPERS.demo}`);
    expect(helpersFor("const uid = () => 1; const r = demo(SAMPLE);")).toBe(APP_HELPERS.demo);
    expect(helpersFor("function save() {} save(); load('x', []);")).toBe(APP_HELPERS.load);
    expect(helpersFor("store.save(1); a.uid()")).toBe("");
    expect(helpersFor("const { save } = store; save(1); load(2);")).toBe(APP_HELPERS.load);
    expect(helpersFor("let [uid] = ids; uid();")).toBe("");
    expect(helpersFor('import { real } from "./x.js"; real([]);')).toBe("");
    expect(helpersFor("const { name } = item; save(name);")).toBe(APP_HELPERS.save);
  });

  it("uid gives distinct ids, load and save keep JSON under app: keys, and demo records stay out of real()", () => {
    const out = run<{ a: string; b: string; back: unknown; miss: unknown; real: unknown[] }>(
      "uid(); load(); save(); demo(); real();",
      'const a = uid(), b = uid(); save("items", [1, 2]); const list = [...demo([{ t: "x" }]), { id: "r1" }];' +
        'return { a, b, back: load("items", []), miss: load("none", "d"), real: real(list) };',
    );
    expect(out.a).not.toBe(out.b);
    expect(out.back).toEqual([1, 2]);
    expect(out.miss).toBe("d");
    expect(out.real).toEqual([{ id: "r1" }]);
  });

  it("load and save do not prefix a key the plan already wrote as app:…", () => {
    const store = new Map<string, string>();
    const shim = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)) };
    const back = new Function("localStorage", `${helpersFor("load(); save();")}\nsave("app:widget", 1); save("items", 2); return load("widget", 0);`)(shim);
    expect([...store.keys()]).toEqual(["app:widget", "app:items"]);
    expect(back).toBe(1);
  });

  it("days fills every day, oldest first, with zero for an empty day; ticks gives a round axis", () => {
    const today = new Date();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
    const rows = run<Array<{ day: string; value: number }>>(
      "days(); ",
      `return days([{ date: "${iso(today)}", amount: 5 }, { date: "${iso(today)}", amount: "2.5" }, { date: ${first.getTime() + 3600e3}, amount: 1 }, { date: "1999-01-01", amount: 9 }], "date", "amount", 7);`,
    );
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ day: iso(first), value: 1 });
    expect(rows[6]).toMatchObject({ day: iso(today), value: 7.5 });
    expect(rows.slice(1, 6).every((r) => r.value === 0)).toBe(true);
    expect(run("ticks();", "return ticks(100, 4);")).toEqual({ top: 100, values: [0, 25, 50, 75, 100] });
    expect(run("ticks();", "return ticks(7, 4);")).toEqual({ top: 8, values: [0, 2, 4, 6, 8] });
    expect(run("ticks();", "return ticks(0);")).toEqual({ top: 1, values: [0, 0.25, 0.5, 0.75, 1] });
  });
});
