// @vitest-environment happy-dom
// Dark websites: the colour rules, and the page side run for real on small pages. happy-dom draws nothing, so what needs a
// drawn page (what a point shows, a picture's dots, time) was looked at in a running Mini (docs/design/dark-pages.md).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DARK_KEY, GROUND, callScript, groundOf, installScript, letGoScript, readDark } from "./darkPage";

interface Rgb { r: number; g: number; b: number; a: number }
interface Tools {
  parse(v: string): Rgb | null; write(c: Rgb): string; contrast(a: Rgb, b: Rgb): number; toLch(c: Rgb): { L: number; C: number; h: number };
  turnColour(c: Rgb, role: string): Rgb; turnText(v: string, role: string): string; turnNumbers(v: string, role: string): string | null; paper(l: number): void;
}
const run = (src: string): unknown => new Function(`return (${src})`)();
const install = (test = true) => readDark(run(installScript({ ground: GROUND, slice: 50, ...(test ? { test } : {}) })));
const state = () => run(callScript("state")) as { mode: string; words: number; fixes: number } | null;
const page = () => (window as unknown as Record<string, Tools>)[DARK_KEY] as Tools;
const settle = async (ms = 40) => { await new Promise((r) => setTimeout(r, ms)); };

function show(body: string, css = "", html: Record<string, string> = {}) {
  for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
  for (const [k, v] of Object.entries(html)) document.documentElement.setAttribute(k, v);
  document.head.innerHTML = css ? `<style>${css}</style>` : "";
  document.body.removeAttribute("style");
  document.body.innerHTML = body;
}
const rule = (i: number) => ((document.styleSheets[0] as CSSStyleSheet).cssRules[i] as CSSStyleRule).style;
const c = (v: string) => page().parse(v) as Rgb;
const L = (v: string) => page().toLch(c(v)).L;

afterEach(() => { run(callScript("stop")); vi.restoreAllMocks(); });

describe("the colours", () => {
  it("reads every way a site writes a colour, and nothing else", () => {
    show("<p>x</p>"); install();
    const { parse, write } = page();
    for (const v of ["#fff", "#FFFFFF", "white", "rgb(255 255 255)", "rgba(255, 255, 255, 1)", "hsl(0 0% 100%)", "hsl(0deg, 0%, 100%)", "oklch(1 0 0)", "oklch(100% 0 none)".replace("none", "0"), "oklab(1 0 0)", "color(srgb 1 1 1)"]) expect(write(parse(v) as Rgb), v).toBe("rgb(255, 255, 255)");
    expect(write(parse("rebeccapurple") as Rgb)).toBe("rgb(102, 51, 153)");
    expect(write(parse("#0000000f") as Rgb)).toBe("rgba(0, 0, 0, 0.059)");
    expect(write(parse("hsl(222 47% 11%)") as Rgb)).toBe("rgb(15, 23, 41)");
    for (const v of ["currentcolor", "Canvas", "rgb(from red r g b)", "#12", "rgb(a, b, c)", "url(#fff)", "", "constructor"]) expect(parse(v), v).toBeNull();
  });

  it("turns grounds dark and words light, keeps the hue, and never turns a dark page's own colours", () => {
    show("<p>x</p>"); install();
    const { turnColour, toLch } = page();
    expect(page().write(turnColour(c("#fff"), "b"))).toBe("rgb(24, 24, 24)");
    // A grey panel on white, a white well in a grey panel: they stay apart.
    expect(toLch(turnColour(c("#f1f1f1"), "b")).L).toBeGreaterThan(toLch(turnColour(c("#fff"), "b")).L);
    for (const v of ["#0d1117", "#161b22", "#000", "#22303c"]) expect(turnColour(c(v), "b"), v).toEqual(c(v));
    for (const v of ["#fff", "#c9d1d9", "#8fb8d8"]) expect(turnColour(c(v), "t"), v).toEqual(c(v));
    for (const v of ["#0b57d0", "#b80000", "#007600"]) {
      const was = toLch(c(v)), now = toLch(turnColour(c(v), "t"));
      expect(now.L).toBeGreaterThan(0.66);
      expect(Math.abs(Math.atan2(Math.sin(now.h - was.h), Math.cos(now.h - was.h))), v).toBeLessThan(0.05);
    }
  });

  it("keeps a brand's colour itself", () => {
    show("<p>x</p>"); install();
    for (const v of ["#0a66c2", "#b80000", "#4f46e5", "#ff6600", "#1db954"]) expect(page().turnColour(c(v), "b"), v).toEqual(c(v));
  });

  it("on a grey page, white cards stay the lighter ones", () => {
    show("<p>x</p>"); install();
    const { turnColour, toLch, paper } = page();
    paper(L("#f4f4f5"));
    expect(toLch(turnColour(c("#fff"), "b")).L).toBeGreaterThan(toLch(turnColour(c("#f4f4f5"), "b")).L);
    expect(toLch(turnColour(c("#e4e4e7"), "b")).L).toBeGreaterThan(toLch(turnColour(c("#f4f4f5"), "b")).L);
  });

  it("words that had 4.5 to 1 have it after, on every ground they can land on", () => {
    show("<p>x</p>"); install();
    const { turnColour, contrast } = page();
    const inks = ["#000", "#222", "#444", "#595959", "#6b6b6b", "#717171", "#0b57d0", "#b80000", "#007600", "#5f4300", "#8250df", "#0a3069", "navy", "maroon"];
    const grounds = ["#fff", "#fafafa", "#f6f3ee", "#fff8e1", "#e7f4ff", "#eee"];
    for (const g of grounds) for (const t of inks) {
      if (contrast(c(t), c(g)) < 4.5) continue;
      expect(contrast(turnColour(c(t), "t"), turnColour(c(g), "b")), `${t} on ${g}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("softens edges and shadows, and flips a thin wash of black", () => {
    show("<p>x</p>"); install();
    const { turnColour, toLch } = page();
    const edge = toLch(turnColour(c("#e2e2e2"), "e")).L;
    expect(edge).toBeGreaterThan(0.28);
    expect(edge).toBeLessThan(0.42);
    expect(page().write(turnColour(c("rgba(0,0,0,.1)"), "e"))).toBe("rgba(255, 255, 255, 0.125)");
    expect(page().write(turnColour(c("rgba(0,0,0,.05)"), "b"))).toBe("rgba(255, 255, 255, 0.06)");
    expect(page().write(turnColour(c("rgba(0,0,0,.5)"), "b"))).toBe("rgba(0, 0, 0, 0.5)");
    expect(page().turnColour(c("rgba(0,0,0,0)"), "b")).toEqual(c("rgba(0,0,0,0)"));
  });

  it("turns the colours inside a value and leaves the rest of it alone", () => {
    show("<p>x</p>"); install();
    const t = page().turnText;
    expect(t("linear-gradient(180deg, #ffffff, rgba(0, 0, 0, 0) 40%) no-repeat", "g")).toBe("linear-gradient(180deg, rgb(24, 24, 24), rgba(0, 0, 0, 0) 40%) no-repeat");
    expect(t("url(white.png)", "b")).toBe("url(white.png)");
    expect(t("1px solid black", "e")).toMatch(/^1px solid rgb\(\d+, \d+, \d+\)$/);
    // The arrow a site draws inside its own style sheet.
    expect(t(`url("data:image/svg+xml,%3Csvg%3E%3Cpath stroke='%23333'/%3E%3C/svg%3E")`, "b")).toMatch(/stroke='%23[c-f][0-9a-f]{5}'/);
    // A colour made here is never turned a second time.
    const once = t("#ddd", "e");
    expect(t(once, "e")).toBe(once);
  });

  it("follows a site's own names for colours, also when they are bare numbers", () => {
    show("<p>x</p>"); install();
    expect(page().turnText("var(--ink)", "t")).toBe("var(--mini-dark-t--ink, var(--ink))");
    expect(page().turnText("var(--ink, #000)", "t")).toMatch(/^var\(--mini-dark-t--ink, var\(--ink, ?rgb\(\d+, \d+, \d+\)\)\)$/);
    expect(page().turnText("hsl(var(--bg) / .5)", "b")).toBe("hsl(var(--mini-dark-b--bg, var(--bg)) / .5)");
    expect(page().turnNumbers("255, 255, 255", "b")).toBe("24, 24, 24");
    expect(page().turnNumbers("0 0% 100%", "b")).toMatch(/^[\d.]+ [\d.]+% 9\.4%$/);
    expect(page().turnNumbers("79,70,229", "b")).toBeNull();
    expect(page().turnNumbers("12px", "b")).toBeNull();
  });
});

describe("on a page", () => {
  it("turns the colours where the site wrote them and puts them back exactly", async () => {
    const css = ":root{--paper:#ffffff;--ink:#1a1a1a}body{background-color:var(--paper);color:var(--ink)}a:hover{color:#b80000}@media print{p{color:#000}}";
    show('<p style="color: rgb(51, 51, 51); width: 40px">Words</p>', css);
    const before = [...(document.styleSheets[0] as CSSStyleSheet).cssRules].map((r) => r.cssText), inline = document.querySelector("p")?.getAttribute("style");
    install(false);
    await settle();
    expect(state()?.mode).toBe("colours");
    expect(rule(0).getPropertyValue("--mini-dark-b--paper")).toBe("rgb(24, 24, 24)");
    expect(rule(0).getPropertyValue("--paper")).toBe("#ffffff");
    expect(rule(1).getPropertyValue("background-color")).toContain("--mini-dark-b--paper");
    expect(rule(2).getPropertyValue("color")).not.toBe("#b80000");
    // What is for the printer is not touched.
    expect((document.styleSheets[0] as CSSStyleSheet).cssRules[3]?.cssText).toBe(before[3]);
    const p = document.querySelector("p") as HTMLElement;
    expect(p.style.color).not.toBe("rgb(51, 51, 51)");
    // The page moves its own element meanwhile: that stays when the colours go back.
    p.style.width = "80px";
    expect(run(callScript("stop"))).toBe(true);
    expect([...(document.styleSheets[0] as CSSStyleSheet).cssRules].map((r) => r.cssText)).toEqual(before);
    expect(p.style.color).toBe("rgb(51, 51, 51)");
    expect(p.style.width).toBe("80px");
    expect(inline).toContain("rgb(51, 51, 51)");
    expect(document.querySelector("[data-mini-dark]")).toBeNull();
    expect(state()).toBeNull();
  });

  it("steps aside for the printer and comes back", async () => {
    show("<p>Words</p>", "body{background-color:#ffffff;color:#222222}");
    install(false);
    await settle();
    const dark = rule(0).color;
    expect(dark).not.toBe("#222222");
    window.dispatchEvent(new Event("beforeprint"));
    expect(state()?.mode).toBe("paper");
    expect(rule(0).color).toBe("#222222");
    window.dispatchEvent(new Event("afterprint"));
    expect(state()?.mode).toBe("colours");
    expect(rule(0).color).toBe(dark);
  });

  it("leaves a page that is dark already", async () => {
    show("<p>Night</p>", "body{background-color:#0d1117;color:#c9d1d9}");
    install(false);
    await settle();
    expect(state()?.mode).toBe("own");
    expect(rule(0).backgroundColor).toBe("#0d1117");
  });

  it("leaves a page alone while the person's system sets the colours", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ matches: q.includes("forced-colors") }) as MediaQueryList);
    show("<p>Words</p>", "body{background-color:#ffffff}");
    install(false);
    await settle();
    expect(state()?.mode).toBe("own");
    expect(rule(0).backgroundColor).toBe("#ffffff");
  });

  it("turns what the page adds later: a style sheet, and words with a colour of their own", async () => {
    show("<main></main>", "body{background-color:#ffffff}");
    install(false);
    await settle();
    const s = document.createElement("style");
    s.textContent = ".late{background-color:#eeeeee}";
    document.head.append(s);
    const p = document.createElement("p");
    p.setAttribute("style", "color: #111111");
    document.querySelector("main")?.append(p);
    await settle();
    expect(((document.styleSheets[1] as CSSStyleSheet).cssRules[0] as CSSStyleRule).style.backgroundColor).not.toBe("#eeeeee");
    expect(p.style.color).not.toBe("#111111");
  });

  it("never writes into words the person is writing", async () => {
    show('<div contenteditable="true"><p style="color: #000000">Mine</p></div>', "body{background-color:#ffffff}");
    const box = document.querySelector("div") as HTMLElement;
    for (const el of [box, ...box.querySelectorAll("*")]) Object.defineProperty(el, "isContentEditable", { value: true });
    const before = box.innerHTML;
    install(false);
    await settle();
    expect(state()?.mode).toBe("colours");
    expect(box.innerHTML).toBe(before);
  });

  it("is put in a page once, whichever view asks, and takes over from the engine's ground", () => {
    show("<p>x</p>");
    const go = vi.fn();
    Object.assign(window, { __miniDarkStart: go });
    try {
      expect(install()).not.toBeNull();
      expect(go).toHaveBeenCalledTimes(1);
      const first = page();
      install();
      expect(page()).toBe(first);
      run(letGoScript());
      expect(go).toHaveBeenCalledTimes(3);
    } finally { delete (window as unknown as Record<string, unknown>).__miniDarkStart; }
  });

  it("reads nothing from the page but which of five things it is", () => {
    expect(readDark({ mode: "colours", html: "<b>", words: 3 })).toEqual({ mode: "colours" });
    for (const v of [null, undefined, "own", { mode: "evil" }, { mode: 4 }, []]) expect(readDark(v)).toBeNull();
  });

  it("runs only in a page of words", () => {
    show("<p>x</p>");
    vi.spyOn(document, "contentType", "get").mockReturnValue("application/pdf");
    expect(install()).toEqual({ mode: "own" });
    expect(run(callScript("state"))).toBeNull();
  });
});

describe("Mini's ground", () => {
  it("is Mini's own where that is a dark a page can stand on", () => {
    expect(groundOf("rgb(24, 24, 27)")).toEqual(GROUND);
    expect(groundOf("rgb(30, 32, 36)")).toEqual({ r: 30 / 255, g: 32 / 255, b: 36 / 255, a: 1 });
    for (const v of ["rgba(255, 255, 255, 0.06)", "rgb(255, 255, 255)", "rgb(0, 0, 0)", "rgb(10, 20, 50)", ""]) expect(groundOf(v), v).toEqual(GROUND);
  });
  it("is the ground a new page opens on", () => {
    const lab = readFileSync(join(import.meta.dirname, "../darkPagesLab.ts"), "utf8");
    expect(lab).toContain(`START_GROUND = "#${[GROUND.r, GROUND.g, GROUND.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}"`);
  });
});
