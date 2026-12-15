import { describe, expect, it } from "vitest";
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
