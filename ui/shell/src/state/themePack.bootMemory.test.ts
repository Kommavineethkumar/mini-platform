// @vitest-environment happy-dom
// Rollback safety of the boot memory (spec 5.4): a shell from before format 2 must never paint a format 2 pack's colours.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PACK_BOOT_LS, PACK_BOOT_V2_LS, PACK_STYLE_ID, applyThemePack, parseThemePack, type ThemePack } from "./themePack";

const HERE = dirname(fileURLToPath(import.meta.url));
const SHELL = join(HERE, "../..");
const OLD_COMMIT = "d6ffda013"; // the last shell whose index.html first-paint script predates format 2 boot memory
const mist = parseThemePack(JSON.parse(readFileSync(join(HERE, "../themes/mist/theme.json"), "utf8"))) as unknown as { ok: boolean; pack: ThemePack };

function firstPaintScript(html: string): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("no first-paint script");
  return m[1].replace("/*__MINI_BOOT_PACKS__*/{}", "{}");
}
const runFirstPaint = (script: string): void => { new Function(script)(); };
// The old script is pinned as a fixture (a shallow CI or release checkout has no history); the header comment ends at "-->\n".
const FIXTURE = join(HERE, "themePack.bootMemory.oldIndex.html");
const fixtureHtml = (): string => { const t = readFileSync(FIXTURE, "utf8"); return t.slice(t.indexOf("-->\n") + 4); };
const oldScript = (): string => firstPaintScript(fixtureHtml());
/** index.html at the old commit, or null when the checkout does not have it (shallow clone). */
function oldIndexFromGit(): string | null {
  try { return execFileSync("git", ["show", `${OLD_COMMIT}:ui/shell/index.html`], { cwd: SHELL, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
}
const newScript = (): string => firstPaintScript(readFileSync(join(SHELL, "index.html"), "utf8"));
const MIST_COLOUR = /#f?[0-9a-f]{3,8}/i;

function reset(): void {
  localStorage.clear();
  document.getElementById(PACK_STYLE_ID)?.remove();
  for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
}
beforeEach(() => { reset(); if (!window.matchMedia) window.matchMedia = (() => ({ matches: false })) as never; });
afterEach(reset);

describe("format 2 boot memory", () => {
  it("the pinned old first-paint page equals git history (skipped when the commit is not in this checkout)", (ctx) => {
    const git = oldIndexFromGit();
    if (git === null) return ctx.skip();
    expect(fixtureHtml()).toBe(git);
  });

  it("parses Mist as format 2", () => { expect(mist.ok).toBe(true); expect(mist.pack.format).toBe(2); });

  it("is written under mini.packBoot.v2, never mini.packBoot", () => {
    applyThemePack(mist.pack);
    expect(localStorage.getItem(PACK_BOOT_LS)).toBeNull();
    const v2 = JSON.parse(localStorage.getItem(PACK_BOOT_V2_LS) ?? "null");
    expect(v2.id).toBe(mist.pack.id);
    expect(v2.css).toMatch(MIST_COLOUR);
  });

  it("is not read by the OLD first-paint script: no colour reaches the document", () => {
    localStorage.setItem("mini.themePack", JSON.stringify(mist.pack.id));
    applyThemePack(mist.pack);
    reset2KeepStorage();
    runFirstPaint(oldScript());
    expect(document.getElementById(PACK_STYLE_ID)).toBeNull();
    expect(document.documentElement.getAttribute("data-theme-pack")).toBeNull();
    expect(document.documentElement.hasAttribute("data-look")).toBe(false);
  });

  it("is read by the NEW first-paint script (flash-free first frame)", () => {
    localStorage.setItem("mini.themePack", JSON.stringify(mist.pack.id));
    applyThemePack(mist.pack);
    const css = document.getElementById(PACK_STYLE_ID)?.textContent;
    reset2KeepStorage();
    runFirstPaint(newScript());
    expect(document.getElementById(PACK_STYLE_ID)?.textContent).toBe(css);
  });

  it("keeps the choice for a roll forward", () => {
    localStorage.setItem("mini.themePack", JSON.stringify(mist.pack.id));
    applyThemePack(mist.pack);
    runFirstPaint(oldScript());
    expect(JSON.parse(localStorage.getItem("mini.themePack") ?? "null")).toBe(mist.pack.id);
    expect(localStorage.getItem(PACK_BOOT_V2_LS)).not.toBeNull();
  });
});

describe("migration of memory written by the current build", () => {
  it("moves a format 2 copy out of mini.packBoot on the first apply", () => {
    localStorage.setItem("mini.themePack", JSON.stringify(mist.pack.id));
    localStorage.setItem(PACK_BOOT_LS, JSON.stringify({ id: mist.pack.id, css: "html{--x:#123456}", attrs: { "data-look": "x" } }));
    runFirstPaint(newScript()); // new shell still paints the old copy once
    expect(document.getElementById(PACK_STYLE_ID)?.textContent).toContain("#123456");
    reset2KeepStorage();
    applyThemePack(mist.pack);
    expect(localStorage.getItem(PACK_BOOT_LS)).toBeNull();
    expect(localStorage.getItem(PACK_BOOT_V2_LS)).not.toBeNull();
  });

  it("clears the format 2 copy when no pack is chosen", () => {
    applyThemePack(mist.pack);
    applyThemePack(null);
    expect(localStorage.getItem(PACK_BOOT_LS)).toBeNull();
    expect(localStorage.getItem(PACK_BOOT_V2_LS)).toBeNull();
  });
});

function reset2KeepStorage(): void {
  document.getElementById(PACK_STYLE_ID)?.remove();
  for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
}
