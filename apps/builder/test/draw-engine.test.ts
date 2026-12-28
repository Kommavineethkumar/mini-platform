import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import { parseReply } from "../src/core/app/format";
import { reviveApp, undo } from "../src/core/app/history";
import type { PromptMessage } from "../src/core/app/prompt";
import { artIn } from "../src/core/draw/pictureArt";
import { readIcon } from "@mini/draw";
import { faceOf, faceSvg } from "../src/core/appIcon";
import { applyPlan, planFromPrompt } from "../src/core/scaffold";
import { lookOf, movedTo, named } from "../src/core/naming";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { unzipStored } from "../src/core/zip";
import type { Draft } from "../src/core/types";

const EMPTY = '<div class="empty"><svg class="art" viewBox="0 0 240 160" aria-hidden="true"><use href="#art-empty"></use></svg><h2>No plants yet</h2></div>';
const page = (body: string) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Pots</title></head>
<body>
<main class="page"><h1>Pots</h1>
${body}
</main>
<script>
document.querySelector("h1").textContent = "Pots";
</script>
</body>
</html>`;
const APP = `@@APP\n{"name":"Pots","description":"Which plant needs water.","icon":"check","permissions":[]}\n@@END\n${page(EMPTY)}`;
const icon = (hue: number) => `@@IDEA a pot\n@@HUE ${hue}\n@@back\n<path d="M12 22H52V50Q52 60 42 60H22Q12 60 12 50Z" fill="deep"/>\n@@body\n<rect x="6" y="12" width="52" height="16" rx="7" fill="lit"/>\n@@detail\n<rect x="24" y="36" width="16" height="6" rx="3" fill="light"/>`;
const scene = (tone: string) => `@@SCENE a pot\n@@SHAPES\n<ellipse cx="120" cy="84" rx="92" ry="60" fill="soft"/><rect x="80" y="60" width="80" height="70" rx="12" fill="${tone}"/><rect x="72" y="50" width="96" height="16" rx="8" fill="deep"/><circle cx="120" cy="34" r="14" fill="mid"/><rect x="40" y="130" width="160" height="6" rx="3" fill="light"/>`;

const FROM_CHAT = { hue: 200, layers: [{ role: "back", shapes: '<rect x="8" y="14" width="40" height="40" rx="12" fill="deep"/>' }, { role: "body", shapes: '<rect x="16" y="8" width="42" height="42" rx="12" fill="lit"/>' }] };

type Kind = "write" | "icon" | "picture";
/** A model that writes, draws icons and draws pictures, each from its own list; "@@OK" once a list is used up. */
function studio(replies: Partial<Record<Kind, (string | Error)[]>>) {
  const asked: Record<Kind, PromptMessage[][]> = { write: [], icon: [], picture: [] };
  const model = async function* (messages: PromptMessage[], _o: ModelOptions): AsyncIterable<ModelChunk> {
    const kind: Kind = messages[0].content.startsWith("You draw app icons") ? "icon" : messages[0].content.startsWith("You draw the pictures") ? "picture" : "write";
    asked[kind].push(messages);
    const reply = replies[kind]?.shift() ?? "@@OK";
    if (reply instanceof Error) throw reply;
    yield { type: "text", text: reply };
  };
  return { model, asked };
}
const start = (): Draft => ({ ...draftOf("focus"), app: undefined, visual: undefined }) as Draft;
const turn = (r: Partial<TurnRequest> & Pick<TurnRequest, "model">) => {
  const lines: string[] = [];
  return runTurn({ draft: start(), ask: "an app for my plants", signal: new AbortController().signal, emit: (l) => lines.push(l), draw: true, drawIcon: true, ...r }).then((result) => ({ ...result, lines }));
};
const unzip = (draft: Draft) => Object.entries(unzipStored(installPackage(draft))).flat().join("\n");
const made = async () => (await turn(studio({ write: [APP], icon: [icon(150)], picture: [scene("accent")] }))).draft;

describe("a new app is drawn while it is written", () => {
  it("gets an icon and a picture of its own, with nothing asked of the person", async () => {
    const s = studio({ write: [APP], icon: [icon(150)], picture: [scene("accent")] });
    const { draft, committed, lines } = await turn(s);
    expect(committed).toBe(true);
    expect(draft.app?.header.drawn).toMatchObject({ hue: 150, layers: [{ role: "back" }, { role: "body" }, { role: "detail" }] });
    expect(artIn(draft.app?.html ?? "")[0].shapes).toContain('fill="accent"');
    expect(s.asked.icon[0][1].content).toContain("an app for my plants");
    expect(lines).toContain(PROGRESS.drawing);
    expect(lines.at(-1)).toBe(PROGRESS.done);
  });
  it("ships the icon flat and in layers, as Mini's launcher wants it", async () => {
    const draft = await made(), manifest = draftToManifest(draft) as { icon: string; iconLayers: string[] };
    expect(manifest.icon).toBe("icon.svg");
    expect(manifest.iconLayers).toEqual(["icon/1-back.svg", "icon/2-body.svg", "icon/3-detail.svg"]);
    const zip = unzip(draft);
    for (const path of ["icon.svg", ...manifest.iconLayers]) expect(zip).toContain(path);
    expect(zip).toContain('<symbol id="art-empty"');
  });
  it("is still made when nothing can be drawn: Mini's own icon and picture stand in", async () => {
    const no = [new Error("busy"), new Error("busy"), new Error("busy")];
    const { draft, committed, status } = await turn(studio({ write: [APP], icon: [...no], picture: [...no] }));
    expect([committed, status]).toEqual([true, "done"]);
    expect(draft.app?.header.drawn).toBeUndefined();
    expect(artIn(draft.app?.html ?? "")).toHaveLength(1);
    expect(draftToManifest(draft)).not.toHaveProperty("iconLayers");
    // The icon in the package is the coloured tile with the app's symbol.
    const tile = faceSvg({ ...faceOf(draft), glyph: "check" });
    expect(tile).toContain('<rect x="5" y="5" width="54" height="54" rx="15" fill="url(#t)"/>');
    expect([faceOf(draft).glyph, (unzip(draft)).includes(tile)]).toEqual(["check", true]);
  });
  it("leaves the tile when each drawing is no good, and on an app made from a template with no model", async () => {
    const poor = Array.from({ length: 5 }, () => "I cannot draw that.");
    const { draft, committed } = await turn(studio({ write: [APP], icon: poor }));
    expect([committed, faceOf(draft).drawn, faceOf(draft).glyph]).toEqual([true, undefined, "check"]);
    const template = applyPlan(planFromPrompt("A focus timer that logs my sessions"), { publisherId: "", publisherName: "" });
    expect(faceOf(template).drawn).toBeUndefined();
    expect(faceSvg(faceOf(template))).toContain('fill="url(#t)"');
  });
  it("draws nothing for a small model, or when it is not asked to", async () => {
    const small = studio({ write: [APP] }), off = studio({ write: [APP] });
    await turn({ model: small.model, contextWindow: 8192 });
    await turn({ model: off.model, draw: false });
    expect([small.asked.icon.length, small.asked.picture.length, off.asked.icon.length]).toEqual([0, 0, 0]);
  });
  it("draws an icon only when the words ask for one, unless every app is to have one", async () => {
    const quiet = studio({ write: [APP] }), asked = studio({ write: [APP], icon: [icon(150)] });
    expect((await turn({ model: quiet.model, drawIcon: false })).draft.app?.header.drawn).toBeUndefined();
    expect([quiet.asked.icon.length, quiet.asked.picture.length > 0]).toEqual([0, true]);
    expect((await turn({ model: asked.model, drawIcon: false, ask: "an app for my plants, with a cactus for its icon" })).draft.app?.header.drawn?.hue).toBe(150);
  });
  it("keeps an icon the Agent drew for it in a chat, and draws no other", async () => {
    const s = studio({ write: [APP] }), read = readIcon(FROM_CHAT);
    if (!read.ok) throw new Error(read.problems.join());
    const { draft } = await turn({ model: s.model, draft: { ...start(), drawn: read.art } });
    expect(draft.app?.header.drawn).toEqual(read.art);
    expect(s.asked.icon).toHaveLength(0);
  });
  it("draws another picture the page asks for by name", async () => {
    const two = APP.replace("</main>", '<svg class="art" viewBox="0 0 240 160"><use href="#art-herb-garden"></use></svg></main>');
    const s = studio({ write: [two], icon: [icon(150)], picture: [scene("accent"), "@@OK", scene("mid")] });
    const { draft } = await turn(s);
    expect(artIn(draft.app?.html ?? "").map((a) => a.id)).toEqual(["art-empty", "art-herb-garden"]);
    expect(s.asked.picture[2][1].content).toContain('"herb garden"');
  });
});

describe("a change", () => {
  it("shows the model the page without its drawings, and keeps them", async () => {
    const draft = await made(), s = studio({ write: ["<<<<<<< SEARCH\n<body>\n<main class=\"page\"><h1>Pots</h1>\n=======\n<body>\n<main class=\"page\"><h1>My pots</h1>\n>>>>>>> REPLACE"] });
    const next = await turn({ ...s, draft, ask: "call it My pots" });
    expect(next.committed).toBe(true);
    expect(s.asked.write[0].map((m) => m.content).join("\n")).not.toMatch(/data-mini-art|"drawn"/);
    expect(artIn(next.draft.app?.html ?? "")).toEqual(artIn(draft.app?.html ?? ""));
    expect(next.draft.app?.header.drawn).toEqual(draft.app?.header.drawn);
    expect([s.asked.icon.length, s.asked.picture.length]).toEqual([0, 0]);
  });
  it("draws a new icon when that is all that is asked, from the one it has, and Undo brings the old one back", async () => {
    const draft = await made(), s = studio({ write: ["@@SAY A cactus it is.\n@@DRAW icon: a small cactus in a pot"], icon: [icon(90)] });
    const next = await turn({ ...s, draft, ask: "make the icon a cactus" });
    expect(next.committed).toBe(true);
    expect(next.draft.app?.header.drawn?.hue).toBe(90);
    expect(s.asked.icon[0][1].content).toMatch(/a small cactus in a pot[\s\S]*@@HUE 150/);
    expect(next.draft.app && undo(next.draft.app).header.drawn?.hue).toBe(150);
    expect(next.draft.app?.html).toBe(draft.app?.html);
  });
  it("puts a new drawing in the place of a symbol chosen before, and a symbol asked for by name in the place of a drawing", async () => {
    const draft = { ...(await made()), icon: { glyph: "heart" } };
    const drawn = (await turn({ ...studio({ write: ["@@DRAW icon: a cactus"], icon: [icon(90)] }), draft, ask: "draw me a cactus icon" })).draft;
    expect([drawn.icon, faceOf(drawn).drawn?.hue]).toEqual([undefined, 90]);
    expect(drawn.app && movedTo(drawn, undo(drawn.app)).icon).toEqual({ glyph: "heart" });
    const again = (await turn({ ...studio({ write: ["@@ICON star"] }), draft: drawn, ask: "use a plain star as the icon" })).draft;
    expect([again.icon, faceOf(again).drawn, faceOf(again).glyph]).toEqual([{ glyph: "star" }, undefined, "star"]);
    expect(again.app && faceOf(movedTo(again, undo(again.app))).drawn?.hue).toBe(90);
    expect(lookOf(drawn)).not.toBe(lookOf(again));
    const back = await named(again, { name: again.name });
    expect([back.app?.turns.at(-1)?.ask, faceOf(back).drawn?.hue]).toEqual(["Use the icon Mini drew", 90]);
  });
  it("draws a picture again when asked", async () => {
    const draft = await made(), s = studio({ write: ["@@DRAW art-empty: a watering can"], picture: [scene("mid")] });
    const next = await turn({ ...s, draft, ask: "show a watering can when it is empty" });
    expect(artIn(next.draft.app?.html ?? "")[0].shapes).toContain('height="70" rx="12" fill="mid"');
    expect(s.asked.picture[0][1].content).toContain("a watering can");
  });
  it("says so when the drawing asked for did not come out, and changes nothing", async () => {
    const draft = await made(), no = Array.from({ length: 5 }, () => "I cannot draw.");
    const next = await turn({ ...studio({ write: ["@@DRAW icon: a cactus"], icon: no }), draft, ask: "a cactus icon" });
    expect([next.committed, next.status, next.problems[0].code]).toEqual([false, "failed", "draw.none"]);
  });
});

describe("what is kept", () => {
  it("reads a stored icon back only as plain shapes", async () => {
    const app = (await made()).app;
    const raw = JSON.parse(JSON.stringify(app));
    expect(reviveApp(raw)?.header.drawn).toEqual(app?.header.drawn);
    raw.header.drawn.layers[0].shapes = "<script>x()</script>";
    expect(reviveApp(raw)?.header).not.toHaveProperty("drawn");
    expect(readIcon({ hue: "x", layers: "y" }).ok).toBe(false);
  });
  it("reads @@DRAW lines beside edits or alone", () => {
    expect(parseReply("@@DRAW icon: a fox\n@@DRAW #art-empty - a den")).toEqual({ kind: "edits", blocks: [], draws: [{ what: "icon", wish: "a fox" }, { what: "art-empty", wish: "a den" }] });
    const both = parseReply("@@DRAW icon: a fox\n<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE");
    expect(both).toMatchObject({ kind: "edits", blocks: [{ search: "a", replace: "b" }], draws: [{ what: "icon" }] });
  });
});
