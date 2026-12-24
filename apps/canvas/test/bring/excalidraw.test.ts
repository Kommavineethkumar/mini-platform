// Made-up drawings in the shape Excalidraw writes them, from memory of its element types.
import { describe, expect, it } from "vitest";
import { readBoardText } from "../../src/bring/read";
import { type BoxShape, type Connector, type Shape, validShape } from "../../src/model";

const el = (o: Record<string, unknown>) => ({ angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 3, versionNonce: 9, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, ...o });
const file = (elements: unknown[], more: object = {}) => JSON.stringify({ type: "excalidraw", version: 2, source: "https://excalidraw.com", elements, appState: { gridSize: 20, viewBackgroundColor: "#ffffff" }, files: {}, ...more });
const read = (elements: unknown[], more?: object) => readBoardText("Flow.excalidraw", file(elements, more));
const shapes = (doc: ReadonlyMap<string, Shape>) => [...doc.values()];
const texted = (doc: ReadonlyMap<string, Shape>, text: string) => shapes(doc).find((s) => "text" in s && s.text === text) as Omit<BoxShape, "kind"> & Omit<Connector, "kind"> & { kind: string };

describe("an Excalidraw drawing", () => {
  it("becomes shapes, frames and lines that stay tied to them", async () => {
    const b = await read([
      el({ id: "f", type: "frame", x: 100, y: 100, width: 600, height: 400, name: "Sign up" }),
      el({ id: "a", type: "rectangle", x: 120, y: 140, width: 160, height: 80, backgroundColor: "#a5d8ff", strokeColor: "#1971c2", frameId: "f", boundElements: [{ type: "text", id: "at" }, { type: "arrow", id: "ar" }] }),
      el({ id: "at", type: "text", x: 150, y: 160, width: 90, height: 25, fontSize: 20, fontFamily: 5, text: "Open the\npage", originalText: "Open the page", containerId: "a", textAlign: "center" }),
      el({ id: "b", type: "diamond", x: 400, y: 140, width: 120, height: 90, backgroundColor: "#ffec99", frameId: "f" }),
      el({ id: "c", type: "ellipse", x: 0, y: 700, width: 90, height: 90, angle: 1, backgroundColor: "#ffc9c9" }),
      el({ id: "ar", type: "arrow", x: 280, y: 180, width: 120, height: 0, points: [[0, 0], [120, 0]], startBinding: { elementId: "a", focus: 0, gap: 1 }, endBinding: { elementId: "b", focus: 0, gap: 1 }, startArrowhead: null, endArrowhead: "arrow", frameId: "f", strokeStyle: "dashed", boundElements: [{ type: "text", id: "lt" }] }),
      el({ id: "lt", type: "text", x: 320, y: 170, width: 30, height: 20, fontSize: 16, text: "next", originalText: "next", containerId: "ar" }),
      el({ id: "t", type: "text", x: 0, y: 0, width: 300, height: 45, fontSize: 36, text: "Title", originalText: "Title" }),
      el({ id: "x", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: true }),
    ]);
    for (const [id, s] of b.doc) expect(validShape(id, s)).toBeNull();
    expect(b.doc.size).toBe(6);
    const [frame] = shapes(b.doc) as BoxShape[], page = texted(b.doc, "Open the page"), line = texted(b.doc, "next");
    expect(frame).toMatchObject({ kind: "frame", text: "Sign up", x: 100, y: 100, w: 600, h: 400 });
    expect(page).toMatchObject({ kind: "rect", x: 20, y: 40, w: 160, h: 80, fill: "progress", stroke: "progress", parent: { id: "c:1" } });
    expect(line).toMatchObject({ kind: "connector", from: { shape: "c:2" }, to: { shape: "c:3" }, line: "dashed", fromHead: "none", toHead: "arrow", route: "straight", stroke: "accent" });
    expect(shapes(b.doc).find((s) => s.kind === "ellipse")).toMatchObject({ rot: 1, fill: "danger" });
    expect(texted(b.doc, "Title")).toMatchObject({ kind: "text", textSize: "large", fill: "none" });
  });

  it("makes pictures of what was drawn by hand, and of the pictures inside the file", async () => {
    const b = await read([
      el({ id: "s1", type: "freedraw", x: 0, y: 0, width: 50, height: 20, points: [[0, 0], [20, 10], [50, 20]], pressures: [], strokeColor: "#e03131" }),
      el({ id: "s2", type: "freedraw", x: 60, y: 0, width: 10, height: 10, points: [[0, 0], [10, 10]] }),
      el({ id: "s3", type: "line", x: 900, y: 0, width: 50, height: 50, points: [[0, 0], [50, 0], [50, 50], [0, 0]], backgroundColor: "#b2f2bb" }),
      el({ id: "i", type: "image", x: 0, y: 300, width: 200, height: 100, fileId: "p1", status: "saved" }),
      el({ id: "j", type: "image", x: 300, y: 300, width: 200, height: 100, fileId: "p2", status: "saved" }),
    ], { files: { p1: { mimeType: "image/png", id: "p1", dataURL: "data:image/png;base64,iVBORw0KGgo=" }, p2: { mimeType: "image/png", id: "p2", dataURL: "https://tracker.example/a.png" } } });
    expect(b.pictures).toHaveLength(3);
    const drawn = b.pictures.filter((p) => p.drawn), [first] = drawn;
    expect(drawn).toHaveLength(2);
    const svg = await first?.blob.text();
    expect(svg).toContain('stroke="#e03131"');
    expect(svg?.match(/<path/g)).toHaveLength(2);
    expect(b.notes.join(" ")).toContain("1 picture is not in the file.");
    expect(b.notes.join(" ")).toContain("comes along as 2 pictures");
  });

  it("reads anything at all without breaking, and keeps nothing that runs", async () => {
    const b = await read([
      null, 7, "x", { type: "rectangle" },
      el({ id: "__proto__", type: "rectangle", x: "1e999", y: null, width: 1e12, height: -5, link: "javascript:alert(1)", strokeColor: "url(#x)", backgroundColor: "expression(alert(1))", angle: "NaN" }),
      el({ id: "d", type: "rectangle", x: 0, y: 0, width: 10, height: 10, link: "https://example.org/x" }), el({ id: "d", type: "rectangle", x: 0, y: 0, width: 10, height: 10 }),
      el({ id: "t", type: "text", x: 0, y: 0, width: 10, height: 10, text: "<img src=x onerror=alert(1)>\u202e\u0000", containerId: "t" }),
      el({ id: "a", type: "arrow", x: 0, y: 0, points: [[0, 0], [5, 5]], startBinding: { elementId: "d" }, endBinding: { elementId: "d" } }),
      el({ id: "b", type: "arrow", x: 0, y: 0, points: "no" }),
      el({ id: "w", type: "freedraw", points: [["a", {}], [Number.POSITIVE_INFINITY, 2]], strokeColor: '"/><script>' }),
      el({ id: "f", type: "frame", x: 0, y: 0, width: 5, height: 5, frameId: "f" }),
    ]);
    for (const [id, s] of b.doc) expect([id, validShape(id, s)]).toEqual([id, null]);
    const text = JSON.stringify([...b.doc]);
    expect(text).not.toContain("javascript:");
    expect(text).toContain("https://example.org/x");
    expect(texted(b.doc, "<img src=x onerror=alert(1)>").kind).toBe("text");
    expect(await b.pictures[0]?.blob.text()).not.toContain("script");
    for (const s of shapes(b.doc)) if (s.kind !== "connector") expect(Math.abs((s as BoxShape).x)).toBeLessThanOrEqual(1e6);
  });

  it("stops at what a board holds, and refuses what is not a drawing", async () => {
    const many = await read(Array.from({ length: 2300 }, (_, i) => el({ id: `r${i}`, type: "rectangle", x: i * 20, y: 0, width: 10, height: 10 })));
    expect(many.doc.size).toBe(1999);
    expect(many.notes.at(-1)).toContain("301 more are left out");
    await expect(readBoardText("a.excalidraw", "{ nope")).rejects.toThrow("damaged");
    await expect(readBoardText("a.json", '{"a":1}')).rejects.toThrow("doesn’t know this kind of file");
    await expect(readBoardText("a.excalidraw", "")).rejects.toThrow("empty");
  });

  it("is not slow for a file made to be", async () => {
    const start = Date.now();
    await read(Array.from({ length: 50_000 }, (_, i) => el({ id: `r${i}`, type: "freedraw", x: (i % 7) * 1000 * i, y: i * 500, points: [[0, 0], [1, 1]] })));
    expect(Date.now() - start).toBeLessThan(8000);
  });
});
