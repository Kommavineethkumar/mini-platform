// @vitest-environment happy-dom
// First paint with a theme pack: index.html's inline script puts the chosen pack on the root before the bundle runs, and what it
// writes is what applyThemePack writes (same stylesheet, same marks), so nothing changes when the bundle arrives.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootTable, type PackModule } from "../../bootPacks";
import * as themePack from "./themePack";
import { must } from "../testSupport";
import { PACK_BOOT_LS, PACK_STYLE_ID, applyThemePack, packById, BUILTIN_PACKS } from "./themePack";

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../index.html"), "utf8");
const TOKEN = "/*__MINI_BOOT_PACKS__*/{}";
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const head = must(scripts[0]); // the one in <head>: scheme, accent, pack
const table = bootTable(themePack as unknown as PackModule);

/** Run index.html's head script as the browser would, with the build's table in it. */
function runHead(search = ""): void {
  window.history.replaceState(null, "", `/${search}`);
  new Function(head.replace(TOKEN, JSON.stringify(table)))();
}
const marks = (): Record<string, string> => Object.fromEntries([...document.documentElement.attributes].filter((a) => /^data-(theme-pack|frame|pack-|fo-)/.test(a.name)).map((a) => [a.name, a.value]));
const sheet = (): string | undefined => document.getElementById(PACK_STYLE_ID)?.textContent ?? undefined;
function reset(): void {
  document.getElementById(PACK_STYLE_ID)?.remove();
  for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
  document.documentElement.removeAttribute("style");
  localStorage.clear();
}
beforeEach(reset);
afterEach(reset);

describe("index.html first paint", () => {
  it("has the build's table to fill in", () => { expect(head).toContain(TOKEN); });

  it.each(BUILTIN_PACKS.map((p) => p.id))("%s: the head script writes what applyThemePack writes", (id) => {
    localStorage.setItem("mini.themePack", JSON.stringify(id));
    localStorage.setItem("mini.theme", JSON.stringify("dark"));
    runHead();
    const early = { marks: marks(), sheet: sheet(), dark: document.documentElement.classList.contains("dark"), scheme: document.documentElement.style.colorScheme };
    expect(early.sheet).toBeTruthy();
    expect(early.dark).toBe(true);
    expect(early.scheme).toBe("dark");
    applyThemePack(packById(id)); // what the bundle does next
    expect({ marks: marks(), sheet: sheet() }).toEqual({ marks: early.marks, sheet: early.sheet });
  });

  it("uses the copy applyThemePack kept for a pack of the person's own", () => {
    const own = { id: "mine", css: ":root[data-theme-pack=\"mine\"]{--ground:#123456}", attrs: { "data-theme-pack": "mine", "data-frame": "classic" } };
    localStorage.setItem("mini.themePack", JSON.stringify("mine"));
    localStorage.setItem(PACK_BOOT_LS, JSON.stringify(own));
    runHead();
    expect(sheet()).toBe(own.css);
    expect(marks()).toEqual(own.attrs);
  });

  it("ignores a kept copy of another pack, no pack, and a pack preview page", () => {
    localStorage.setItem(PACK_BOOT_LS, JSON.stringify({ id: "mine", css: "x{}", attrs: { "data-theme-pack": "mine" } }));
    localStorage.setItem("mini.themePack", JSON.stringify("nope"));
    runHead();
    expect(sheet()).toBeUndefined();
    localStorage.setItem("mini.themePack", JSON.stringify("dial"));
    runHead("?preview=night"); // a preview draws its own pack
    expect(sheet()).toBeUndefined();
    expect(marks()).toEqual({});
  });

  it("applyThemePack keeps the sheet and marks for the next launch, and drops them with the pack", () => {
    applyThemePack(packById("dial"));
    const kept = JSON.parse(must(localStorage.getItem(PACK_BOOT_LS)));
    expect(kept.id).toBe("dial");
    expect(kept.css).toBe(sheet());
    expect(kept.attrs).toMatchObject({ "data-theme-pack": "dial", "data-frame": "dial" });
    applyThemePack(null);
    expect(localStorage.getItem(PACK_BOOT_LS)).toBeNull();
  });

  it("takes off a frame option mark the page was loaded with when the next pack does not carry it", () => {
    document.documentElement.setAttribute("data-fo-stale", "x");
    applyThemePack(packById("night"));
    expect(document.documentElement.hasAttribute("data-fo-stale")).toBe(false);
    document.documentElement.setAttribute("data-fo-stale", "x");
    applyThemePack(null);
    expect(document.documentElement.hasAttribute("data-fo-stale")).toBe(false);
  });
});
