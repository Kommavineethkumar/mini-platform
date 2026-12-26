// An app's own icon (core/appIcon.ts, docs/design/builder-app-icons.md): a coloured tile with a symbol or the app's initials, the
// same drawing in the package and in Builder.
import { describe, expect, it } from "vitest";
import { ICONS } from "@mini/kit/src/icons";
import { APP_GLYPHS } from "../src/core/app/appGlyphs";
import { styleElement } from "../src/core/app/look";
import { systemPrompt } from "../src/core/app/prompt";
import { ICON_CHOICES, colourFor, faceFrom, faceOf, faceSvg, faceUrl, glyphBody, glyphName, initialsOf, isGlyph, markOf, reviveIcon, reviveMark } from "../src/core/appIcon";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { scaffoldFiles } from "../src/core/generate";
import { ACCENTS } from "../src/core/look";
import { installPackage } from "../src/core/package";
import { Store } from "../src/core/persist";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const teal = styleElement({ layout: "focus", accent: "teal", density: "regular", display: "sans" });
const app = (icon: string, html = "<h1>Hi</h1>"): AppDraft => ({ html: `<!doctype html><html><head>${html}</head><body></body></html>`, header: { name: "Tasks", description: "d", icon, permissions: [] }, turns: [], head: -1, snapshots: {} });
const draft = (icon: string, over: Partial<Draft> = {}): Draft => ({ ...draftOf("focus"), id: "com.acme.tasks", name: "Team Tasks", app: app(icon), ...over });

describe("what an app's icon is made of", () => {
  it("has the symbol the app was made with, in the app's own colour", () => {
    expect(faceOf(draft("truck", { app: app("truck", teal) }))).toEqual({ glyph: "truck", letters: "TT", colour: "#0b7069" });
    expect(faceOf(draft("list", { app: app("list", "<style>:root{--accent:#B5D}</style>") })).colour).toBe("#bb55dd");
  });

  it("has its initials when the symbol is not one Mini has, and a colour that stays the same", () => {
    for (const icon of ["nope", "", "constructor", "__proto__"]) {
      const face = faceOf(draft(icon, { projectId: "p1" }));
      expect(face.glyph, icon).toBe("");
      expect(face.colour).toBe(colourFor("p1"));
    }
    // The host tiles older icons in the same colours (crates/mini-host/src/icon_tile.rs has the same pairs).
    expect(colourFor("com.acme.tally-1a2b3c")).toBe("#0d7c74");
    expect(colourFor("com.acme.studioinvoices-9f8e7d")).toBe("#0d7c74");
    expect(ACCENTS.map((a) => a.value)).toContain(colourFor("p1"));
    expect(new Set(["a", "b", "c", "d", "e", "f", "g"].map(colourFor)).size).toBeGreaterThan(2);
  });

  it("has what the person chose; what they left out follows the app", () => {
    expect(faceOf(draft("list", { icon: { glyph: "truck", colour: "#C42D72" } }))).toEqual({ glyph: "truck", letters: "TT", colour: "#c42d72" });
    expect(faceOf(draft("list", { icon: { glyph: "" } })).glyph).toBe("");
    expect(faceOf(draft("list", { icon: { colour: "#c42d72" } })).glyph).toBe("list");
  });

  it("takes initials in any script, whole letters only", () => {
    expect(initialsOf("Studio Invoices")).toBe("SI");
    expect(initialsOf("tally")).toBe("T");
    expect(initialsOf("  (new) client's log ")).toBe("NC");
    expect(initialsOf("3D prints")).toBe("3P");
    expect(initialsOf("कार्य सूची")).toMatch(/^का.*सू$/u);
    expect(initialsOf("—")).toBe("A");
  });
});

describe("the drawing", () => {
  it("is a tile with every colour written out, so it shows on a light and a dark ground", () => {
    const svg = faceSvg(faceOf(draft("list")));
    expect(svg).toContain('viewBox="0 0 64 64"');
    expect(svg).toContain(ICONS.list);
    expect(svg).not.toContain("currentColor");
    expect(svg).toContain('stroke="#ffffff"');
    // A pale colour takes a dark symbol.
    expect(faceSvg({ glyph: "list", letters: "T", colour: "#ffe082" })).toContain('stroke="#18181b"');
  });

  it("writes initials as text and nothing a name could smuggle in", () => {
    expect(faceSvg({ glyph: "", letters: "SI", colour: "#2563eb" })).toMatch(/<text [^>]*>SI<\/text>/);
    expect(faceSvg({ glyph: "", letters: '<"', colour: "#2563eb" })).toMatch(/>&#60;&#34;<\/text>/);
  });

  it("draws every symbol the model may pick and a person is offered, with no script in any", () => {
    const asked = (/"icon":"<one of: ([^>]+)>"/.exec(systemPrompt())?.[1] ?? "").split(",").map((n) => n.trim());
    expect(asked.length).toBeGreaterThan(15);
    for (const name of [...asked, ...ICON_CHOICES, ...Object.keys(APP_GLYPHS)]) {
      expect(glyphBody(name), name).toBeTruthy();
      expect(glyphBody(name), name).not.toMatch(/<script|\bon[a-z]+=|href=/i);
      expect(glyphName(name)).toMatch(/^[A-Z][A-Za-z ]+$/);
    }
    expect(new Set(ICON_CHOICES).size).toBe(ICON_CHOICES.length);
    expect(new Set(ICON_CHOICES.map(glyphName)).size).toBe(ICON_CHOICES.length);
    for (const name of Object.keys(APP_GLYPHS)) expect(ICONS, `one name, one drawing: ${name}`).not.toHaveProperty(name);
    expect(isGlyph("toString")).toBe(false);
  });

  it("fits a row of Mini's sidebar, which takes a picture of at most 8 KB", () => {
    for (const glyph of ["", ...ICON_CHOICES]) expect(faceUrl({ glyph, letters: "WW", colour: "#2563eb" }).length, glyph).toBeLessThan(8 * 1024);
  });
});

describe("where it goes", () => {
  it("is the package's icon.svg, chosen or not", () => {
    const icon = (d: Draft) => unzipStored(installPackage(d))["icon.svg"];
    expect(icon(draft("clock"))).toBe(faceSvg(faceOf(draft("clock"))));
    const chosen = draft("clock", { icon: { glyph: "truck", colour: "#0d7c74" } });
    expect(icon(chosen)).toBe(faceSvg({ glyph: "truck", letters: "TT", colour: "#0d7c74" }));
  });

  it("is a blueprint project's icon too, with the blueprint's symbol", () => {
    expect(scaffoldFiles(draftOf("focus"))["icon.svg"]).toContain(ICONS.clock);
  });

  it("the choice is kept with the draft, and a damaged one is left out", () => {
    expect(revive({ ...draft("list"), icon: { glyph: "truck", colour: "#0D7C74", x: 1 } }, "focus").icon).toEqual({ glyph: "truck", colour: "#0d7c74" });
    for (const raw of [null, "truck", { glyph: "nope" }, { colour: "red" }, {}]) expect(reviveIcon(raw)).toBeUndefined();
    expect(reviveMark({ glyph: "nope", colour: "#0d7c74" })).toBeUndefined();
  });

  it("the list of apps notes each icon, and an older app's once it is known, without moving it", async () => {
    const kv = new Map<string, unknown>();
    const store = new Store({ get: async (k) => kv.get(k), set: async (k, v) => { kv.set(k, structuredClone(v)); } });
    const d = await store.create("Team Tasks");
    expect((await store.projects())[0].mark).toBeUndefined();
    await store.save({ ...d, app: app("truck") });
    expect((await store.projects())[0].mark).toEqual(markOf({ ...d, app: app("truck") }));
    kv.set("builder:projects:v2", [{ id: "old", name: "Old", blueprint: "focus", updatedAt: 5 }]);
    const again = new Store({ get: async (k) => kv.get(k), set: async (k, v) => { kv.set(k, structuredClone(v)); } });
    await again.noteMarks({ old: { glyph: "cart", colour: "#0d7c74" }, other: { glyph: "", colour: "#0d7c74" } });
    expect(await again.projects()).toEqual([{ id: "old", name: "Old", blueprint: "focus", updatedAt: 5, mark: { glyph: "cart", colour: "#0d7c74" } }]);
    await again.rename("old", "Old one").catch(() => {});
    expect(faceFrom({ id: "x", name: "Old one" })).toEqual({ glyph: "", letters: "OO", colour: colourFor("x") });
  });
});
