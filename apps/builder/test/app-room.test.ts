// @vitest-environment happy-dom
// Made apps in a small window and with larger text (docs/design/builder-room.md).
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { appKitCss } from "../src/core/app/kit";
import { ROOM_CSS } from "../src/core/app/kitRoom";
import { applyStyle, DEFAULT_STYLE } from "../src/core/app/look";
import { sanitize } from "../src/core/app/sanitize";
import { bootTextRoom, pageByText, sizesByText } from "../src/core/app/textRoom";
import { DEFAULT_BLUEPRINT, draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const T = "var(--text-scale,1)";

describe("text sizes follow the size people chose", () => {
  it.each([
    ["a{font-size:13px}", `a{font-size:calc(13px*${T})}`],
    ["a { font-size: 13px !important; color: red }", `a { font-size: calc(13px*${T}) !important; color: red }`],
    ["a{font-size:clamp(18px, 4vw, 28px)}", `a{font-size:calc(clamp(18px, 4vw, 28px)*${T})}`],
    ["a{font:600 13px/1.4 system-ui}", `a{font:600 calc(13px*${T})/1.4 system-ui}`],
    ["a{line-height:18px}", `a{line-height:calc(18px*${T})}`],
    ["a{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}", `a{grid-template-columns:repeat(auto-fit,minmax(min(100%,calc(140px*${T})),1fr))}`],
    ["a{grid-template-columns:repeat(auto-fill, minmax(min(220px, 100%), 1fr))}", `a{grid-template-columns:repeat(auto-fill, minmax(min(100%,calc(220px*${T})), 1fr))}`],
  ])("%s", (css, got) => expect(sizesByText(css)).toBe(got));

  it.each([
    "a{font-size:1.2em}", "a{font-size:inherit}", "a{font-size:var(--big)}", "a{line-height:1.5}", "a{font:inherit}",
    // A clock or a figure is large already, and 1px hides words that are for a screen reader.
    "a{font-size:52px}", "a{font-size:clamp(38px, 11vw, 58px)}", "a{font-size:1px}",
    "a{width:130px;padding:12px}", "/* a{font-size:13px} */", "a{grid-template-columns:repeat(3,minmax(0,1fr))}",
  ])("leaves %s", (css) => expect(sizesByText(css)).toBe(css));

  it("is done once however often it runs", () => {
    const once = sizesByText("a{font-size:13px;font:600 13px/18px x;line-height:18px}b{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}");
    expect(sizesByText(once)).toBe(once);
  });

  it("reads an app's style elements and style attributes, in its script too, and moves no line", () => {
    const page = '<style>\n.a{font-size:13px}\n</style>\n<p style="font-size:12px">A</p>\n<script>\nconst size = "font-size: 13px";\nbox.innerHTML = `<b style="font-size:11px">${x}</b>`;\n</script>';
    const got = pageByText(page);
    expect(got).toContain(`.a{font-size:calc(13px*${T})}`);
    expect(got).toContain(`<p style="font-size:calc(12px*${T})">`);
    expect(got).toContain(`<b style="font-size:calc(11px*${T})">`);
    expect(got).toContain('const size = "font-size: 13px";');
    expect(got.split("\n").length).toBe(page.split("\n").length);
  });
});

const NEW_APP = applyStyle('<!doctype html><html><head><title>List</title><style>.mine{font-size:15px}@media (max-width:700px){.mine{color:red}}</style></head><body><main class="page"><h1>List</h1></main><script>const x = 1;</script></body></html>', DEFAULT_STYLE);
const installed = (html: string) => unzipStored(installPackage({ ...draftOf(DEFAULT_BLUEPRINT), name: "List", app: { html: sanitize(html).html, header: { name: "List", icon: "list", description: "", permissions: [], uses: [] }, turns: [], head: 0 } } as unknown as Draft))["ui/index.html"] ?? "";

describe("the page of a made app", () => {
  it("has its sizes and the part that keeps its breakpoints in step, in the preview and where it is installed", () => {
    for (const doc of [buildAppDoc(NEW_APP, { channel: "c", dark: false, textScale: 1.3 } as never), installed(NEW_APP)]) {
      expect(doc).toContain(`.mine{font-size:calc(15px*${T})}`);
      expect(doc).toContain("bootTextRoom");
      expect(doc.indexOf("bootTextRoom")).toBeLessThan(doc.indexOf("const x = 1"));
    }
  });

  it("what a small window needs is in every styled app's kit, and touches only small windows", () => {
    expect(appKitCss(NEW_APP).endsWith(ROOM_CSS.join("\n"))).toBe(true);
    expect(ROOM_CSS.filter((rule) => !rule.startsWith("@media (max-width:480px)"))).toHaveLength(1);
    // The model's app is styled after it, so an app can still say otherwise.
    const doc = installed(NEW_APP);
    expect(doc.indexOf(".toast{width:max-content}")).toBeLessThan(doc.indexOf(".mine{"));
  });
});

describe("with larger text the breakpoints come sooner", () => {
  const root = document.documentElement;
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const queries = () => [...document.styleSheets].flatMap((s) => [...s.cssRules]).flatMap((r) => ("media" in r ? [(r as CSSMediaRule).media.mediaText] : []));
  afterEach(() => { root.removeAttribute("style"); document.head.innerHTML = ""; });

  it("by as much as the text is larger, and goes back", async () => {
    const asked: string[] = [];
    window.matchMedia = ((q: string) => { asked.push(q); return { matches: false } as MediaQueryList; }) as typeof window.matchMedia;
    document.head.innerHTML = "<style>@media (max-width: 700px){a{color:red}}@media (prefers-reduced-motion: reduce){a{color:blue}}</style>";
    let drawn = 0;
    window.addEventListener("resize", () => { drawn++; });
    bootTextRoom(window as never);
    window.matchMedia("(max-width: 600px)");
    expect(queries()[0]).toContain("700px");
    root.style.setProperty("--text-scale", "1.3");
    await settle();
    expect(queries()[0]).toContain("910px");
    expect(queries()[1]).toContain("reduce");
    expect(drawn).toBe(1);
    window.matchMedia("(max-width: 600px)");
    window.matchMedia("(400px <= width)");
    expect(asked).toEqual(["(max-width: 600px)", "(max-width: 780px)", "(520px <= width)"]);
    root.style.setProperty("--text-scale", "0.9");
    await settle();
    expect(queries()[0]).toContain("700px");
  });
});

describe("what Mini adds to a made app", () => {
  // These carry their own styles into the page, and an app may not have Mini's type sizes.
  const app = "../src/core/app/", sdk = "../../../sdk/js/src/";
  it.each([`${sdk}teamBar.ts`, `${sdk}teamPastView.ts`, ...["saving", "press", "fileView", "sampleRecords", "sharedRecords", "sharedRecordLinks", "openRecord", "acted", "news", "reach"].map((f) => `${app}${f}.ts`)])("%s writes every text size as a multiple of the text size", (file) => {
    const sizes = readFileSync(new URL(file, import.meta.url), "utf8").match(/font(?:-size)?:\s*[^;"'}]*\dpx[^;"'}]*/g) ?? [];
    expect(sizes.length).toBeGreaterThan(0);
    expect(sizes.filter((size) => !size.includes("--text-scale"))).toEqual([]);
  });
});
