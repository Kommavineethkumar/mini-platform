// The Agent's way in: `builder.drawing.look.v1`, the icon on `builder.draft.create.v1`, and the skills Builder's package brings.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { faceOf, faceSvg } from "../src/core/appIcon";
import { draftFromRequest } from "../src/core/draftCreate";
import { type DrawingLookOutput, LOOK_KINDS, lookAtDrawing } from "../src/core/draw/lookAction";
import { revive } from "../src/core/edit";
import worker from "../src/worker";

const ICON = { hue: 200, layers: [{ role: "back", shapes: '<rect x="6" y="16" width="38" height="42" rx="12" fill="deep"/>' }, { role: "body", shapes: '<rect x="16" y="6" width="42" height="42" rx="12" fill="lit"/><circle cx="37" cy="27" r="8" fill="deep"/>' }] };
const mode = (ground: string, raised: string, ink: string, accent: string, on: string) => ({ ground, raised, field: ground, wash: ground, hair: on === "#ffffff" ? "#d9dcc9" : "#333d2c", ink, muted: ink, faint: ink, accent, "on-accent": on });
const THEME = { name: "Moss", radius: 1, light: mode("#f3f4e8", "#fcfdf4", "#23301c", "#3f6b2a", "#ffffff"), dark: mode("#141a10", "#1f281a", "#e8efdd", "#9cc97f", "#10160c") };
/** The PNG's own width and height. */
const sizeOf = (o: DrawingLookOutput) => { const b = Buffer.from((o.image ?? "").replace("data:image/png;base64,", ""), "base64"); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

describe("builder.drawing.look.v1", () => {
  it("shows each kind of drawing on light and dark, and touches nothing", async () => {
    const no = new Proxy({}, { get: () => { throw new Error("it may use nothing"); } }) as WorkerCtx;
    const look = (input: unknown) => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<DrawingLookOutput>>)["builder.drawing.look.v1"](input, no);
    const icon = await look({ kind: "icon", ...ICON });
    expect([icon.sound, icon.problems, sizeOf(icon)]).toEqual([true, [], [336, 368]]);
    const theme = await look({ kind: "theme", theme: THEME });
    expect([theme.problems, sizeOf(theme)]).toEqual([[], [944, 312]]);
    const picture = await look({ kind: "picture", accent: "#0d7c74", shapes: '<circle cx="120" cy="80" r="50" fill="accent"/>' });
    expect(picture.sound).toBe(false);
    expect(picture.problems.join(" ")).toMatch(/a sign, not a scene/);
    expect(sizeOf(picture)).toEqual([704, 260]);
  });
  it("refuses anything that is not plain shapes, and says what is wrong", () => {
    for (const shapes of ["<script>x()</script>", '<image href="https://x.test/a.png"/>', '<rect x="1" y="1" width="9" height="9" fill="lit" onclick="x()"/>']) {
      const out = lookAtDrawing({ kind: "icon", hue: 200, layers: [ICON.layers[0], { role: "body", shapes }] });
      if (out.image) expect(JSON.stringify(out)).not.toMatch(/onclick/);
      else expect([out.sound, out.problems.length > 0]).toEqual([false, true]);
    }
    expect(lookAtDrawing({ kind: "theme", theme: { light: {} } }).problems[0]).toMatch(/on-accent/);
    for (const bad of [null, {}, { kind: "film" }, { kind: "picture", shapes: "" }]) expect(() => lookAtDrawing(bad)).toThrow();
  });
  it("declares the kinds the code knows, and that it changes nothing", () => {
    const action = manifest.actions.find((a) => a.id === "builder.drawing.look.v1") as unknown as { sideEffect: string; input: { properties: { kind: { enum: string[] } } } };
    expect([action.sideEffect, action.input.properties.kind.enum]).toEqual(["none", [...LOOK_KINDS]]);
  });
});

describe("a draft with an icon the Agent drew", () => {
  it("keeps the icon, through storage too, and shows it", () => {
    const { draft } = draftFromRequest({ sentence: "Track my plants", icon: ICON }, "p1");
    const kept = revive(JSON.parse(JSON.stringify(draft)), "focus");
    expect(kept.drawn).toEqual(draft.drawn);
    expect(faceSvg(faceOf(kept))).toContain("linearGradient");
    expect(faceOf({ ...kept, icon: { glyph: "heart" } }).drawn).toBeUndefined();
    expect(revive({ ...draft, drawn: { hue: 1, layers: [{ role: "body", shapes: "<script/>" }] } }, "focus").drawn).toBeUndefined();
  });
  it("says what is wrong with an icon it cannot use", () => {
    expect(() => draftFromRequest({ sentence: "Track my plants", icon: { hue: 5, layers: [] } }, "p1")).toThrow(/icon cannot be used.*0 layers/);
  });
});

describe("the skills in Builder's package", () => {
  const dir = resolve(process.cwd(), "static/skills");
  it("are where the manifest says, each with a name, a line on when to use it, and only actions that exist", () => {
    expect(manifest.skills).toBe("skills/");
    const known = new Set(manifest.actions.map((a) => a.id));
    for (const name of readdirSync(dir)) {
      expect(existsSync(resolve(dir, name, "SKILL.md"))).toBe(true);
      const text = readFileSync(resolve(dir, name, "SKILL.md"), "utf8");
      expect(text).toMatch(new RegExp(`^---\\nname: ${name}\\ndescription: .{40,}\\n---\\n`));
      for (const [id] of text.matchAll(/builder\.[a-z.]+\.v\d/g)) expect(known).toContain(id);
    }
  });
});
