import { describe, expect, it } from "vitest";
import { faceOf } from "../src/core/appIcon";
import { commit, goTo, redo, reviveApp, undo, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { installedCopy, lookOf, movedTo, named, renameInPage } from "../src/core/naming";
import type { Draft } from "../src/core/types";

const HEADER = { name: "Office Equipment", description: "Who has what.", icon: "box", permissions: [] };
const page = (name: string, body = "") => `<!doctype html><html><head><title>${name}</title></head><body><header><h1 class="grow">${name}</h1></header>${body}<script>const T = "<h1>${name}</h1>";</script></body></html>`;

/** An app with one version for each page, whose last one was asked for after the others. */
async function app(...bodies: string[]): Promise<Draft> {
  let made = await commit(undefined, { html: page("Office Equipment"), header: HEADER, ask: "Track our equipment", status: "done" });
  for (const b of bodies) made = await commit(made, { html: page("Office Equipment", b), ask: b, status: "done" });
  return withApp({ ...draftOf("focus"), projectId: "p1", id: "com.acme.office-equipment-a1b2c3", version: "1.0.1", name: "Office Equipment" }, made);
}

describe("renameInPage", () => {
  it("changes the title and the heading that is the name, and nothing else that holds it", () => {
    const html = page("Tasks", '<button>Tasks</button><h2>Tasks</h2><h1>Tasks</h1>');
    const out = renameInPage(html, ["Tasks"], "R&D <jobs>");
    expect(out).toContain("<title>R&amp;D &lt;jobs&gt;</title>");
    expect(out).toContain('<h1 class="grow">R&amp;D &lt;jobs&gt;</h1>');
    expect(out).toContain("<button>Tasks</button><h2>Tasks</h2><h1>Tasks</h1>");
    expect(out).toContain('const T = "<h1>Tasks</h1>";');
  });
  it("knows a name written with entities or line breaks, and leaves a longer heading alone", () => {
    expect(renameInPage("<h1>\n  Pay &amp; hours\n</h1>", ["Pay & hours"], "Hours")).toBe("<h1>Hours</h1>");
    expect(renameInPage("<h1>Tasks for today</h1>", ["Tasks"], "Jobs")).toBe("<h1>Tasks for today</h1>");
    expect(renameInPage("<h1></h1>", [""], "Jobs")).toBe("<h1></h1>");
  });
});

describe("named", () => {
  it("is one step that keeps the app's id, version and shared records, and Undo and Redo carry it", async () => {
    const d = await app("a list");
    const next = await named(d, { name: "  Kit Room ", icon: { glyph: "truck", colour: "#0b7069" } });
    expect(next.name).toBe("Kit Room");
    expect([next.id, next.version, next.teamKey]).toEqual([d.id, d.version, d.teamKey]);
    expect(faceOf(next)).toEqual({ glyph: "truck", letters: "KR", colour: "#0b7069" });
    expect(next.app?.html).toContain("<title>Kit Room</title>");
    expect(next.app?.turns).toHaveLength(3);
    expect(next.app?.turns[2]?.ask).toBe("Rename it to “Kit Room” and use the truck icon");

    const back = movedTo(next, undo(next.app!));
    expect(back.name).toBe("Office Equipment");
    expect(back.icon).toBeUndefined();
    const again = movedTo(back, redo(back.app!));
    expect(again.name).toBe("Kit Room");
    expect(again.icon).toEqual({ glyph: "truck", colour: "#0b7069" });
  });
  it("an Undo of another step leaves the name alone, and going back over several takes each name back", async () => {
    let d = await named(await app(), { name: "Kit Room" });
    d = withApp(d, await commit(d.app, { html: `${d.app?.html}<!-- x -->`, ask: "x", status: "done" }));
    expect(movedTo(d, undo(d.app!)).name).toBe("Kit Room");
    d = await named(d, { name: "Stores" });
    expect(movedTo(d, goTo(d.app!, 0)).name).toBe("Office Equipment");
    expect(movedTo(d, goTo(d.app!, 2)).name).toBe("Kit Room");
  });
  it("makes no step when nothing changed, and keeps the name when the new one is empty", async () => {
    const d = await app();
    expect(await named(d, { name: "Office Equipment" })).toBe(d);
    expect(await named(d, { name: "   " })).toBe(d);
  });
  it("is still there after the draft is stored and read again, and a damaged one is dropped whole", async () => {
    const d = await named(await app(), { name: "Kit Room", icon: { glyph: "truck" } });
    const read = revive(JSON.parse(JSON.stringify(d)), "focus");
    expect(movedTo(read, undo(read.app!)).name).toBe("Office Equipment");
    const raw = JSON.parse(JSON.stringify(d.app));
    raw.turns[1].naming.from = { name: 3 };
    expect(reviveApp(raw)?.turns[1]?.naming).toBeUndefined();
  });
});

describe("installedCopy", () => {
  it("sends the version Mini has, never changes that were not published", async () => {
    const d = await app("published", "not published");
    const sent = { ...d, sent: [{ version: "1.0.1", turn: d.app!.turns[1]!.id }] };
    const after = await named(sent, { name: "Kit Room" });
    const copy = installedCopy(sent, after, "1.0.1");
    expect(copy?.turn).toBe(d.app!.turns[1]!.id);
    expect(copy?.draft.id).toBe(d.id);
    expect(copy?.draft.app?.html).toContain("published<script>");
    expect(copy?.draft.app?.html).not.toContain("not published");
    expect(copy?.draft.app?.html).toContain('<h1 class="grow">Kit Room</h1>');
    expect(copy?.draft.app?.header.name).toBe("Kit Room");
  });
  it("sends the new step itself when Mini has the version on screen", async () => {
    const d = await app("published");
    const sent = { ...d, sent: [{ version: "1.0.1", turn: d.app!.turns[1]!.id }] };
    const after = await named(sent, { name: "Kit Room" });
    expect(installedCopy(sent, after, "1.0.1")).toEqual({ draft: after, turn: after.app!.turns[2]!.id });
  });
  it("knows the heading of an app that was renamed before names went anywhere", async () => {
    const d = { ...(await app("later")), name: "Kit Room" };
    const sent = { ...d, sent: [{ version: "1.0.1", turn: d.app!.turns[0]!.id }] };
    const after = await named(sent, { name: "Stores" });
    expect(after.app?.html).toContain("<title>Stores</title>");
    expect(installedCopy(sent, after, "1.0.1")?.draft.app?.html).toContain('<h1 class="grow">Stores</h1>');
  });
  it("sends nothing when the version Mini has is not known or no longer kept", async () => {
    const d = await app("a", "b");
    const after = await named(d, { name: "Kit Room" });
    expect(installedCopy(d, after, "1.0.1")).toBeNull();
    const first = d.app!.turns[1]!;
    const { [first.sha]: _gone, ...snapshots } = d.app!.snapshots;
    const pruned = { ...d, sent: [{ version: "1.0.1", turn: first.id }], app: { ...d.app!, snapshots } };
    expect(installedCopy(pruned, after, "1.0.1")).toBeNull();
  });
});

it("lookOf tells a new name, symbol or colour, and nothing else", async () => {
  const d = await app();
  expect(lookOf({ ...d, version: "9.9.9" } as Draft)).toBe(lookOf(d));
  for (const other of [{ ...d, name: "Kit Room" }, { ...d, icon: { glyph: "truck" } }, { ...d, icon: { colour: "#0b7069" } }]) expect(lookOf(other)).not.toBe(lookOf(d));
});
