// X-ray (Labs), scripts as layers: the script files a page loaded, from the engine's request log, folded into this site,
// the purposes Mini's bundled list knows and the rest, with counts and sizes. Sites, counts and sizes only.
import { describe, expect, it } from "vitest";
import { LOG_READ, layerFigures, layersLine, layersOf } from "./xrayLayers";
import type { NetworkEntry } from "../webview";

let seq = 0;
const e = (url: string, type = "script", bytes?: number, ts = 100, failed = false): NetworkEntry => ({ seq: ++seq, url, type, ts, ...(bytes != null ? { bytes } : {}), ...(failed ? { failed } : {}) });

describe("X-ray, scripts as layers", () => {
  it("puts this site first, then known purposes by size, then sites Mini doesn't know", () => {
    const l = layersOf([
      e("https://news.test/app.js", "script", 40_000),
      e("https://cdn.news.test/vendor.js", "script", 22_000),
      e("https://www.google-analytics.com/analytics.js", "script", 50_000),
      e("https://securepubads.g.doubleclick.net/tag.js", "script", 300_000),
      e("https://c.amazon-adsystem.com/apstag.js", "script", 110_000),
      e("https://widgets.example/w.js", "script", 900_000),
      e("https://ads.example/x.png", "image", 5_000),
    ], "https://news.test", 0);
    expect(l.layers.map((x) => [x.name, x.scripts, x.bytes])).toEqual([
      ["This site", 2, 62_000],
      ["Ads", 2, 410_000],
      ["Analytics", 1, 50_000],
      ["Sites Mini doesn't know", 1, 900_000],
    ]);
    expect(l.layers[1].sites.map((s) => s.site)).toEqual(["doubleclick.net", "amazon-adsystem.com"]);
    expect(l.scripts).toBe(6);
    expect(l.outside).toBe(4);
    expect(l.outsideShare).toBe(96);
    expect(layersLine(l)).toBe("6 scripts, 4 of them from other sites, which sent 96% of the script code.");
  });

  it("leaves out what failed, what isn't a script, what came before this page, and addresses that aren't web sites", () => {
    const l = layersOf([
      e("https://old.test/a.js", "script", 10, 5),
      e("https://px.test/cut.js", "script", undefined, 100, true),
      e("https://px.test/p.gif", "image", 10),
      e("chrome-extension://abc/x.js", "script", 10),
      e("https://px.test/ok.js", "script", 10),
    ], "https://news.test", 50);
    expect(l.layers.map((x) => [x.name, x.scripts])).toEqual([["Sites Mini doesn't know", 1]]);
    expect(layersLine(l)).toBe("1 script, from another site.");
  });

  it("says a size is a floor when some scripts came without one, and gives no share then", () => {
    const l = layersOf([e("https://news.test/a.js", "script", 2048), e("https://news.test/b.js"), e("https://px.test/c.js", "script", 4096)], "https://news.test", 0);
    expect(l.layers[0]).toMatchObject({ name: "This site", scripts: 2, bytes: 2048, sizePartial: true });
    expect(l.layers[0].sites[0]).toMatchObject({ site: "news.test", sizePartial: true });
    expect(layerFigures(l.layers[0].scripts, l.layers[0].bytes, l.layers[0].sizePartial)).toBe("2 scripts · over 2 kB");
    expect(l.outsideShare).toBeNull();
    expect(layersLine(l)).toBe("3 scripts, 1 of them from other sites.");
    expect(layerFigures(1, null)).toBe("1 script");
    expect(layerFigures(3, 1.5 * 1024 * 1024)).toBe("3 scripts · 1.5 MB");
  });

  it("speaks of a page with no scripts, or only its own", () => {
    expect(layersLine(layersOf([], "https://news.test", 0))).toBe("No script files from any site so far");
    expect(layersLine(layersOf([e("https://news.test/a.js", "script", 10), e("https://news.test/b.js", "script", 10)], "https://news.test", 0))).toBe("2 scripts, all from this site.");
    expect(layersLine(layersOf([e("https://a.test/a.js"), e("https://b.test/b.js")], "https://news.test", 0))).toBe("2 scripts, all from other sites.");
  });

  it("counts every site as another site before the page has an origin", () => {
    const l = layersOf([e("https://news.test/a.js", "script", 10)], null, 0);
    expect(l.layers[0].key).toBe("unknown");
  });

  it("says the log may have rolled when a full read lies wholly inside this page", () => {
    const full = Array.from({ length: LOG_READ }, (_, i) => e(`https://news.test/${i}.js`, "script", 10, 100));
    expect(layersOf(full, "https://news.test", 50).partial).toBe(true);
    expect(layersOf([e("https://news.test/x.js", "script", 10, 10), ...full.slice(1)], "https://news.test", 50).partial).toBe(false);
    expect(layersOf(full.slice(1), "https://news.test", 50).partial).toBe(false);
  });
});
