// A theme's finish (state/finish.ts): the three themes that have one, every app's colour on them, and what reaches an app.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contrastRatio } from "@mini/kit";
import { describe, expect, it } from "vitest";
import { lookMessages } from "./appLooks";
import { appTint, bandOf, finishFor, PACK_FINISHES, reads, TINTED_APPS } from "./finish";
import { BUILTIN_PACKS, packFile, parseThemePack, type PackMode, type ThemePack } from "./themePack";

const MODES: readonly PackMode[] = ["light", "dark"];
const FINISHED = BUILTIN_PACKS.filter((p) => p.finish);
const APPS = [...TINTED_APPS, "com.example.unknown", "org.someone.else"];

describe("the finished themes", () => {
  it("ship one theme per finish, in the picker's list, each in its own words", () => {
    expect(FINISHED.map((p) => [p.id, p.name, p.finish])).toEqual([["soft-light", "Soft light", "soft-light"], ["crafted", "Crafted", "crafted"], ["full-colour", "Full colour", "full-colour"]]);
    expect(FINISHED.map((p) => p.finish)).toEqual([...PACK_FINISHES]);
  });
  it("no other theme has a finish, so none of them changes", () => {
    for (const p of BUILTIN_PACKS.filter((x) => !x.finish)) expect(lookMessages("dev.mini.notes", "light", {}, "system", "system", p, false).pack.tokens, p.id).not.toHaveProperty("x-band");
  });
  it("survive being saved as a file and read back", () => {
    for (const p of FINISHED) expect(parseThemePack(packFile(p))).toEqual({ ok: true, pack: p });
  });
});

describe("an app's colour", () => {
  it("is in the app's own icon", () => {
    for (const id of TINTED_APPS) {
      const svg = readFileSync(join(__dirname, `../iconPacks/jelly/${id}/icon.svg`), "utf8").toLowerCase();
      expect(svg, id).toContain(appTint(id).mid);
      if (id !== "dev.mini.sysmon") expect(svg, id).toContain(appTint(id).deep);
    }
  });
  it("is always the same for an app Mini does not know, and a name from Object.prototype is only an id", () => {
    expect(appTint("com.example.unknown")).toBe(appTint("com.example.unknown"));
    expect(appTint("constructor").mid).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("words on an app's colour", () => {
  for (const p of FINISHED) for (const mode of MODES) {
    it(`${p.name}, ${mode}: every grey reads at 4.5:1 on every app's lists, washes and rows`, () => {
      for (const app of APPS) {
        const { tokens, c } = finishFor(p.finish as NonNullable<ThemePack["finish"]>, p[mode], mode, app);
        for (const [name, v] of Object.entries({ side: tokens.side, wash: tokens.wash, ...c })) if (v) expect(reads(p[mode], v), `${app} ${name} ${v}`).toBe(true);
      }
    });
    it(`${p.name}, ${mode}: ink reads at 7:1 on every app's band`, () => {
      for (const app of APPS) expect(contrastRatio(p[mode].ink, bandOf(p[mode], mode, appTint(app))), app).toBeGreaterThanOrEqual(7);
    });
  }
});

describe("what an app hears", () => {
  const soft = FINISHED[0] as ThemePack;
  it("the mark, and its own colour", () => {
    const notes = lookMessages("dev.mini.notes", "light", {}, "system", "system", soft, false).pack;
    const files = lookMessages("dev.mini.files", "light", {}, "system", "system", soft, false).pack;
    expect(notes.look?.m).toContain("finish-soft-light");
    expect(notes.tokens?.["x-app"]).toBe(appTint("dev.mini.notes").mid);
    expect(files.tokens?.side).not.toBe(notes.tokens?.side);
  });
  it("neither under Increase contrast: the kit's own drawing comes back", () => {
    const more = lookMessages("dev.mini.notes", "light", {}, "system", "more", soft, false).pack;
    expect(more.look).toBeUndefined();
    expect(more.tokens?.side).toBe(soft.light.side);
  });
  it("fits the address an app frame is opened on", () => {
    for (const p of FINISHED) for (const mode of MODES) for (const app of TINTED_APPS) {
      const { tokens, look } = lookMessages(app, mode, {}, "system", "system", p, false).pack;
      expect(encodeURIComponent(JSON.stringify({ d: 1, t: tokens, c: look?.c, m: look?.m })).length, `${p.id} ${mode}`).toBeLessThan(4096);
    }
  });
});

describe("theme.finish in a file", () => {
  const file = () => JSON.parse(JSON.stringify(packFile(FINISHED[0] as ThemePack))) as { kind: string; theme: Record<string, unknown> & { tokens: Record<string, Record<string, string>> } };
  it("is one of the known words", () => {
    const f = file(); f.theme.finish = "url(x)";
    expect(parseThemePack(f)).toMatchObject({ ok: false, errors: [`theme.finish must be one of ${PACK_FINISHES.join(", ")}`] });
  });
  it("needs format 2, and the colours it draws with", () => {
    const f = file(); delete f.theme.tokens.dark?.["x-band"];
    expect(parseThemePack(f)).toMatchObject({ ok: false, errors: ["theme.finish needs tokens.dark.x-band"] });
    const g = file(); g.theme.format = 1; delete g.theme.scales; delete g.theme.components;
    expect(parseThemePack(g)).toMatchObject({ ok: false, errors: ['theme.finish needs "format": 2'] });
  });
});
