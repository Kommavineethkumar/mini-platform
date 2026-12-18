import { describe, expect, it } from "vitest";
import { DEFAULT_STYLE, STYLE_ATTR, type Style, applyStyle, readStyle, styleElement } from "../src/core/app/look";
import { BRIDGE_CSS, sanitize } from "../src/core/app/sanitize";

const scripts = (html: string) => [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
const styles = (html: string) => [...html.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)];

const APP = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Habits</title>
<style>
:root{--page:#f8f8fa;--card:#ffffff;--text:#18181b;--muted:#71717a;--accent:#6d5efc;--accent-soft:rgba(109,94,252,.12);--danger:#e5484d;--on-accent:#ffffff}
@media (prefers-color-scheme: dark){:root{--page:#0f0f12;--muted:#a1a1aa;--accent:#8b7dff}}
.dark{--accent:#8b7dff;--muted:#a1a1aa;--page:#0f0f12}
.btn{background:var(--accent);color:var(--on-accent)}
.chip{--accent:#ff0000}
</style>
</head>
<body>
<main id="app"></main>
<script>const a = 1;</script>
<script>console.log(a + 1)</script>
</body>
</html>`;

describe("sanitize: scripts", () => {
  it("merges 2 inline scripts into 1, in document order, where the last one was", () => {
    const { html, notes } = sanitize(APP);
    const found = scripts(html);
    expect(found).toHaveLength(1);
    const body = found[0]?.[1] ?? "";
    expect(body.indexOf("const a = 1;")).toBeLessThan(body.indexOf("console.log(a + 1)"));
    expect(html.indexOf("<main")).toBeLessThan(html.indexOf("<script>"));
    expect(notes).toContain("Merged 2 scripts into one.");
  });

  it("removes a script with src and notes it", () => {
    const { html, notes } = sanitize(
      `<html><head><script src="https://cdn.example.com/x.js"></script></head><body><script>run()</script></body></html>`,
    );
    expect(html).not.toContain("cdn.example.com");
    expect(scripts(html).map((m) => m[1])).toEqual(["run()"]);
    expect(notes).toContain("Removed a script that loaded from a link.");
  });

  it("leaves a data block alone and does not merge it into the code", () => {
    const src = `<html><head></head><body><script type="application/json" id="seed">{"a":1}</script><script>x()</script><script>y()</script></body></html>`;
    const { html } = sanitize(src);
    expect(html).toContain(`<script type="application/json" id="seed">{"a":1}</script>`);
    expect(scripts(html)).toHaveLength(2);
  });

  it("does not move or touch a <style> written inside a script string", () => {
    const src = `<html><head></head><body><script>el.innerHTML = "<style>.x{--accent:red}</style>";</script></body></html>`;
    const { html } = sanitize(src);
    expect(html).toContain(`el.innerHTML = "<style>.x{--accent:red}</style>";`);
    expect(styles(html.replace(/<script\b[\s\S]*?<\/script>/gi, ""))).toHaveLength(1);
  });
});

describe("sanitize: variables Mini already defines", () => {
  it("removes --accent: and --muted: from :root, dark media and .dark blocks, and keeps --page:", () => {
    const { html, notes } = sanitize(APP);
    const css = styles(html)[0]?.[2] ?? "";
    const theme = css.slice(0, css.indexOf(".btn"));
    expect(theme).not.toMatch(/--accent\s*:/);
    expect(theme).not.toMatch(/--muted\s*:/);
    expect(theme).not.toMatch(/--danger\s*:/);
    expect(theme).not.toMatch(/--on-accent\s*:/);
    expect(theme).toContain("--page:#f8f8fa");
    expect(theme).toContain("--page:#0f0f12");
    expect(theme).toContain("--accent-soft:rgba(109,94,252,.12)");
    expect(notes).toContain("Removed the app's own --accent, --danger, --muted, --on-accent so Mini's colours apply.");
  });

  it("keeps uses of the names and local overrides outside theme blocks", () => {
    const css = styles(sanitize(APP).html)[0]?.[2] ?? "";
    expect(css).toContain(".btn{background:var(--accent);color:var(--on-accent)}");
    expect(css).toContain(".chip{--accent:#ff0000}");
  });

  it("handles [data-theme] blocks and ignores braces inside comments and strings", () => {
    const src = `<html><head><style>/* { */ [data-theme="dark"]{content:"}";--accent:#000;--page:#111}</style></head><body></body></html>`;
    const css = styles(sanitize(src).html)[0]?.[2] ?? "";
    expect(css).toBe(`/* { */ [data-theme="dark"]{content:"}";--page:#111}`);
  });
});

describe("sanitize: theme bridge", () => {
  it("is the last <style>, the last child of <head>, and declares no --accent (no cycle)", () => {
    const { html } = sanitize(APP);
    const all = styles(html);
    const bridge = all[all.length - 1];
    expect(bridge?.[1]).toContain("data-mini-bridge");
    expect(bridge?.[2]).toContain(BRIDGE_CSS);
    expect(bridge?.[2]).not.toMatch(/--accent\s*:/);
    expect(html).toMatch(/<style data-mini-bridge>[\s\S]*?<\/style><\/head>/);
  });

  it("moves styles the model put in <body> into <head>, before the bridge", () => {
    const src = `<html><head><title>x</title></head><body><style>.late{color:red}</style><p>hi</p></body></html>`;
    const { html, notes } = sanitize(src);
    const all = styles(html);
    expect(all.map((m) => m[2])).toEqual([".late{color:red}", `\n${BRIDGE_CSS}\n`]);
    expect(html.indexOf(".late")).toBeLessThan(html.indexOf("</head>"));
    expect(notes).toContain("Moved a style into the head.");
  });

  it("makes a <head> when there is none", () => {
    const { html } = sanitize(`<!doctype html><html><body><p>hi</p></body></html>`);
    expect(html).toMatch(/^<!doctype html><html><head><style data-mini-bridge>[\s\S]*<\/style><\/head><body>/);
  });

  it("is idempotent: sanitising its own output changes nothing", () => {
    const once = sanitize(APP).html;
    const twice = sanitize(once);
    expect(twice.html).toBe(once);
    expect(twice.notes).toEqual([]);
    expect(styles(twice.html).filter((m) => m[1]?.includes("data-mini-bridge"))).toHaveLength(1);
  });
});

describe("sanitize: head overrides", () => {
  it("strips <meta http-equiv> and <base>, and keeps other meta tags", () => {
    const src = `<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src *"><base href="https://evil.example/"></head><body></body></html>`;
    const { html, notes } = sanitize(src);
    expect(html).not.toMatch(/http-equiv/i);
    expect(html).not.toMatch(/<base\b/i);
    expect(html).toContain(`<meta charset="utf-8">`);
    expect(notes).toEqual(["Removed a <meta http-equiv> tag.", "Removed the <base> tag."]);
  });
});

describe("sanitize: the app's style element", () => {
  const STYLE: Style = { layout: "board", accent: "teal", density: "compact", display: "book" };
  const THEME = ":root{--page:#fafafa;--accent:#c0362c}";
  const STYLED = applyStyle(
    `<!doctype html><html><head><meta charset="utf-8"><title>Notes</title><style>${THEME}.board{display:grid}</style></head><body><p>Hi</p><style>.late{color:red}</style><script>const a = 1;</script></body></html>`,
    STYLE,
  );
  const marked = (html: string) => styles(html).filter(([, attrs]) => (attrs ?? "").includes(STYLE_ATTR));

  it("keeps the code-written element whole, once, with its dark accent, and still adds the bridge and drops the app's own --accent", () => {
    const { html } = sanitize(STYLED);
    expect(marked(html)).toHaveLength(1);
    expect(html).toContain(styleElement(STYLE));
    expect(html).toContain("data-mini-bridge");
    expect(html).not.toContain("--accent:#c0362c");
    expect(html.indexOf(".late{color:red}")).toBeLessThan(html.indexOf("</head>"));
  });

  it("is a fixed point", () => {
    const once = sanitize(STYLED).html;
    const twice = sanitize(once);
    expect(twice.html).toBe(once);
    expect(twice.notes).toEqual([]);
  });

  it("rewrites a marked element the model edited or added from its four words alone", () => {
    const hostile = STYLED.replace(styleElement(STYLE), `<style ${STYLE_ATTR}="dashboard red">body{background:url(https://x.test/a.png)}@import "https://x.test/b.css";</style>`).replace(
      "</body>",
      `<style ${STYLE_ATTR}="canvas">.x{color:red}</style></body>`,
    );
    const { html } = sanitize(hostile);
    expect(html).not.toContain("x.test");
    expect(html).not.toContain(".x{color:red}");
    expect(marked(html)).toHaveLength(1);
    expect(readStyle(html)).toEqual({ ...DEFAULT_STYLE, layout: "dashboard", accent: "red" });
    expect(html).toContain(styleElement({ ...DEFAULT_STYLE, layout: "dashboard", accent: "red" }));
  });

  it("does not count or touch the marker inside a script, and adds no element to an app made before styles", () => {
    const src = `<!doctype html><html><head><style>.a{color:red}</style></head><body><script>const s = '<style ${STYLE_ATTR}="board">x</style>';</script></body></html>`;
    const { html } = sanitize(src);
    expect(readStyle(html)).toBeNull();
    expect(marked(html.replace(/<script\b[\s\S]*?<\/script>/gi, ""))).toHaveLength(0);
    expect(html).toContain(`const s = '<style ${STYLE_ATTR}="board">x</style>';`);
  });
});

describe("sanitize: the retired look block", () => {
  const page = (head: string) => `<!doctype html><html><head>${head}</head><body><p>Hi</p></body></html>`;

  it("removes a look block the model wrote, closed or not, and keeps the app's own styles", () => {
    const closed = sanitize(page('<style data-mini-look="layout=focus">:root{--page:#001133}</style><style>.x{color:red}</style>'));
    expect(closed.html).not.toContain("data-mini-look");
    expect(closed.html).not.toContain("#001133");
    expect(closed.html).toContain(".x{color:red}");
    const open = sanitize(page("<style data-mini-look>:root{--page:#001133}"));
    expect(open.html).not.toContain("data-mini-look");
  });

  it("leaves a look string inside a script alone, and keeps the code-written style element", () => {
    const script = '<script>const s = "<style data-mini-look>x</style>";</script>';
    const html = sanitize(applyStyle(page(script), DEFAULT_STYLE)).html;
    expect(html).toContain(script);
    expect(readStyle(html)).toEqual(DEFAULT_STYLE);
  });
});

describe("sanitize: the kit helpers a new app calls", () => {
  const app = (script: string) => `<!doctype html><html><head><title>T</title></head><body><ul id="l"></ul><script>${script}</script></body></html>`;

  it("adds the helpers a new app's script calls, after the model's own code, and only once", () => {
    const script = 'const items = load("items", demo([{ name: "Rent" }]));\nsave("items", items);';
    const once = sanitize(applyStyle(app(script), DEFAULT_STYLE)).html;
    const body = scripts(once)[0]?.[1] ?? "";
    expect(body.startsWith(script)).toBe(true);
    for (const name of ["load", "save", "demo", "uid"]) expect(body).toContain(`function ${name}(`);
    expect(body).not.toContain("function days(");
    expect(sanitize(once).html).toBe(once);
  });

  it("keeps a helper the app declares itself, and gives an app made before styles the helper an edit called", () => {
    const own = sanitize(applyStyle(app("function uid() { return 1; }\nuid();"), DEFAULT_STYLE)).html;
    expect(own.match(/function uid\(/g)).toHaveLength(1);
    const old = sanitize(app('save("x", 1);')).html;
    expect(old.match(/function save\(/g)).toHaveLength(1);
    expect(old).not.toContain(STYLE_ATTR);
    expect(sanitize(app("function save(k, v) {}\nsave(1, 2);")).html.match(/function save\(/g)).toHaveLength(1);
  });

  it("keeps a helper the app declares later in a list, on the same line or the next", () => {
    for (const script of [
      'let items = [], uid = () => 1;\nuid();',
      "const items = [],\n  uid = () => 1;\nuid();",
      'const a = { b: "x,y" }, save = (k, v) => v;\nsave("k", 1);',
      "var a = 1\n  , load = (k, f) => f;\nload(\"k\", 1);",
    ]) {
      const html = sanitize(applyStyle(app(script), DEFAULT_STYLE)).html;
      expect(html).not.toMatch(/function (uid|save|load)\(/);
    }
  });

  it("still adds a helper whose name only appears after a list has ended", () => {
    const html = sanitize(applyStyle(app("const a = 1, b = 2;\nconst x = { uid: 1 };\nuid();"), DEFAULT_STYLE)).html;
    expect(html).toContain("function uid(");
  });

  it("does not add helpers for a call that is only text in the markup", () => {
    const html = sanitize(applyStyle(app("const n = 1;").replace("<ul", '<p>uid() and save(x)</p><ul'), DEFAULT_STYLE)).html;
    expect(html).not.toContain("function uid(");
  });
});
