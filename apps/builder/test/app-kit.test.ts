import { FRAME_CSS } from "../src/core/app/kitFrame";
// The app kit (core/app/kit.ts): the stylesheet Mini supplies to every generated html app. It must be in the preview and in
// the installed page, before the app's own styles, and the prompt must describe exactly what it holds. A new app (with
// the style element look.ts writes) always gets all of it; an app made before styles keeps the look it had.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STILL_CSS } from "../src/core/app/calm";
import { checkApp } from "../src/core/app/check";
import {
  APP_KIT_ATTR,
  APP_KIT_CLASSES,
  APP_KIT_CSS,
  APP_KIT_FRAME_CLASSES, APP_KIT_PART_CLASSES,
  APP_KIT_LAYOUT_VARS,
  APP_KIT_VARS,
  appKitCss,
  appKitStyle,
  ownedByApp, APP_TONE_VARS } from "../src/core/app/kit";
import { SELECT_CSS, TONES } from "../src/core/app/kitLook";
import { ROOM_CSS } from "../src/core/app/kitRoom";
import { WIDE_CSS } from "../src/core/app/wideRoom";
import { DEFAULT_STYLE, STYLE_ATTR, type Style, applyStyle, styleCss } from "../src/core/app/look";
import { systemPrompt } from "../src/core/app/prompt";
import { BRIDGE_CSS, KIT_OWNED_VARS, sanitize } from "../src/core/app/sanitize";
import { sizesByText } from "../src/core/app/textRoom";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const SCRIPT = "document.getElementById('add').addEventListener('click', () => { document.title = 'x'; });";
const page = (style: string, body = '<main class="page"><button id="add" class="button primary">Add</button></main>') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tasks</title>
<style>${style}</style>
</head>
<body>
${body}
<script>
${SCRIPT}
</script>
</body>
</html>`;

/** An app as the prompt asks for it: no variables, no base styles, only its own rule, and the style element. */
const NEW_APP = applyStyle(page(".board{display:grid;gap:12px;color:var(--text)}"), DEFAULT_STYLE);
/** An app made before the kit: its own palette, light and dark, and its own card, button, row and empty state. */
const OLD_APP = page(
  ':root{--page:#f8f8fa;--card:#ffffff;--border:#e8e8ee;--text:#18181b}:root.dark,:root[data-theme="dark"]{--page:#0f0f12}' +
    "body{margin:0;background:var(--page)}.card{background:var(--card)}.btn{height:36px}.list .item{padding:12px;border-bottom:1px solid var(--border)}.empty{text-align:center}",
  '<div class="card"><button id="add" class="btn">Add</button><ul class="list"><li class="item">One</li></ul></div>',
);
/** A new app that writes partial rules for kit classes: a narrow selector, one inside a media query, a whole class. */
const PARTIAL = (style: Style = DEFAULT_STYLE) =>
  applyStyle(page(".list .item{padding:6px 0}@media (max-width:600px){.item{gap:4px}.button{min-height:44px}}.empty{color:var(--text)}"), style);

function installed(html: string): string {
  const draft: Draft = { ...draftOf("focus"), app: { html, header: { name: "Tasks", description: "A list.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } };
  return unzipStored(installPackage(draft))["ui/index.html"] ?? "";
}
const preview = (html: string, theme: "light" | "dark" = "light") => buildAppDoc(html, { theme });

/** The whole kit with what it does in a small window, and as a page holds it: its text sizes follow the size people chose. */
const WHOLE_KIT = [APP_KIT_CSS, SELECT_CSS, ...WIDE_CSS, ...ROOM_CSS].join("\n"), inPage = (css: string) => sizesByText([css, ...STILL_CSS].join("\n")), KIT_IN_PAGE = inPage(WHOLE_KIT);
const kitOf = (doc: string) => new RegExp(`<style ${APP_KIT_ATTR}>\\n([\\s\\S]*?)\\n</style>`).exec(doc)?.[1];
/** Every class name a selector of `css` uses, the theme's own (`:root.dark`, `:not(.light)`) aside. Declarations hold no `.name` that starts with a letter. */
const classesIn = (css: string) => [...new Set([...css.matchAll(/(?<!:root|:not\()\.([a-z][a-z-]*)(?=[^{}]*\{)/g)].map((m) => m[1] ?? ""))];
const declared = (block: string) => [...block.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);

describe("the kit stylesheet", () => {
  it("stays small", () => {
    expect(new TextEncoder().encode(APP_KIT_CSS).length).toBeLessThan(17 * 1024);
  });

  it("defines exactly the classes the prompt teaches, the ones the page structures use, and .wide for older apps", () => {
    const expected = [...APP_KIT_CLASSES.map(([name]) => name), ...APP_KIT_FRAME_CLASSES, ...APP_KIT_PART_CLASSES, "wide"];
    expect([...new Set([...classesIn(APP_KIT_CSS), ...classesIn(FRAME_CSS.join("\n"))])].sort()).toEqual(expected.sort());
  });

  it("uses only the colour variables it tells apps about and the layout variables look.ts sets, each of those with a fallback", () => {
    const used = [...new Set([...APP_KIT_CSS.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1] ?? ""))];
    // The tones and what a part is given on itself (its tone, how full a meter is, the lead panel's colours) are the kit's own. `--mini-saves` is set by saving.ts.
    const parts = [...Object.keys(TONES).map((tone) => `--tone-${tone}`), ...Object.keys(TONES).flatMap((tone) => [`--tone-${tone}-light`, `--tone-${tone}-mid`]), ...APP_TONE_VARS, "--tone", "--v", "--mini-saves"];
    const known = new Set<string>([...APP_KIT_VARS, ...APP_KIT_LAYOUT_VARS, ...parts]);
    expect(used.filter((v) => !known.has(v))).toEqual([]);
    for (const name of APP_KIT_LAYOUT_VARS) {
      expect(APP_KIT_CSS, name).toContain(`var(${name},`);
      expect(APP_KIT_CSS, name).not.toMatch(new RegExp(`var\\(${name}\\)`));
    }
  });

  it("never declares the colours that are Mini's own, so the shell's accent reaches an app made before styles", () => {
    for (const name of KIT_OWNED_VARS) expect(APP_KIT_CSS).not.toMatch(new RegExp(`${name}\\s*:`));
  });

  it("every variable an app may use is Mini's own, or declared by the kit and mapped by the bridge", () => {
    const own = declared(APP_KIT_CSS);
    const bridged = declared(BRIDGE_CSS);
    for (const name of APP_KIT_VARS) {
      if ((KIT_OWNED_VARS as readonly string[]).includes(name)) continue;
      expect(own).toContain(name);
      expect(bridged).toContain(name);
    }
  });

  it("gives the dark values under the system setting unless .light, and under .dark and data-theme", () => {
    const system = /@media \(prefers-color-scheme:dark\)\{:root:not\(\.light\)\{([^}]*)\}\}/.exec(APP_KIT_CSS)?.[1];
    const forced = /:root\.dark,:root\[data-theme="dark"\]\{([^}]*)\}/.exec(APP_KIT_CSS)?.[1];
    expect(system).toBe("--page:#0f0f12;--card:#17171c;--border:#2a2a33;--text:#f4f4f5");
    expect(forced).toBe(system);
    expect(/^:root\{([^}]*)\}/.exec(APP_KIT_CSS)?.[1]).toContain("--page:#f8f8fa;--card:#ffffff;--border:#e8e8ee;--text:#18181b");
  });

  it("keeps the calm base: the 14px body, the 760px column, 36px buttons and 40px fields, one primary", () => {
    expect(APP_KIT_CSS).toContain("font:400 14px/1.5");
    expect(APP_KIT_CSS).toContain(".page{max-width:var(--page-max,760px)");
    expect(APP_KIT_CSS).toContain("min-height:var(--control,36px)");
    expect(APP_KIT_CSS).toContain("min-height:var(--field,40px)");
    expect(APP_KIT_CSS).toContain(".button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}");
    expect(APP_KIT_CSS).toContain(":focus-visible{outline:2px solid var(--accent)");
    expect(appKitStyle(NEW_APP)).toContain("prefers-reduced-motion:reduce");
  });

  it("shares no class name with Mini's own kit, so none of its rules reach a generated app", () => {
    const shared = ["tokens", "tactile", "keyboard", "flow", "linux"].map((f) => readFileSync(new URL(`../node_modules/@mini/kit/src/${f}.css`, import.meta.url), "utf8")).join("\n");
    for (const name of classesIn(APP_KIT_CSS)) {
      // A rule that needs one of Mini's classes next to the name (`.btn.primary`, `:not(.primary, .danger)`) cannot match here.
      const bare = [...shared.matchAll(new RegExp(`([^{}\\n]{0,80})\\.${name}(?![\\w-])`, "g"))].filter((m) => !/(?:\.[\w-]+|:not\([^)]*)$/.test(m[1] ?? ""));
      expect(bare.map((m) => m[0]), name).toEqual([]);
    }
  });
});

describe("what the big test apps showed", () => {
  /** The declarations of the rule with exactly this selector. */
  const rule = (selector: string) => APP_KIT_CSS.split("\n").find((line) => line.startsWith(`${selector}{`))?.slice(selector.length + 1, -1) ?? "";

  it("names in a list start at one left edge, and choosing a row moves nothing in it", () => {
    expect(rule(".item>:where(.button.grow)")).toContain("justify-content:start;text-align:start");
    const chosen = rule('.item[aria-current="true"],.item[aria-selected="true"]');
    expect(chosen).toContain("background:");
    expect(chosen).not.toMatch(/padding|margin|border/);
    // A tag keeps its 4.5:1 there: it sits on the card's colour, not on its tint over the fill.
    expect(rule(':where(.item[aria-current="true"],.item[aria-selected="true"]) .tag')).toBe("background:var(--card)");
    expect(APP_KIT_CSS.indexOf(") .tag{")).toBeGreaterThan(APP_KIT_CSS.indexOf("\n.tag{"));
  });

  it("a dialog spaces its heading, fields and buttons, and fits two columns of fields", () => {
    expect(rule(":where(.dialog[open],.dialog>form)")).toMatch(/display:grid;.*minmax\(0,1fr\).*gap:16px/);
    // 24px of padding and 1px of border on each side.
    const inside = Number(/width:min\((\d+)px/.exec(rule(".dialog:where(:has(.form-grid))"))?.[1]) - 50;
    const [, column, gap] = /minmax\((\d+)px,1fr\)\);gap:(\d+)px/.exec(rule(".form-grid")) ?? [];
    expect(inside).toBeGreaterThanOrEqual(2 * Number(column) + Number(gap));
    expect(rule(":where(.dialog) .table-wrap")).toBe("max-height:50vh");
    // A dialog that is not open stays closed: `display` is only for the open one.
    expect(APP_KIT_CSS).not.toMatch(/(?:^|[,(\n])\.dialog(?:[,)][^{\n]*)?\{[^}]*display/);
  });

  it("a closed toast keeps its words for a screen reader and its buttons out of Tab's way, with the mark older apps set too", () => {
    expect(rule(".toast:not([data-shown],[data-open]) :is(button,a)")).toBe("visibility:hidden");
    expect(rule(".toast[data-shown],.toast[data-open]")).toContain("opacity:1");
    expect(rule(".toast")).not.toContain("visibility");
    // Not `data-open`: apps mark their own openers with it, and a press on Undo would reach the handler for those.
    expect(APP_KIT_CLASSES.find(([name]) => name === "toast")?.[1]).toMatch(/data-shown shows it$/);
  });

  it("every lane is as tall as the longest, also where the app aligns its lanes to the top", () => {
    expect(rule(".lane")).toContain("align-self:stretch");
  });

  it("a one-line text box is one line tall, a third heading is small, and a tick box is ready", () => {
    expect(rule('textarea.field[rows="1"]')).toContain("min-height:var(--field,40px)");
    expect(rule("h3")).toBe("margin:0;font-size:14px;font-weight:600;line-height:1.4");
    const box = ':where(input[type="checkbox"],input[type="radio"])';
    const size = Number(/width:(\d+)px/.exec(rule(box))?.[1]);
    expect(size + 2 * Number(/inset:-(\d+)px/.exec(rule(`${box}::before`))?.[1])).toBe(28);
    // An empty one is drawn in the app's colours: some browsers draw it white, also in the dark.
    expect(rule(':where(input[type="checkbox"]:not(:checked,:indeterminate),input[type="radio"]:not(:checked))')).toContain("appearance:none;border:1.5px solid var(--muted)");
  });

  it("an app made before styles gets none of it", () => {
    const css = appKitCss(page(""));
    for (const added of ["[data-shown]", ":where(", "h3{", ".lane", 'rows="1"']) expect(css).not.toContain(added);
    expect(css).toContain(".dialog{width:min(440px,calc(100vw - 32px))");
  });
});

describe("the kit in the page", () => {
  it("is in the preview and in the installed page, the same text", () => {
    expect(kitOf(preview(NEW_APP))).toBe(KIT_IN_PAGE);
    expect(kitOf(installed(NEW_APP))).toBe(KIT_IN_PAGE);
  });

  it("comes after Mini's tokens, then the style element, then the app's own styles, then the bridge, in both", () => {
    for (const doc of [preview(NEW_APP), installed(NEW_APP)]) {
      const kit = doc.indexOf(`<style ${APP_KIT_ATTR}>`);
      const style = doc.indexOf(`<style ${STYLE_ATTR}=`);
      const own = doc.indexOf(".board{display:grid");
      const bridge = doc.indexOf("data-mini-bridge");
      expect(kit).toBeGreaterThan(0);
      expect(kit).toBeLessThan(style);
      expect(style).toBeLessThan(own);
      expect(own).toBeLessThan(bridge);
      expect(doc.match(new RegExp(APP_KIT_ATTR, "g"))).toHaveLength(1);
      expect(doc.match(new RegExp(`<style ${STYLE_ATTR}=`, "g"))).toHaveLength(1);
      expect(doc).toContain(styleCss(DEFAULT_STYLE));
    }
    const previewDoc = preview(NEW_APP);
    expect(previewDoc.indexOf("--ground")).toBeLessThan(previewDoc.indexOf(`<style ${APP_KIT_ATTR}>`));
    const installedDoc = installed(NEW_APP);
    expect(installedDoc.indexOf("/shared/v1/kit.css")).toBeLessThan(installedDoc.indexOf(`<style ${APP_KIT_ATTR}>`));
  });

  it("the dark preview carries the dark values and switches the page to dark", () => {
    const doc = preview(NEW_APP, "dark");
    expect(kitOf(doc)).toContain(':root.dark,:root[data-theme="dark"]{--page:#0f0f12');
    expect(doc).toContain('"theme":"dark"');
  });

  it("an app that defines no variables and no base styles passes the checks", () => {
    expect(checkApp(sanitize(NEW_APP).html, { icon: "list" })).toEqual([]);
  });
});

describe("a new app that writes rules for kit classes", () => {
  it("keeps every base rule, whatever selector or media query it used", () => {
    expect(ownedByApp(PARTIAL())).toEqual({ classes: [], base: false });
    expect(appKitCss(PARTIAL())).toBe(WHOLE_KIT);
    for (const doc of [preview(PARTIAL()), installed(PARTIAL())]) {
      const kit = kitOf(doc) ?? "";
      expect(kit).toBe(KIT_IN_PAGE);
      for (const name of ["item", "button", "primary", "empty"]) expect(classesIn(kit), name).toContain(name);
      // Base first, the app's own rules after it.
      expect(doc.indexOf(`<style ${APP_KIT_ATTR}>`)).toBeLessThan(doc.indexOf(".list .item{padding:6px 0}"));
    }
  });

  it("the same page without the style element is treated as an app made before styles", () => {
    const old = PARTIAL().replace(new RegExp(`<style ${STYLE_ATTR}=[^>]*>[\\s\\S]*?</style>`), "");
    expect(ownedByApp(old).classes).toEqual(["button", "item", "empty"]);
  });
});

describe("an app made before the kit", () => {
  it("is seen to style itself", () => {
    expect(ownedByApp(OLD_APP)).toEqual({ classes: ["item", "empty"], base: true });
    expect(ownedByApp(NEW_APP)).toEqual({ classes: [], base: false });
  });

  it("gets no kit rule for a class it has its own rule for, and no base rules, so its look does not change", () => {
    const css = appKitCss(OLD_APP);
    expect(classesIn(css)).not.toContain("item");
    expect(classesIn(css)).not.toContain("empty");
    expect(css).not.toContain("box-sizing:border-box}");
    expect(css).not.toMatch(/(^|\n)h1\{/);
    // What it does not style itself is still there, and so are the variables.
    expect(classesIn(css)).toContain("panel");
    expect(css).toContain("--page:#f8f8fa");
    expect(css).not.toContain(ROOM_CSS[1]);
    expect(kitOf(preview(OLD_APP))).toBe(inPage(css));
    expect(kitOf(installed(OLD_APP))).toBe(inPage(css));
  });

  it("its own styles still come after the kit, and it gets no style element", () => {
    for (const doc of [preview(OLD_APP), installed(OLD_APP)]) {
      expect(doc.indexOf(`<style ${APP_KIT_ATTR}>`)).toBeLessThan(doc.indexOf(".card{background:var(--card)}"));
      expect(doc).not.toContain(`<style ${STYLE_ATTR}`);
    }
  });

  it("a class that only works on another goes with it", () => {
    const css = appKitCss(page(".button{height:30px}"));
    for (const name of ["button", "primary", "quiet", "danger", "icon"]) expect(classesIn(css)).not.toContain(name);
    expect(classesIn(css)).toContain("field");
  });

  it("a second class or a state on a kit class is not a rule of its own for it", () => {
    expect(ownedByApp(page(".item.done{opacity:.6}.item:hover{color:var(--accent)}.button.big{min-height:44px}")).classes).toEqual([]);
  });

  it("the kit's own element and the bridge are not read as the app's styles", () => {
    expect(ownedByApp(preview(page(".board{gap:1px}")).replace(/<style>[\s\S]*?<\/style>/g, ""))).toEqual({ classes: [], base: false });
  });

  it("appKitStyle without a page is the whole kit", () => {
    expect(appKitStyle()).toBe(`<style ${APP_KIT_ATTR}>\n${KIT_IN_PAGE}\n</style>`);
  });
});

describe("the prompt and the kit", () => {
  it("the system prompt names no class the kit lacks and no variable an app may not use", () => {
    const prompt = systemPrompt();
    const kitClasses = new Set(classesIn([APP_KIT_CSS, ...FRAME_CSS].join("\n")));
    const named = [...new Set([...prompt.matchAll(/(?<![\w)])\.([a-z][a-z-]*)\b/g)].map((m) => m[1] ?? ""))];
    expect(named.filter((n) => !kitClasses.has(n))).toEqual([]);
    const vars = [...new Set([...prompt.matchAll(/(--[a-z][\w-]*)/g)].map((m) => m[1] ?? ""))];
    const may = new Set<string>([...APP_KIT_VARS, ...Object.keys(TONES).flatMap((tone) => [`--tone-${tone}`, `--tone-${tone}-light`, `--tone-${tone}-mid`]), ...APP_TONE_VARS, "--r-panel", "--r-control", "--r-field", "--v"]);
    expect(vars.filter((v) => !may.has(v))).toEqual([]);
  });

  it("does not ask the model to write the palette, the base styles or a look", () => {
    const prompt = systemPrompt();
    for (const old of ["#f8f8fa", "#0f0f12", "prefers-color-scheme", "System font stack", "14px radius", "data-mini-look"]) expect(prompt).not.toContain(old);
  });
});
