// A pack's stylesheet (state/packStyle.ts): what the dialect rebuilds, and everything it refuses. The refusals are the
// point: a pack is text from a stranger, and none of it may reach the page as written.
import { describe, expect, it } from "vitest";
import { PACK_PARTS, PACK_PROPS, PACK_RULES_MAX, PACK_STYLE_MAX, sanitizePackStyle } from "./packStyle";
import { BUILTIN_PACKS, packFile, parseThemePack, themePackCss } from "./themePack";

const SCOPE = ':root[data-theme-pack="t"]';
const css = (text: string): string => {
  const r = sanitizePackStyle(text, SCOPE);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.css;
};
const errors = (text: unknown): string[] => {
  const r = sanitizePackStyle(text, SCOPE);
  return r.ok ? [] : r.errors;
};

describe("what a pack can say", () => {
  it("rebuilds a part as the shell's own selector, under the pack's scope", () => {
    expect(css('[data-part="sidebar"] { background: #101218; }')).toBe(`${SCOPE} .sidebar{background:#101218}`);
  });
  it("turns states into the marker each part really uses", () => {
    expect(css('[data-part="item"][data-state~="current"] { color: #fff }')).toBe(`${SCOPE} .sidebar .sb-item.sel{color:#fff}`);
    expect(css('[data-part="app"][data-state~="current"] { color: #fff }')).toBe(`${SCOPE} .sidebar .app-btn:is([aria-pressed="true"],[aria-current="true"]){color:#fff}`);
    expect(css('[data-part="pane"][data-state~="current"] { color: #fff }')).toBe(`${SCOPE} .pane[data-focus="1"]{color:#fff}`);
    expect(css('[data-part="palette-item"][data-state~="current"]:hover { color: #fff }')).toBe(`${SCOPE} .palette .pal-item[aria-selected="true"]:hover{color:#fff}`);
  });
  it("scopes every selector of a list, and keeps several declarations", () => {
    expect(css('[data-part="topbar"], [data-part="pane-head"]:hover { font-weight: 800; letter-spacing: .02em; }'))
      .toBe(`${SCOPE} .topband,${SCOPE} .phead:hover{font-weight:800;letter-spacing:.02em}`);
  });
  it("lets a value use the tokens, colour functions and gradients", () => {
    const out = css('[data-part="pane"] { box-shadow: inset 0 2px 0 var(--x-lamp); background: linear-gradient(180deg, color-mix(in srgb, var(--raised) 80%, #000), rgba(0,0,0,.2)); font-family: "Helvetica Neue", Arial, sans-serif; transition: color .2s cubic-bezier(.2,.8,.2,1) }');
    expect(out).toContain("var(--x-lamp)");
    expect(out).toContain("color-mix(in srgb, var(--raised) 80%, #000)");
    expect(out).toContain('"Helvetica Neue", Arial, sans-serif');
  });
  it("drops comments and reads an empty sheet as no rules", () => {
    expect(css('/* a note */ [data-part="pane"] { /* inside */ color: #fff; }')).toBe(`${SCOPE} .pane{color:#fff}`);
    expect(sanitizePackStyle("  /* nothing */ ", SCOPE)).toEqual({ ok: true, css: "", rules: 0 });
  });
  it("restyles First look's note: the card, its badge and its button, with their pseudo states", () => {
    expect(css('[data-part="note"] { background: var(--raised); color: var(--ink); border-radius: 0 }')).toBe(`${SCOPE} .flk{background:var(--raised);color:var(--ink);border-radius:0}`);
    expect(css('[data-part="note-badge"] { color: #fff }')).toBe(`${SCOPE} .flk .flk-badge{color:#fff}`);
    expect(css('[data-part="note-button"]:hover, [data-part="note-button"]:focus-visible { background: #000 }')).toBe(`${SCOPE} .flk .flk-btn:hover,${SCOPE} .flk .flk-btn:focus-visible{background:#000}`);
  });
  it("publishes every part with a selector of the shell's", () => {
    for (const [name, to] of Object.entries(PACK_PARTS)) expect(css(`[data-part="${name}"] { color: #fff }`)).toBe(`${SCOPE} ${to}{color:#fff}`);
  });
});

describe("what a pack cannot say", () => {
  it("cannot hide, move or resize a part, or take away a focus ring", () => {
    for (const prop of ["display", "visibility", "opacity", "position", "transform", "pointer-events", "width", "height", "z-index", "outline", "content", "margin", "inset", "translate", "clip-path", "filter"]) {
      expect(PACK_PROPS.has(prop)).toBe(false);
      expect(errors(`[data-part="sidebar"] { ${prop}: none }`)).toEqual([`rule 1: ${prop} is not a property a pack can set`]);
    }
  });
  it("cannot name anything but a published part", () => {
    for (const sel of [".sidebar", "*", "html", "body", ":root", "a", "#app", '[data-part="settings"]', '[data-part="pane"] *', '[data-part="pane"] > div', '[data-part="pane"]::before', '[data-part="pane"]:has(a)', '[data-part="pane"]:not(.x)', '[data-part="pane"][hidden]', '[data-part=pane]', ""]) {
      expect(errors(`${sel} { color: #fff }`), sel).toHaveLength(1);
    }
    expect(errors('[data-part="settings"] { color: #fff }')[0]).toContain("settings is not a part");
  });
  it("cannot hide, move or take the focus ring off First look's note, and the note has no states", () => {
    for (const part of ["note", "note-badge", "note-button"]) {
      for (const prop of ["display", "opacity", "position", "transform", "outline", "visibility"]) {
        expect(errors(`[data-part="${part}"] { ${prop}: none }`)).toEqual([`rule 1: ${prop} is not a property a pack can set`]);
      }
    }
    expect(errors('[data-part="note"][data-state~="current"] { color: #fff }')).toEqual(["rule 1: note has no state current"]);
    expect(errors('[data-part="note"] .flk-title { color: #fff }')).toHaveLength(1);
  });
  it("cannot use a state a part does not have", () => {
    expect(errors('[data-part="sidebar"][data-state~="current"] { color: #fff }')).toEqual(["rule 1: sidebar has no state current"]);
    expect(errors('[data-part="item"][data-state~="working"] { color: #fff }')).toEqual(["rule 1: item has no state working"]);
  });
  it("cannot load anything: no url(), no at-rule, no escape", () => {
    expect(errors('[data-part="pane"] { background: url(a.png) }')).toEqual(["rule 1: background uses url(), which a pack cannot use"]);
    expect(errors('[data-part="pane"] { background: url(https://x.test/a.png) }')).toEqual(["rule 1: background has a character a pack cannot use"]);
    expect(errors('[data-part="pane"] { background: image-set("a.png" 1x) }')[0]).toContain("image-set()");
    expect(errors('@import "x.css"; [data-part="pane"] { color: #fff }')[0]).toContain("at-rule");
    expect(errors('@media (min-width: 1px) { [data-part="pane"] { color: #fff } }')[0]).toContain("at-rule");
    expect(errors('[data-part="pane"] { color: #fff } @font-face { font-family: x }')[0]).toContain("at-rule");
    expect(errors('[data-part="pane"] { background: u\\72l(x) }')).toEqual(["theme.style cannot contain a backslash"]);
    expect(errors('[data-part="pane"] { color: expression(alert(1)) }')[0]).toContain("expression()");
  });
  it("cannot break out of its rule or its value", () => {
    expect(errors('[data-part="pane"] { color: #fff } } body { display: none')).not.toEqual([]);
    expect(errors('[data-part="pane"] { color: #fff; } body { display: none }')).toEqual(['rule 2: a selector must start with [data-part="…"]', "rule 2: display is not a property a pack can set"]);
    expect(errors('[data-part="pane"] { [data-part="item"] { color: #fff } }')).not.toEqual([]);
    expect(errors('[data-part="pane"] { color: #fff')).toEqual(["theme.style ends inside a rule"]);
    expect(errors('[data-part="pane"] { color: #fff !important }')[0]).toContain("character a pack cannot use");
    expect(errors('[data-part="pane"] { color: </style><script> }')[0]).toContain("character a pack cannot use");
    expect(errors('[data-part="pane"] { color: rgb(0,0,0 }')[0]).toContain("unbalanced");
    expect(errors('[data-part="pane"] { font-family: "Helvetica }')[0]).toContain("unclosed quote");
    expect(errors('[data-part="pane"] { color: var(calc(1)) }')[0]).toContain("var() without a plain name");
    expect(errors('[data-part="pane"] { color: #fff } /* open')).toEqual(["theme.style has an unclosed comment"]);
  });
  it("is bounded, and is text", () => {
    expect(errors(`[data-part="pane"]{color:#fff}`.repeat(PACK_RULES_MAX + 1))[0]).toContain(`more than ${PACK_RULES_MAX} rules`);
    expect(errors(" ".repeat(PACK_STYLE_MAX + 1))[0]).toContain("longer than");
    expect(errors(`[data-part="pane"] { ${"color:#fff;".repeat(25)} }`)[0]).toContain("more than 24 declarations");
    expect(errors('[data-part="pane"] { }')).toEqual(["rule 1: the rule is empty"]);
    for (const bad of [undefined, null, 7, {}, ["a"]]) expect(errors(bad)).toEqual(["theme.style must be text"]);
  });
  it("reports every fault at once, and returns nothing with any of them", () => {
    const r = sanitizePackStyle('[data-part="pane"] { color: #fff } .x { color: #fff } [data-part="item"] { display: none }', SCOPE);
    expect(r).toEqual({ ok: false, errors: ['rule 2: a selector must start with [data-part="…"]', "rule 3: display is not a property a pack can set"] });
  });
});

describe("a stylesheet inside a theme file", () => {
  const file = (style: unknown) => { const f = packFile(BUILTIN_PACKS[0] as (typeof BUILTIN_PACKS)[number]); f.theme.id = "mine"; f.theme.style = style; return f; };

  it("is checked when the file is read, with the rule named", () => {
    const r = parseThemePack(file('[data-part="pane"] { display: none }'));
    expect(r).toEqual({ ok: false, errors: ["style: rule 1: display is not a property a pack can set"] });
  });
  it("is written after the pack's colours, under the pack's own id, and survives a save", () => {
    const r = parseThemePack(file('[data-part="pane-head"] { font-weight: 800 }'));
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(themePackCss(r.pack).split("\n").at(-1)).toBe(':root[data-theme-pack="mine"] .phead{font-weight:800}');
    expect(parseThemePack(packFile(r.pack))).toEqual(r);
  });
  it("leaves a pack without one exactly as it was", () => {
    const plain = BUILTIN_PACKS[0] as (typeof BUILTIN_PACKS)[number];
    expect(plain.style).toBe("");
    expect(packFile(plain).theme).not.toHaveProperty("style");
    expect(themePackCss(plain)).not.toContain(".sidebar");
  });
  it("is in no built-in: Night's lamp and Poster's type are drawn by their frames", () => {
    // frame/frames/lamp/ and frame/frames/poster/ draw them, so the packs carry no stylesheet of their own.
    for (const p of BUILTIN_PACKS) expect(p.style, p.id).toBe("");
    const by = (id: string) => themePackCss(BUILTIN_PACKS.find((p) => p.id === id) as (typeof BUILTIN_PACKS)[number]);
    expect(by("night")).not.toContain("box-shadow");
    expect(by("poster")).not.toContain(".phead");
  });
  it("writes a part with a state as the shell's own selector", () => {
    const r = parseThemePack(file('[data-part="item"][data-state~="current"] { font-weight: 800; border-bottom: 2px solid var(--ink) }'));
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(themePackCss(r.pack)).toContain(':root[data-theme-pack="mine"] .sidebar .sb-item.sel{font-weight:800;border-bottom:2px solid var(--ink)}');
  });
});

describe("the working state", () => {
  it("is the shell's own mark on an app and on a pane", () => {
    expect(css('[data-part="app"][data-state~="working"] { color: #fff }')).toBe(`${SCOPE} .sidebar .app-btn[data-working]{color:#fff}`);
    expect(css('[data-part="pane"][data-state~="working"] { border-color: #fff }')).toBe(`${SCOPE} .pane[data-working]{border-color:#fff}`);
  });
  it("is refused on a part that cannot be working", () => {
    expect(errors('[data-part="item"][data-state~="working"] { color: #fff }')).toEqual(["rule 1: item has no state working"]);
  });
});
