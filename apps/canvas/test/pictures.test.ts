// Pictures on the board (pictures.ts): one that was sent, pasted or dropped, how it is read back, drawn and exported.
import { describe, expect, it, vi } from "vitest";
import { pictureSource, readSentPicture, type SentPicture, type SmallPicture } from "@mini/sdk/picture";
import { exportSvg, type SvgOptions } from "../src/exportSvg";
import { validShape, type BoxShape, type Doc, type DocOp, type ShapeId } from "../src/model";
import { CAPTION_H, captionOf, drawPicture, mayHoldPictures, onPicture, pastedCaption, pictureCards, pictureFiles, pictureOf, pictureRect, pictureSize } from "../src/pictures";
import { reshapable } from "../src/reshape";
import { readSentPictureBoard, sentBoardOps, sentSentence, sentSize } from "../src/sentBoard";
import { sourceOf, splitSources } from "../src/shapeSource";
import { Layout } from "../src/spatial";

const small: SmallPicture = { src: "data:image/jpeg;base64,/9j/AAAA", w: 640, h: 480, tone: "#336699" };
const sent = (over: Record<string, unknown> = {}, from = "dev.mini.files") =>
  readSentPicture({ intent: "share.file", from, data: { name: "harbour.jpg", mime: "image/jpeg", base64: "/9j/AAAA", title: "Harbour at dawn.png", back: { view: "main", params: { path: "photos/harbour.png" } }, ...over } }) as SentPicture;
const put = (p: SentPicture) => {
  const b = readSentPictureBoard(p, small, pictureSource(p)), layout = new Layout(new Map() as Doc);
  let n = 0;
  const r = sentBoardOps(b, { doc: layout.doc, tree: layout.tree, beside: null, anchor: { x: 0, y: 0 }, nextId: () => `t:${++n}` as ShapeId }, "Files", 0);
  const [op] = r.ops as Extract<DocOp, { op: "create" }>[];
  return { b, r, ops: r.ops, id: op?.id as ShapeId, shape: op?.shape as BoxShape };
};

describe("a picture sent to a board", () => {
  it("is one shape with its caption, at its own proportions, that an older Canvas draws as a box with the caption", () => {
    const { b, r, id, shape } = put(sent());
    expect(r.ops).toHaveLength(1);
    expect(sentSize(b)).toBe(1);
    expect(shape).toMatchObject({ kind: "rect", text: "Harbour at dawn", w: 360, h: 270 + CAPTION_H, picture: small });
    expect(validShape(id, shape)).toBeNull();
    expect(pictureOf(shape)).toBe(small);
    expect(reshapable(shape)).toBe(false);
    expect(sentSentence(b, r)).toBe("The picture is on the board.");
  });
  it("opens the file again on this device, and a team's board never gets the file's place", () => {
    const { ops, id, shape } = put(sent());
    expect(sourceOf(shape, false)).toEqual({ kind: "file", path: "photos/harbour.png", title: "Harbour at dawn.png" });
    const team = splitSources(ops, true);
    expect(JSON.stringify(team.ops)).not.toContain("photos/");
    expect(team.held).toEqual([{ shape: id, source: { kind: "file", path: "photos/harbour.png", title: "Harbour at dawn.png" } }]);
    expect(sourceOf(put(sent({ url: "https://port.example/guide" }, "dev.mini.browser")).shape, true)).toMatchObject({ kind: "page", url: "https://port.example/guide" });
  });
  it("is no picture when the copy does not read, and the box stands", () => {
    const { shape } = put(sent());
    for (const picture of [{ ...small, src: "https://a.example/x.png" }, { ...small, w: 5000 }, "x", [small], { ...small, onload: "x" }])
      expect(pictureOf({ ...shape, picture })).toBeNull();
    for (const kind of ["frame", "text"] as const) expect(pictureOf({ ...shape, kind })).toBeNull();
  });
});

describe("pasted and dropped pictures", () => {
  it("stand side by side, and a name the system gave is no caption", () => {
    const { doc, top } = pictureCards([{ picture: small, caption: "" }, { picture: small, caption: "Map" }]);
    const [a, b] = top.map((id) => doc.get(id) as BoxShape);
    expect(a).toMatchObject({ x: 0, h: 270 });
    expect(b).toMatchObject({ x: 384, h: 270 + CAPTION_H, text: "Map" });
    expect([...doc].every(([id, s]) => validShape(id, s) === null)).toBe(true);
    expect(["image.png", "Screenshot 2026-12-24 at 10.30.12.png", "IMG_2041.jpg", "Floor plan.png"].map(pastedCaption)).toEqual(["", "", "", "Floor plan"]);
    expect(captionOf(`${"a ".repeat(100)}.png`).length).toBeLessThanOrEqual(120);
  });
  it("takes only pictures from what was dropped", () => {
    const files = [new File(["x"], "a.png", { type: "image/png" }), new File(["x"], "b.pdf", { type: "application/pdf" }), new File(["x"], "c.svg", { type: "image/svg+xml" })];
    expect(pictureFiles({ files }).map((f) => f.name)).toEqual(["a.png"]);
    expect(pictureFiles(null)).toEqual([]);
  });
  it("lights up for a drag that can hold a picture, and leaves any other file alone", () => {
    const item = (type: string) => ({ kind: "file", type });
    expect(mayHoldPictures({ types: ["Files"], items: [item("image/png")] })).toBe(true);
    expect(mayHoldPictures({ types: ["Files"], items: [item("application/pdf")] })).toBe(false);
    expect(mayHoldPictures({ types: ["Files"], items: [] })).toBe(true); // WebKit, which names no type until the drop
    expect(mayHoldPictures({ types: ["Files", "text/uri-list"] })).toBe(false);
    expect(mayHoldPictures({ types: ["text/plain"], items: [] })).toBe(false);
  });
});

describe("drawing one", () => {
  it("is never stretched, and leaves room for its caption", () => {
    expect(pictureRect(small, { w: 640, h: 480 }, false)).toEqual({ x: 0, y: 0, w: 640, h: 480 });
    const wide = pictureRect(small, { w: 1000, h: 480 + CAPTION_H }, true);
    expect(wide).toEqual({ x: 180, y: 0, w: 640, h: 480 });
    expect(pictureSize({ w: 100, h: 3000 }, false)).toEqual({ w: 96, h: 360 });
  });
  it("shows its own colour until it is open, then itself, and asks for a frame", async () => {
    class FakeImage { naturalWidth = 640; onload = () => {}; onerror = () => {}; set src(_: string) { queueMicrotask(() => this.onload()); } }
    vi.stubGlobal("Image", FakeImage);
    const frame = vi.fn(), off = onPicture(frame), g = { fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: "" } as unknown as CanvasRenderingContext2D;
    drawPicture(g, small, { w: 64, h: 48 }, false);
    expect(g.fillStyle).toBe("#336699");
    await vi.waitFor(() => expect(frame).toHaveBeenCalledOnce());
    drawPicture(g, small, { w: 64, h: 48 }, false);
    expect(g.drawImage).toHaveBeenCalledOnce();
    off();
    vi.unstubAllGlobals();
  });
  it("goes into an SVG as itself, with its caption as text", () => {
    const { id, shape } = put(sent({ title: "Tom & <b>Ann</b>" }));
    const fill = { fill: "#eee", stroke: "#ccc" };
    const opts = { pad: 0, text: { width: (t: string, px: number) => t.length * px * .5, ascent: .8, descent: .2 },
      palette: { ink: "#000", muted: "#666", ground: "#fff", font: "Inter", fills: Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((k) => [k, fill])) } } as unknown as SvgOptions;
    const svg = exportSvg(new Map([[id, shape]]), { kind: "board" }, opts) ?? "";
    expect(svg).toContain(`href="${small.src}"`);
    expect(svg).toContain("Tom &amp; &lt;b&gt;Ann&lt;/b&gt;");
  });
});
