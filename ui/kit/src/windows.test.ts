// @vitest-environment happy-dom
// windows.css and windowsPointer.ts: what only Windows gets. The web view that Mini's tests can drive is not Windows', so the rules are read
// from the file: that they are held to Windows, weigh no more than what they adjust (so a pack, a frame and a picked font still win), and
// say what they are there for.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { contrastRatio } from "./contrast";
import { fontStackOf, WEB_FONT_STACK, WINDOWS_STACK } from "./textFont";
import { onDisplayScale, stripAt, stripDelta, tabWheelPress, wheelStrips } from "./windowsPointer";

const here = dirname(fileURLToPath(import.meta.url));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip(readFileSync(join(here, "windows.css"), "utf8"));
const tokens = strip(readFileSync(join(here, "tokens.css"), "utf8"));

interface Rule { media: string; selector: string; body: string }
function rules(text: string, media = ""): Rule[] {
  const out: Rule[] = [];
  for (let i = 0; i < text.length;) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    let depth = 1, end = open + 1;
    for (; depth && end < text.length; end++) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
    const selector = text.slice(i, open).trim(), body = text.slice(open + 1, end - 1).trim();
    if (/^@(media|container|supports)/.test(selector)) out.push(...rules(body, selector)); else out.push({ media, selector, body });
    i = end;
  }
  return out;
}
const all = rules(css);
const value = (name: string, where: (r: Rule) => boolean = () => true): string => {
  for (const r of all) { const m = where(r) ? new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+)`).exec(r.body) : null; if (m) return (m[1] ?? "").trim(); }
  throw new Error(`windows.css does not set ${name}`);
};
const px = (v: string) => Number(/([\d.]+)px/.exec(v)?.[1]);

describe("windows.css", () => {
  it("reaches every page that imports the kit, after the sheets it adjusts", () => {
    const index = readFileSync(join(here, "index.ts"), "utf8");
    expect(index.indexOf('"./windows.css"')).toBeGreaterThan(index.indexOf('"./tokens.css"'));
    expect(index.indexOf('"./windows.css"')).toBeGreaterThan(index.indexOf('"./controls.css"'));
  });

  it("holds every rule to Windows", () => {
    expect(all.length).toBeGreaterThan(25);
    for (const r of all) if (!r.selector.startsWith("@font-face")) for (const one of r.selector.split(/,\s*(?=:root|:where\(:root|\.dark)/)) expect(one, one).toContain('[data-platform="windows"]');
  });

  it("sets tokens at the weight tokens.css sets them, so a pack, a frame and more contrast still win", () => {
    for (const r of all) if (/(^|[;\s])--(?!clear-icon)[\w-]+:/.test(r.body)) expect(r.selector, r.selector).not.toMatch(/^:root\[data-platform/);
  });
});

describe("text on Windows", () => {
  it("is set in Windows 11's text face, then Windows 10's, and textFont.ts agrees", () => {
    expect(value("--sans")).toBe(WINDOWS_STACK);
    expect(WINDOWS_STACK.startsWith('"Segoe UI Variable Text", "Segoe UI", ')).toBe(true);
    expect(fontStackOf("Inter", "windows")).toBe(`"Inter", ${WINDOWS_STACK}`);
    expect(fontStackOf("google", "windows")).toBe(`"Google Sans", "Product Sans", ${WINDOWS_STACK}`);
    expect(fontStackOf("google", "mac")).toBe(WEB_FONT_STACK);
  });

  it("uses the display cut for page titles and the small cut for captions", () => {
    expect(all.find((r) => /\.t-head/.test(r.selector) && /font-family/.test(r.body))?.body).toContain('"Segoe UI Variable Display", var(--sans)');
    expect(all.find((r) => /\.kbd/.test(r.selector) && /font-family/.test(r.body))?.body).toContain('"Segoe UI Variable Small", var(--sans)');
  });

  it("gives medium text a weight Segoe UI has, and only while the text is in Segoe UI", () => {
    expect(value("--fw-medium")).toBe("600");
    expect(all.some((r) => r.selector.endsWith(" .btn") && r.body.includes("var(--fw-medium)"))).toBe(true);
    for (const r of all) if (/--fw-|--track|font-weight: var|letter-spacing|Segoe UI Variable (Display|Small)/.test(r.body) && !r.selector.startsWith("@")) expect(r.selector, r.selector).toContain('[style*="--sans"]');
  });

  it("does not tighten letters that are already tight", () => {
    expect([value("--track-body"), value("--tracking-ui"), value("--tracking-tight")]).toEqual(["0em", "0em", "-.01em"]);
  });

  it("draws nothing named small under 11 px, still follows Text size, and keeps the steps in order", () => {
    expect(px(value("--fs-micro"))).toBe(11);
    expect(px(value("--fs-meta"))).toBe(12);
    for (const n of ["--fs-micro", "--fs-meta"]) expect(value(n)).toContain("* var(--text-scale)");
    expect(px(value("--fs-meta"))).toBeLessThanOrEqual(px(/--fs-sm: ([^;]+);/.exec(tokens)?.[1] ?? ""));
  });

  it("takes the UI cut of each Asian face, the person's own language first", () => {
    const first = (han: string) => value("--cjk", (r) => r.selector.includes(`[data-han="${han}"]`)).split(",")[0];
    expect(first("ja")).toBe('"Yu Gothic UI"');
    expect(first("ko")).toBe('"Malgun Gothic"');
    expect(first("zh-Hant")).toBe('"Microsoft JhengHei UI"');
    expect(first("zh-HK")).toBe('"Microsoft JhengHei UI"');
    expect(value("--cjk", (r) => !r.selector.includes("data-han"))).toMatch(/^"Microsoft YaHei UI"/);
  });

  it("draws text symbols from the symbol face and leaves emoji to the emoji face", () => {
    const range = value("unicode-range").split(",").map((r) => { const [a = "", b = a] = r.trim().slice(2).split("-"); return [Number.parseInt(a, 16), Number.parseInt(b, 16)] as const; });
    const has = (c: string) => range.some(([a, b]) => c.charCodeAt(0) >= a && c.charCodeAt(0) <= b);
    for (const c of "⌘⌥⇧⇥⌫⌦⏎▶◀●▾★✓↩☑") expect(has(c), c).toBe(true);
    for (let c = 0x2000; c < 0x3000; c++) if (/\p{Emoji_Presentation}/u.test(String.fromCodePoint(c))) expect(has(String.fromCodePoint(c)), `U+${c.toString(16)}`).toBe(false);
    for (const n of ["--sans", "--mono"]) expect(value(n)).toContain('"Mini Windows Symbols"');
  });
});

describe("lines on Windows", () => {
  const rings = all.filter((r) => r.media.includes("1.99dppx"));
  it("draws no half-pixel ring under a 2x display, for every token that has one", () => {
    expect(rings.map((r) => r.body).join(" ")).not.toMatch(/0 0 0 (\d*\.\d+)px/);
    const half = (block: string) => [...block.matchAll(/(--[\w-]+):([^;]*0 0 0 (?:\d*\.\d+)px[^;]*);/g)].map((m) => m[1] ?? "");
    const light = tokens.slice(tokens.indexOf(":root, .mini {"), tokens.indexOf("@media (max-resolution"));
    // Up to the 2x block, whose half pixels are a whole device pixel there.
    const dark = tokens.slice(tokens.indexOf(".dark, .mini.dark {"), tokens.indexOf("@media (min-resolution: 2dppx)"));
    // --field-ring, --pill-shadow, --hover-shadow and --ns-pill-shadow are whole there already (tokens.css).
    for (const n of half(light).filter((x) => !/pill-shadow|hover-shadow|field-ring/.test(x))) expect(() => value(n, (r) => rings.includes(r) && r.selector.startsWith(":root")), n).not.toThrow();
    for (const n of half(dark)) expect(() => value(n, (r) => rings.includes(r) && r.selector.startsWith(".dark")), n).not.toThrow();
    expect(half(light).length).toBeGreaterThan(5);
    expect(half(dark).length).toBeGreaterThan(0);
  });

  it("leaves the stronger rings of more contrast alone", () => {
    for (const r of rings) expect(r.media).toContain("prefers-contrast: no-preference");
  });

  it("draws the sidebar's selected row with a whole pixel too", () => {
    const side = strip(readFileSync(join(here, "../../shell/src/sidebar.css"), "utf8"));
    const win = rules(side).filter((r) => r.selector.includes('data-platform="windows"') && r.body.includes("--sb-selshadow"));
    expect(win).toHaveLength(2);
    for (const r of win) { expect(r.body).toContain("inset 0 0 0 1px"); expect(r.media).toContain("1.99dppx"); }
  });

  it("puts menus and dialogs on a solid ground where ClearType is used", () => {
    const m = all.find((r) => r.body.includes("--mat-thin:"));
    expect(m?.media).toContain("1.49dppx");
    expect(m?.selector).toContain('[data-transparency="full"]');
    for (const n of ["--mat-thin", "--mat-regular", "--mat-chrome"]) { expect(value(n)).toMatch(/^var\(--(pop|sheet|raised)\)$/); expect(value(`${n}-filter`)).toBe("none"); }
  });
});

describe("scrollbars on Windows", () => {
  it("shows a thumb that is 3:1 or more on every ground, light and dark", () => {
    const share = Number(/var\(--ink\) (\d+)%/.exec(value("--scroll-thumb"))?.[1]) / 100;
    const block = (from: string) => tokens.slice(tokens.indexOf(from), tokens.indexOf("}", tokens.indexOf(from)));
    for (const [theme, text] of [["light", block(":root, .mini {")], ["dark", block(".dark, .mini.dark {")]] as const) {
      const hex = (n: string) => new RegExp(`${n}:(#[0-9a-f]{6})`).exec(text)?.[1] ?? "";
      const ch = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
      const ink = ch(hex("--ink"));
      for (const g of ["--ground", "--side", "--raised", "--field", "--wash", "--pop"]) expect(contrastRatio(`rgba(${ink.join(",")},${share})`, hex(g)), `${theme} ${g}`).toBeGreaterThanOrEqual(3);
    }
    expect(all.some((r) => r.body === "scrollbar-color: var(--scroll-thumb) transparent;")).toBe(true);
  });

  it("keeps room for the bar in the main columns", () => {
    expect(all.find((r) => r.body.includes("scrollbar-gutter: stable"))?.selector).toContain("[data-page-scroll]");
    expect(readFileSync(join(here, "../../shell/src/pages/common/ui.tsx"), "utf8")).toContain("data-page-scroll");
  });

  it("hides the bar on every strip that asks for none with one class, which the shared rule would outweigh", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (/^(node_modules|dist|vendor)$/.test(e.name) ? [] : files(join(dir, e.name))) : e.name.endsWith(".css") ? [join(dir, e.name)] : []));
    const root = join(here, "../../..");
    const sheets = [join(root, "ui/kit/src"), join(root, "ui/shell/src"), ...readdirSync(join(root, "apps"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(root, "apps", e.name, "src"))]
      .flatMap((d) => { try { return files(d); } catch { return []; } });
    const list = all.find((r) => r.body === "scrollbar-width: none;")?.selector ?? "";
    const weak: string[] = [];
    for (const f of sheets) {
      const own = rules(strip(readFileSync(f, "utf8")));
      for (const r of own) {
        // A rule for Linux alone never meets the one for Windows.
        if (!/scrollbar-width:\s*none/.test(r.body) || r.selector.includes('data-platform="linux"')) continue;
        for (const s of r.selector.split(",").map((x) => x.trim())) {
          if ((s.match(/[.[]/g) ?? []).length > 1 || own.some((o) => o.selector.includes('data-platform="windows"') && o.selector.endsWith(` ${s}`))) continue;
          if (!list.includes(s)) weak.push(`${f.slice(root.length)}: ${s}`);
        }
      }
    }
    expect(sheets.length).toBeGreaterThan(50);
    expect(weak, "add these to the list of strips in windows.css").toEqual([]);
  });
});

describe("the browser's own form parts on Windows", () => {
  it("wears the menu's colours in an open select", () => {
    expect(all.find((r) => r.selector.includes("option, optgroup"))?.body).toBe("background-color: var(--pop); color: var(--ink);");
  });
  it("hides Edge's eye only where the form has its own Show control", () => {
    const reveal = all.filter((r) => r.selector.includes("::-ms-reveal"));
    expect(reveal.map((r) => r.selector)).toEqual([':where(:root[data-platform="windows"]) [data-own-reveal] input::-ms-reveal']);
    expect(readFileSync(join(here, "../../shell/src/pages/onboarding/Recovery.tsx"), "utf8")).toMatch(/data-own-reveal[\s\S]{0,1400}Show passphrase/);
  });
  it("draws the search field's clear mark in Mini's colour, and not where a field takes it away", () => {
    const clear = all.filter((r) => r.selector.includes("search-cancel-button"));
    expect(clear).toHaveLength(2);
    for (const r of clear) expect(r.selector).toContain(":not(.sb-filter *)");
  });
});

describe("a field the browser filled in", () => {
  it("keeps Mini's field, ink and rings", () => {
    const [rest, focus] = all.filter((r) => r.selector.includes(":-webkit-autofill")).map((r) => r.body);
    expect(rest).toContain("-webkit-text-fill-color: var(--ink)");
    expect(rest).toContain("0 0 0 1px var(--hair2), inset 0 0 0 100vmax var(--field)");
    expect(focus).toContain("0 0 0 2px var(--focus-ring), inset 0 0 0 100vmax var(--field)");
  });
});

describe("the wheel pressed on a tab", () => {
  it("starts no autoscroll on a tab or a tab's sidebar row, and still does elsewhere", () => {
    document.body.innerHTML = '<div role="tab"><span id="a"></span></div><div class="sb-item" data-kind="tab"><button id="b"></button></div><p id="c"></p>';
    const press = (id: string, button = 1) => { const e = new MouseEvent("mousedown", { button, bubbles: true, cancelable: true }); document.getElementById(id)?.dispatchEvent(e); return e.defaultPrevented; };
    const off = tabWheelPress(document, true);
    expect([press("a"), press("b"), press("c"), press("a", 0)]).toEqual([true, true, false, false]);
    off();
    tabWheelPress(document, false);
    expect(press("a")).toBe(false);
  });
});

describe("the mouse wheel over a strip with no bar", () => {
  const box = (over: Partial<Record<"scrollWidth" | "clientWidth" | "scrollHeight" | "clientHeight", number>>, style: string) => {
    const el = document.createElement("div");
    el.setAttribute("style", style);
    for (const [k, v] of Object.entries({ scrollWidth: 100, clientWidth: 100, scrollHeight: 20, clientHeight: 20, ...over })) Object.defineProperty(el, k, { value: v });
    document.body.append(el);
    return el;
  };
  const styles = (x: Element) => { const s = x.getAttribute("style") ?? ""; return { overflowX: /overflow-x: (\w+)/.exec(s)?.[1] ?? "visible", overflowY: /overflow-y: (\w+)/.exec(s)?.[1] ?? "visible", scrollbarWidth: /scrollbar-width: (\w+)/.exec(s)?.[1] ?? "thin" }; };

  it("reads only a plain vertical wheel", () => {
    const e = { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, shiftKey: false };
    expect(stripDelta(e, 300)).toBe(100);
    expect(stripDelta({ ...e, deltaY: 3, deltaMode: 1 }, 300)).toBe(48);
    expect(stripDelta({ ...e, deltaY: 1, deltaMode: 2 }, 300)).toBe(300);
    for (const no of [{ ctrlKey: true }, { shiftKey: true }, { deltaX: 4 }]) expect(stripDelta({ ...e, ...no }, 300)).toBe(0);
  });

  it("finds a full sideways strip, and not one that fits, shows a bar or also scrolls down", () => {
    const full = box({ scrollWidth: 400 }, "overflow-x: auto; scrollbar-width: none");
    const tab = document.createElement("button");
    full.append(tab);
    expect(stripAt(tab, styles)).toBe(full);
    expect(stripAt(box({}, "overflow-x: auto; scrollbar-width: none"), styles)).toBeNull();
    expect(stripAt(box({ scrollWidth: 400 }, "overflow-x: auto"), styles)).toBeNull();
    expect(stripAt(box({ scrollWidth: 400, scrollHeight: 90 }, "overflow-x: auto; overflow-y: auto; scrollbar-width: none"), styles)).toBeNull();
  });

  it("scrolls the strip, and hands the wheel back to the page at its end", () => {
    const real = globalThis.getComputedStyle;
    vi.stubGlobal("getComputedStyle", styles);
    const off = wheelStrips(document, true);
    const el = box({ scrollWidth: 160 }, "overflow-x: auto; scrollbar-width: none");
    const wheel = (deltaY: number) => { const e = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
    expect(wheel(40)).toBe(false);
    el.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(wheel(40)).toBe(true);
    expect(el.scrollLeft).toBe(40);
    expect(wheel(40)).toBe(true);
    expect(el.scrollLeft).toBe(60);
    expect(wheel(40)).toBe(false);
    off();
    vi.stubGlobal("getComputedStyle", real);
    vi.unstubAllGlobals();
  });

  it("does nothing on other systems", () => {
    const doc = { addEventListener: vi.fn() } as unknown as Document;
    wheelStrips(doc, false)();
    expect(doc.addEventListener).not.toHaveBeenCalled();
  });
});

describe("a window moved to a display with another scale", () => {
  const fake = () => {
    const live: (() => void)[] = [], asked: string[] = [];
    const win = { devicePixelRatio: 1, matchMedia: (q: string) => { asked.push(q); return { addEventListener: (_: string, f: () => void) => live.push(f), removeEventListener: (_: string, f: () => void) => { live.splice(live.indexOf(f), 1); } }; } };
    return { win, live, asked };
  };
  it("tells the canvas each time, and stops when asked", () => {
    const { win, live, asked } = fake(), cb = vi.fn();
    const off = onDisplayScale(cb, win as unknown as Window, true);
    win.devicePixelRatio = 1.5;
    live[0]?.();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(asked).toEqual(["(resolution: 1dppx)", "(resolution: 1.5dppx)"]);
    expect(live).toHaveLength(1);
    off();
    expect(live).toHaveLength(0);
  });
  it("is asked for by the board and the backdrop, and is quiet on other systems", () => {
    const { win, asked } = fake();
    onDisplayScale(() => {}, win as unknown as Window, false)();
    expect(asked).toEqual([]);
    for (const f of ["../../../apps/canvas/src/useDrawLoop.ts", "../../shell/src/frame/ThemeBackdrop.tsx"]) expect(readFileSync(join(here, f), "utf8"), f).toContain("onDisplayScale(");
  });
});
