// X-ray (Labs), scripts as layers: the script files a page loaded, from the engine's request log, folded into this site,
// the purposes Mini's bundled list knows and the rest, with counts and sizes. Sites, counts and sizes only.
import { describe, expect, it } from "vitest";
import { LOG_READ, layerAllCut, layerCutButton, layerCutSites, layerCutTitle, layerFigures, layersLine, layersOf } from "./xrayLayers";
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

describe("X-ray, cutting a layer", () => {
  const page = (top: string, ...urls: string[]) => layersOf(urls.map((u) => e(u, "script", 1024)), top, 0);
  const layer = (l: ReturnType<typeof layersOf>, key: string) => { const found = l.layers.find((x) => x.key === key); if (!found) throw new Error(`no layer ${key}`); return found; };

  it("offers the layer's other sites, never this site's own layer", () => {
    const l = page("https://news.test", "https://news.test/a.js", "https://securepubads.g.doubleclick.net/t.js", "https://c.amazon-adsystem.com/a.js");
    expect(layerCutSites(layer(l, "own"), "news.test", [])).toEqual([]);
    const ads = layer(l, "ads");
    expect(layerCutSites(ads, "news.test", []).sort()).toEqual(["amazon-adsystem.com", "doubleclick.net"]);
    expect(layerCutButton(["doubleclick.net"])).toBe("Cut");
    expect(layerCutButton(["a.test", "b.test"])).toBe("Cut 2");
    expect(layerCutSites(ads, "", [])).toEqual([]);
  });

  it("leaves out sites already cut or let through here, and those the page's own company runs", () => {
    const l = page("https://www.youtube.com", "https://securepubads.g.doubleclick.net/t.js", "https://c.amazon-adsystem.com/a.js", "https://connect.facebook.net/f.js");
    const ads = layer(l, "ads");
    expect(layerCutSites(ads, "youtube.com", []).sort()).toEqual(["amazon-adsystem.com", "facebook.net"]);
    expect(layerCutSites(ads, "youtube.com", ["facebook.net"])).toEqual(["amazon-adsystem.com"]);
    expect(layerCutSites(ads, "youtube.com", [], ["amazon-adsystem.com"])).toEqual(["facebook.net"]);
    expect(layerCutTitle(ads, ["amazon-adsystem.com"], "youtube.com")).toBe("Pages of youtube.com load nothing more from amazon-adsystem.com. 2 sites in this layer stay: already cut, let through or run by the same company as youtube.com.");
  });

  it("says a layer is cut once every site in it is", () => {
    const ads = layer(page("https://news.test", "https://securepubads.g.doubleclick.net/t.js", "https://c.amazon-adsystem.com/a.js"), "ads");
    expect(layerAllCut(ads, ["doubleclick.net"])).toBe(false);
    expect(layerAllCut(ads, ["doubleclick.net", "amazon-adsystem.com"])).toBe(true);
    expect(layerAllCut(layer(page("https://news.test", "https://news.test/a.js"), "own"), ["news.test"])).toBe(false);
  });

  it("warns when pages often need the layer, or Mini doesn't know what it is", () => {
    const l = page("https://news.test", "https://fonts.googleapis.com/f.js", "https://px.test/p.js", "https://www.google-analytics.com/ga.js");
    expect(layerCutTitle(layer(l, "files"), ["googleapis.com"], "news.test")).toBe("Pages of news.test load nothing more from googleapis.com. Pages often need files and code to work, so this may break the page.");
    expect(layerCutTitle(layer(l, "unknown"), ["px.test"], "news.test")).toBe("Pages of news.test load nothing more from px.test. Mini doesn't know what these sites are for, so this may break the page.");
    expect(layerCutTitle(layer(l, "analytics"), ["google-analytics.com"], "news.test")).toBe("Pages of news.test load nothing more from google-analytics.com.");
  });
});
