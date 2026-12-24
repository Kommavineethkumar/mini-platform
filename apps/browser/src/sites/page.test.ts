import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { siteScript } from "./read";

type Look = { born: number; hot: number; live: boolean; ready: boolean; uses: boolean; moved: number; overlay: { words: string; place: string } | null; blank: boolean };
// biome-ignore lint/security/noGlobalEval: the script runs as a page runs it
const run = <T = Look>(ask: Record<string, unknown>): T => window.eval(siteScript(ask)) as T;
const loaded = (...names: string[]) => vi.spyOn(performance, "getEntriesByType").mockReturnValue(names.map((name) => ({ name, startTime: 50 })) as unknown as PerformanceEntryList);

beforeEach(() => { vi.stubGlobal("PerformanceObserver", class { observe() { throw new Error("none"); } }); document.body.innerHTML = "<p>Hello</p>"; });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); Reflect.deleteProperty(window, "__miniSite"); });

describe("the script in the page", () => {
  it("knows a page that takes in new code by itself, when it last did, and which files it is made of", () => {
    loaded(`${location.origin}/@vite/client`, `${location.origin}/src/App.jsx`, `${location.origin}/src/Plans.jsx?t=1798123755050`, "https://cdn.example.com/other.js");
    const s = run({ do: "look", files: ["shop/src/App.jsx"] });
    expect(s).toMatchObject({ live: true, uses: true, overlay: null });
    expect(s.hot).toBeGreaterThan(0);
    for (const [file, yes] of [["src/Plans.jsx", true], ["App.jsx", true], ["src/Other.jsx", false], ["admin/App.jsx", false], ["other.js", false]] as const) expect(run({ do: "look", files: [file] }).uses, file).toBe(yes);
  });
  it("a plain page is made of itself", () => {
    loaded(`${location.origin}/style.css`);
    expect(run({ do: "look", files: ["plain/style.css"] })).toMatchObject({ live: false, hot: 0, uses: true });
    expect(run({ do: "look", files: ["notes.md"] }).uses).toBe(false);
  });
  it("reads what the build shows over the page", () => {
    loaded();
    const o = document.body.appendChild(document.createElement("vite-error-overlay"));
    o.attachShadow({ mode: "open" }).innerHTML = `<pre class="message"><span class="message-body">Unexpected token (3:1)</span></pre><pre class="file">/w/src/App.jsx:3:1</pre>`;
    expect(run({ do: "look" }).overlay).toEqual({ words: "Unexpected token (3:1)", place: "/w/src/App.jsx:3:1" });
  });
  it("sends the ask as data, never as code", () => {
    loaded();
    expect(siteScript({ do: "look", files: ["\u2028\"});alert(1)//"] })).not.toContain("\u2028");
    expect(run({ do: "take", n: 4 })).toBeNull();
  });
});
