import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { api } from "../api/client";
import { svgDataUrl } from "../pages/common/svg";
import { DEFAULT_ICON_PACK, ICON_PACKS, iconPack, isIconPack, packApps, packIcon } from "./iconPacks";

const APPS_DIR = fileURLToPath(new URL("../../../../apps/", import.meta.url));

/** The id of every app that ships in this repository, from its manifest. */
function shippedApps(): string[] {
  return readdirSync(APPS_DIR)
    .map((dir) => join(APPS_DIR, dir, "manifest.json"))
    .filter((file) => existsSync(file))
    .map((file) => (JSON.parse(readFileSync(file, "utf8")) as { id: string }).id)
    .sort();
}

/** A pack's URL ends in `#<pack>`, a mark for the stylesheet that is no part of the image. */
const bare = (url: string) => url.slice(0, url.lastIndexOf("#"));
const svgOf = (url: string) => decodeURIComponent(bare(url).slice(url.indexOf(",") + 1));

afterEach(() => { iconPack.value = DEFAULT_ICON_PACK; });

describe("the icon packs", () => {
  it("offers Jelly and Classic, Jelly first and by default, each with a name and a line about it", () => {
    expect(ICON_PACKS.map((p) => p.id)).toEqual(["jelly", "classic"]);
    expect(DEFAULT_ICON_PACK).toBe("jelly");
    expect(iconPack.value).toBe("jelly");
    for (const p of ICON_PACKS) {
      expect(p.name, p.id).toMatch(/^[A-Z][a-z]+$/);
      expect(p.about, p.id).toMatch(/\.$/);
    }
  });

  it("knows a pack id from anything else", () => {
    expect(isIconPack("jelly")).toBe(true);
    expect(isIconPack("classic")).toBe(true);
    for (const v of ["", "Jelly", "neon", null, undefined, 1, {}]) expect(isIconPack(v), String(v)).toBe(false);
  });

  it("has a Jelly icon for every app that ships, and for nothing else", () => {
    const shipped = shippedApps();
    expect(shipped.length).toBeGreaterThanOrEqual(26);
    expect(packApps("jelly")).toEqual(shipped);
  });

  it("hands each Jelly icon out as an image the shell's own check accepts, drawn on the 64 grid", () => {
    for (const id of packApps("jelly")) {
      const url = packIcon(id, "jelly") ?? "";
      expect(url, id).toMatch(/^data:image\/svg\+xml;utf8,/);
      const svg = svgOf(url);
      expect(svgDataUrl(svg), id).toBe(bare(url));
      expect(url.endsWith("#jelly"), id).toBe(true);
      expect(svg, id).toContain('viewBox="0 0 64 64"');
      expect(svg, id).toMatch(/<title>[^<]+<\/title>/);
      expect(svg, id).not.toMatch(/<(script|style|image|foreignObject|text|use)\b|\son[a-z]+\s*=|href\s*=/i);
    }
  });

  it("gives every app its own drawing", () => {
    const urls = packApps("jelly").map((id) => packIcon(id, "jelly"));
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("holds no files for Classic: every app keeps its own icon", () => {
    expect(packApps("classic")).toEqual([]);
    for (const id of shippedApps()) expect(packIcon(id, "classic"), id).toBeUndefined();
  });

  it("has nothing for an app the pack does not draw", () => {
    expect(packIcon("com.example.later", "jelly")).toBeUndefined();
    expect(packIcon("", "jelly")).toBeUndefined();
    expect(packIcon("../dev.mini.files", "jelly")).toBeUndefined();
  });

  it("follows the pack in use when none is named", () => {
    expect(packIcon("dev.mini.files")).toBe(packIcon("dev.mini.files", "jelly"));
    iconPack.value = "classic";
    expect(packIcon("dev.mini.files")).toBeUndefined();
  });
});

describe("api.iconUrl", () => {
  it("draws from the pack in use when it has the app, and from the host otherwise", () => {
    expect(api.iconUrl("dev.mini.files")).toBe(packIcon("dev.mini.files", "jelly"));
    expect(api.iconUrl("com.example.later")).toMatch(/\/api\/v1\/apps\/com\.example\.later\/icon\?pack=classic$/);
  });

  it("is the app's own icon from the host under Classic", () => {
    iconPack.value = "classic";
    expect(api.iconUrl("dev.mini.files")).toMatch(/\/api\/v1\/apps\/dev\.mini\.files\/icon\?pack=classic$/);
  });
});
