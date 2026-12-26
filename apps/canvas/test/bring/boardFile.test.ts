import { describe, expect, it } from "vitest";
import { readBoardFile, writeBoard } from "../../src/bring/boardFile";
import { readBoardText } from "../../src/bring/read";
import { BOX_KINDS, FILLS, type Doc, type Shape, type ShapeId, validShape } from "../../src/model";
import { makeTable, sizedTable, tableOf, withFill, type Table } from "../../src/table";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
/** A board with every kind, colour, line and field a file may hold. */
function everything(): Doc {
  const doc = new Map<ShapeId, Shape>();
  let n = 0;
  const id = (): ShapeId => `abc:${++n}`;
  const frame = id(), inner = id();
  doc.set(frame, { kind: "frame", parent: { id: "root", pos: "V" }, x: -40.5, y: 12.25, w: 900, h: 700, rot: 0.3, fill: "neutral", stroke: "neutral", text: "Plan", clip: true, skip: true, notes: "Say hello\nthen wait", timeline: { v: 1, from: "2026-12-01", by: "week", count: 6 } });
  doc.set(inner, { kind: "frame", parent: { id: frame, pos: "V" }, x: 10, y: 20, w: 300, h: 200, rot: 0, fill: "none", stroke: "neutral" });
  BOX_KINDS.forEach((kind, i) => { doc.set(id(), { kind, parent: { id: i % 2 ? inner : "root", pos: `W${i + 1}V` }, x: i * 10.75, y: 1 - i, w: 100 + i, h: 50, rot: i / 7, fill: FILLS[i % FILLS.length] ?? "none", stroke: FILLS[(i + 1) % FILLS.length] ?? "none", text: `“Ünïcode” ${i} <b>&amp;</b>\n=1+1`, ...(i % 3 ? { textSize: i % 2 ? "small" : "large" } : {}), ...(i === 1 ? { locked: true } : {}), ...(i === 2 ? { hidden: true } : {}) }); });
  const table = withFill(tableOf({ kind: "table", table: makeTable([["Owner", "Budget"], ["Priya", "1,200"]], { head: true }) }) as Table, { r0: 1, r1: 1, c0: 0, c1: 0 }, "ok");
  doc.set(id(), sizedTable({ kind: "table", parent: { id: "root", pos: "WV" }, x: 3, y: 4, w: 1, h: 1, rot: 0, fill: "neutral", stroke: "neutral", text: "Costs", table }));
  const a = id(), b = id();
  doc.set(a, { kind: "rect", parent: { id: "root", pos: "X" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "neutral", stroke: "none", text: "Harbour", picture: { src: PNG, w: 10, h: 10, tone: "#aabbcc" }, source: { kind: "page", url: "https://example.org/a", title: "A" } });
  doc.set(b, { kind: "pill", parent: { id: "root", pos: "Y" }, x: 5, y: 5, w: 10, h: 10, rot: 0, fill: "ok", stroke: "ok", mind: { dir: "left", folded: true } });
  for (const [k, line] of [undefined, "dashed", "thick"].entries()) {
    doc.set(id(), { kind: "connector", parent: { id: "root", pos: `Z${k + 1}` }, from: { shape: a, side: "top" }, to: k ? { shape: b, side: "auto" } : { x: 1.5, y: -2 }, route: k ? "elbow" : "straight", fromHead: k ? "arrow" : "none", toHead: "arrow", stroke: "danger", ...(line ? { line: line as "dashed" } : {}), text: "yes", labelAt: 0.25, textSize: "small" });
  }
  return doc;
}

describe("a board file", () => {
  it("holds every shape, and what goes out comes back the same", async () => {
    const doc = everything();
    for (const [id, s] of doc) expect(validShape(id, s)).toBeNull();
    const back = await readBoardText("Plan.miniboard", writeBoard(doc, "Launch plan"));
    expect(back.title).toBe("Launch plan");
    expect(back.left).toEqual([]);
    expect([...back.doc]).toEqual([...doc]);
  });

  it("keeps a shape of a newer Canvas whole, and says so", () => {
    const doc = new Map<ShapeId, Shape>([["a:1", { kind: "star", parent: { id: "root", pos: "V" }, x: 1, y: 2, w: 3, h: 4, points: [1, 2] } as unknown as Shape]]);
    const back = readBoardFile(JSON.parse(writeBoard(doc, "")));
    expect([...back.doc]).toEqual([...doc]);
    expect(back.notes.join(" ")).toContain("1 shape was made by a newer Canvas and shows as a plain box here.");
  });

  it("leaves what is about this computer or an app made here out of the file", () => {
    const base = { parent: { id: "root" as const, pos: "V" }, x: 0, y: 0, w: 9, h: 9, rot: 0, fill: "ok" as const, stroke: "ok" as const };
    const doc = new Map<ShapeId, Shape>([
      ["a:1", { kind: "rect", ...base, text: "Fix the door", thing: { app: "dev.mini.teamboard", id: "t1" }, source: { kind: "document", path: "/Users/ann/secret.pdf" } }],
      ["a:2", { kind: "frame", ...base, madeIn: { app: "builder", name: "Doors", at: 1 }, talk: { key: "abcdefgh12345678" }, review: { sketch: "abcdefgh12345678" }, sketched: [{ k: "button", t: "Go" }] }],
    ]);
    const text = writeBoard(doc, "x");
    for (const word of ["secret", "Doors", "teamboard", "abcdefgh", "sketched"]) expect(text).not.toContain(word);
    expect(text).toContain("Fix the door");
  });

  it("keeps how a map of code looks, and leaves out the folder it was drawn of", () => {
    const base = { parent: { id: "root" as const, pos: "V" }, x: 0, y: 0, w: 90, h: 40, rot: 0, fill: "neutral" as const, stroke: "neutral" as const };
    const line = { kind: "connector", parent: base.parent, from: { shape: "a:2", side: "top" }, to: { shape: "a:3", side: "bottom" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" } as const;
    const doc = new Map<ShapeId, Shape>([
      ["a:1", { kind: "frame", ...base, text: "How src works", code: { as: "map", of: { kind: "folder", path: "clients/secret" } } }],
      ["a:2", { kind: "rect", ...base, text: "a.ts\nhands on load", code: { as: "file", main: true } }],
      ["a:3", { kind: "rect", ...base, text: "b.ts", code: { as: "file", now: "gone", path: "/Users/ann/secret.ts" } }],
      ["a:4", { ...line, via: [[4, 5], [6, 7]] }],
      ["a:5", { ...line, via: [[4, 1e300]] }],
    ]);
    const text = writeBoard(doc, "x"), back = readBoardFile(JSON.parse(text)).doc;
    expect(text).not.toContain("secret");
    expect(back.get("a:1")).toEqual({ kind: "frame", ...base, text: "How src works" });
    expect(back.get("a:2")).toEqual(doc.get("a:2"));
    expect(back.get("a:3")).toEqual({ kind: "rect", ...base, text: "b.ts", code: { as: "file", now: "gone" } });
    expect(back.get("a:4")).toEqual(doc.get("a:4"));
    expect(back.get("a:5")).toEqual(line);
  });

  it("checks every shape of a file nobody checked", () => {
    const ok = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 9, h: 9, rot: 0, fill: "ok", stroke: "ok", text: "fine" };
    const file = (shapes: unknown[]): unknown => JSON.parse(JSON.stringify({ format: "mini.canvas.board", v: 1, title: "  a\n b ", shapes }));
    const back = readBoardFile(file([
      ["a:1", { ...ok, source: { kind: "page", url: "javascript:alert(1)" }, picture: { src: "https://x.example/a.png", w: 1, h: 1 }, onclick: "x", card: { as: "nonsense" } }],
      ["a:1", ok], ["__proto__", ok], ["a:2", { ...ok, x: 1e300 }], ["a:3", { ...ok, w: -4 }], ["a:4", { ...ok, text: "x".repeat(5000) }], ["a:5", null], "nope",
      ["a:6", { ...ok, parent: { id: "a:99", pos: "V" } }],
      ["a:7", { kind: "connector", parent: { id: "root", pos: "V" }, from: { shape: "a:1", side: "auto" }, to: { shape: "a:2", side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "ok" }],
      ["a:8", { ...ok, fill: "url(https://x.example)" }],
    ]));
    expect([...back.doc]).toEqual([["a:1", ok], ["a:6", ok]]);
    expect(back.title).toBe("a b");
    expect(back.left).toHaveLength(9);
    expect(() => readBoardFile(file([]) && { format: "mini.canvas.board", v: 2, shapes: [] })).toThrow("A newer Canvas saved this board.");
    expect(() => readBoardFile({ format: "mini.canvas.board", v: 1 })).toThrow("damaged");
    const sly = JSON.parse(`{"format":"mini.canvas.board","v":1,"shapes":[["a:1",{"__proto__":{"kind":"rect"},"kind":"rect","parent":{"id":"root","pos":"V"},"x":0,"y":0,"w":1,"h":1,"rot":0,"fill":"ok","stroke":"ok"}]]}`);
    expect(readBoardFile(sly).doc.size).toBe(0);
  });

  it("takes no more than one board holds", () => {
    const ok = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 9, h: 9, rot: 0, fill: "ok", stroke: "ok" };
    const back = readBoardFile({ format: "mini.canvas.board", v: 1, shapes: Array.from({ length: 2500 }, (_, i) => [`a:${i}`, ok]) });
    expect(back.doc.size).toBe(1999);
    expect(back.notes.at(-1)).toBe("A board holds 1,999 shapes. 501 more are left out.");
  });
});
