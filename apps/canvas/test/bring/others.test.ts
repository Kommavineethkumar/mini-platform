import { describe, expect, it } from "vitest";
import { boardTitle, readBoardText } from "../../src/bring/read";
import type { BoxShape, Doc, Shape } from "../../src/model";
import { withPictures } from "../../src/bring/boardPictures";
import { besideOps, printOf, readBrought, remember, takeBack } from "../../src/bring/place";
import { transact, type ShapeId } from "../../src/model";
import { Layout } from "../../src/spatial";

const boxes = (doc: Doc) => [...doc.values()] as BoxShape[];

describe("sticky notes from a table", () => {
  it("reads FigJam's columns, and leaves who wrote them behind", async () => {
    const b = await readBoardText("stickies.csv", '"Content","Created by"\r\n"Faster start","Ann"\r\n"Two\nlines","Bo"\r\n"",""\r\n');
    expect(boxes(b.doc).map((s) => [s.kind, s.text])).toEqual([["sticky", "Faster start"], ["sticky", "Two\nlines"]]);
    expect(b.notes).toContain("Who wrote each note stays behind.");
    expect(JSON.stringify([...b.doc])).not.toContain("Ann");
  });
  it("reads a table with no names over its columns, as Miro writes it", async () => {
    const b = await readBoardText("Retro.csv", '"Went well"\n"Shipping on Friday","Good tests"\n"To change"\n"\'=SUM(A1)"\n');
    expect(boxes(b.doc).map((s) => s.text)).toEqual(["Went well", "Shipping on Friday", "Good tests", "To change", "=SUM(A1)"]);
    expect(b.notes.join(" ")).toContain("names of frames, so those become notes too");
  });
  it("makes a frame of each group, in tidy rows that do not overlap", async () => {
    const rows = Array.from({ length: 11 }, (_, i) => `${i % 2 ? "Later" : "Now"},Note ${i} ${"word ".repeat(i * 6)},${i % 2 ? "Blue" : "#d5e8d4"}`);
    const b = await readBoardText("x.csv", `Frame,Text,Color\n${rows.join("\n")}\n`), frames = boxes(b.doc).filter((s) => s.kind === "frame");
    expect(frames.map((f) => f.text)).toEqual(["Now", "Later"]);
    expect(new Set(boxes(b.doc).filter((s) => s.kind === "sticky").map((s) => s.fill))).toEqual(new Set(["ok", "progress"]));
    const layout = new Layout(b.doc), notes = [...b.doc.keys()].filter((id) => b.doc.get(id)?.kind === "sticky").map((id) => layout.bounds(id));
    for (const [i, p] of notes.entries()) for (const q of notes.slice(i + 1)) expect(!!p && !!q && p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).toBe(false);
  });
  it("says so when there are no words", async () => { await expect(readBoardText("x.csv", "Text\n\n")).resolves.toMatchObject({}); await expect(readBoardText("x.csv", ",,\n,,")).rejects.toThrow("no words"); });
});

describe("text files", () => {
  it("reads Mermaid, by itself or in a Markdown file, and an outline", async () => {
    const flow = "flowchart TD\n  A[Start] --> B{Ready?}\n";
    const [one, two] = [await readBoardText("a.mmd", flow), await readBoardText("a.md", `# Notes\n\n\`\`\`mermaid\n${flow}\`\`\`\n`)];
    expect(one.what).toBe("Mermaid flowchart");
    expect(one.doc.size).toBe(3);
    expect([...two.doc]).toEqual([...one.doc]);
    const outline = await readBoardText("Trip.txt", "Trip\n  - Pack\n  - Book\n");
    expect(outline.what).toBe("Outline");
    expect(outline.doc.size).toBe(5);
    await expect(readBoardText("a.mmd", "sequenceDiagram\n A->>B: hi")).rejects.toThrow("another kind of diagram");
  });
  it("names the board by the file", async () => {
    const b = await readBoardText("Trip.txt", "Trip\n a");
    expect(boardTitle(b, "deep/My trip.drawio.svg")).toBe("My trip");
    expect(boardTitle(b, "../../etc/pass:wd.txt")).toBe("pass wd");
  });
});

const rect = (x: number, more: Partial<BoxShape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x, y: 0, w: 100, h: 50, rot: 0, fill: "ok", stroke: "ok", ...more });
describe("onto a board and back", () => {
  const came: Doc = new Map<ShapeId, Shape>([
    ["c:1", { ...rect(1000), kind: "frame", w: 500, h: 400 } as Shape], ["c:2", rect(10, { parent: { id: "c:1", pos: "V" } })], ["c:3", rect(2000, { parent: { id: "root", pos: "W" } })],
    ["c:4", { kind: "connector", parent: { id: "root", pos: "X" }, from: { shape: "c:2", side: "auto" }, to: { x: 2000, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "ok" }],
  ]);
  const board: Doc = new Map([["me:1", rect(0, { y: 300 })]]);
  let n = 0;
  const put = () => { const { ops, ids } = besideOps(new Layout(board), came, () => `new:${++n}`); return { ids, ops, doc: transact(board, ops).doc }; };

  it("stands beside what is there, in front, and keeps its own places", () => {
    const { ids, ops, doc } = put(), at = (i: number) => doc.get(ops[i]?.id ?? "x:0") as BoxShape;
    expect(ids).toHaveLength(3);
    expect(at(0)).toMatchObject({ kind: "frame", x: 220, y: 300 });
    expect(at(1)).toMatchObject({ x: 10, y: 0, parent: { id: ops[0]?.id } });
    expect(at(2)).toMatchObject({ x: 1220, y: 300 });
    expect(at(0).parent.pos > "V").toBe(true);
    expect(doc.get(ops[3]?.id ?? "x:0")).toMatchObject({ from: { shape: ops[1]?.id }, to: { x: 1220, y: 309 } });
  });

  it("goes again, except for what was changed or is in use", () => {
    const { ops, doc } = put(), ids = ops.map((o) => o.id), was = readBrought(JSON.parse(JSON.stringify(remember(ids.map((id) => [id, doc.get(id) as Shape] as const), "a.drawio", 5, false))));
    if (!was) throw new Error("not kept");
    const all = takeBack(doc, was);
    expect([all.ops.length, all.stays, all.empties]).toEqual([4, 0, false]);
    expect([...transact(doc, all.ops).doc]).toEqual([...board]);
    const [frame, inner, loose] = ids as [ShapeId, ShapeId, ShapeId];
    // The frame was moved: it and what is in it stay. Its line can go.
    const moved = takeBack(transact(doc, [{ op: "update", id: frame, patch: { x: 5 } }]).doc, was);
    expect([moved.ops.length, moved.stays]).toEqual([2, 2]);
    // A note of the person's own in the frame keeps the frame, and their line keeps the shape it ends on.
    const mine = transact(doc, [
      { op: "create", id: "me:2", shape: rect(0, { parent: { id: frame, pos: "Z" } }) },
      { op: "create", id: "me:3", shape: { kind: "connector", parent: { id: "root", pos: "Z" }, from: { shape: "me:1", side: "auto" }, to: { shape: loose, side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "ok" } },
    ]).doc, left = takeBack(mine, was);
    expect(new Set(left.ops.map((o) => o.id))).toEqual(new Set([ids[3], inner]));
    expect(left.stays).toBe(2);
  });

  it("tells a shape by what it is, not by the order of its fields", () => {
    expect(printOf({ x: 1, kind: "rect", parent: { pos: "V", id: "root" } } as unknown as Shape)).toBe(printOf({ kind: "rect", parent: { id: "root", pos: "V" }, x: 1 } as unknown as Shape));
    expect(readBrought({ v: 1, shapes: "x" })).toBeNull();
  });
});

it("keeps the pictures there is room for, and an empty box for the others", async () => {
  const b = await readBoardText("a.excalidraw", JSON.stringify({ type: "excalidraw", elements: [1, 2].map((i) => ({ id: `${i}`, type: "image", x: 0, y: 0, width: 9, height: 9, fileId: "f" })), files: { f: { dataURL: "data:image/png;base64,iVBORw0KGgo=" } } }));
  let n = 0;
  const got = await withPictures(b, async () => (n++ ? null : { src: "data:image/png;base64,iVBORw0KGgo=", w: 9, h: 9 }));
  expect(boxes(got.doc).map((s) => [!!s.picture, s.text])).toEqual([[true, undefined], [false, "Picture"]]);
  expect(got.notes.at(-1)).toBe("1 picture could not be kept. An empty box stands in its place.");
});
