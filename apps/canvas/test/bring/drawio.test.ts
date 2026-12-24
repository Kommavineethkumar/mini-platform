// Made-up diagrams in the shape draw.io writes them, from memory of its own files.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { fillFor } from "../../src/bring/colours";
import { readBoardText } from "../../src/bring/read";
import { type BoxShape, type Connector, type Shape, validShape } from "../../src/model";

const model = (cells: string) => `<mxGraphModel dx="1422" dy="794" grid="1" gridSize="10" page="1" pageWidth="827"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
const mxfile = (...pages: [string, string][]) => `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="app.diagrams.net" agent="Mozilla/5.0" version="24.7.5">${pages.map(([name, body], i) => `<diagram name="${name}" id="p${i}">${body}</diagram>`).join("")}</mxfile>`;
const box = (id: string, value: string, style: string, x: number, y: number, w: number, h: number, parent = "1") => `<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="${parent}"><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell>`;
const shapes = (doc: ReadonlyMap<string, Shape>) => [...doc.values()] as (Omit<BoxShape, "kind"> & Omit<Connector, "kind"> & { kind: string })[];
const texted = (doc: ReadonlyMap<string, Shape>, text: string) => { const s = shapes(doc).find((x) => x.text === text); if (!s) throw new Error(`no ${text} in ${shapes(doc).map((x) => x.text).join("|")}`); return s; };
const FLOW = model([
  box("a", "&lt;b&gt;Start&lt;/b&gt;&lt;br&gt;here &amp;amp; now", "rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;", 40, 40, 120, 60),
  box("b", "Ready?", "rhombus;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;", 240, 30, 80, 80),
  box("c", "Orders", "shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;", 400, 30, 60, 80),
  box("s", "Team", "swimlane;startSize=20;html=1;", 40, 200, 300, 200),
  box("s1", "Inside", "text;html=1;align=center;", 20, 50, 100, 30, "s"),
  box("g", "", "group", 500, 200, 100, 100), box("g1", "Grouped", "ellipse;html=1;fillColor=#f8cecc;", 10, 20, 50, 50, "g"),
  '<mxCell id="e1" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;dashed=1;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>',
  '<mxCell id="l1" value="go" style="edgeLabel;html=1;align=center;" vertex="1" connectable="0" parent="e1"><mxGeometry x="-0.1" relative="1" as="geometry"><mxPoint as="offset"/></mxGeometry></mxCell>',
  '<mxCell id="e2" value="yes" style="endArrow=none;html=1;strokeWidth=4;strokeColor=#b85450;" edge="1" parent="1" source="b"><mxGeometry width="50" height="50" relative="1" as="geometry"><mxPoint x="1" y="2" as="sourcePoint"/><mxPoint x="500" y="70" as="targetPoint"/><Array as="points"><mxPoint x="3" y="3"/></Array></mxGeometry></mxCell>',
  '<UserObject label="Docs" link="https://example.org/docs" id="u"><mxCell style="shape=mxgraph.aws4.lambda;html=1;" vertex="1" parent="1"><mxGeometry x="700" y="40" width="50" height="50" as="geometry"/></mxCell></UserObject>',
  '<mxCell id="lost" edge="1" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell>',
].join(""));

describe("a draw.io diagram", () => {
  it("becomes shapes with their words, frames and lines", async () => {
    const b = await readBoardText("Orders.drawio", mxfile(["Page-1", FLOW]));
    for (const [id, s] of b.doc) expect([id, validShape(id, s)]).toEqual([id, null]);
    expect(texted(b.doc, "Start\nhere & now")).toMatchObject({ kind: "rect", x: 40, y: 40, w: 120, h: 60, fill: "progress", stroke: "progress", textSize: "small" });
    expect(texted(b.doc, "Ready?")).toMatchObject({ kind: "diamond", fill: "accent" });
    expect(texted(b.doc, "Orders")).toMatchObject({ kind: "cylinder", fill: "neutral" });
    const team = texted(b.doc, "Team"), at = [...b.doc].find(([, s]) => s === team)?.[0];
    expect(team).toMatchObject({ kind: "frame", x: 40, y: 200, w: 300, h: 200 });
    expect(texted(b.doc, "Inside")).toMatchObject({ kind: "text", x: 20, y: 50, parent: { id: at } });
    expect(texted(b.doc, "Grouped")).toMatchObject({ kind: "ellipse", x: 510, y: 220, parent: { id: "root" }, fill: "danger" });
    expect(texted(b.doc, "go")).toMatchObject({ kind: "connector", route: "elbow", line: "dashed", toHead: "arrow", fromHead: "none" });
    expect(texted(b.doc, "yes")).toMatchObject({ kind: "connector", route: "straight", line: "thick", toHead: "none", to: { x: 500, y: 70 }, stroke: "danger" });
    expect(texted(b.doc, "Docs")).toMatchObject({ kind: "rect", source: { kind: "page", url: "https://example.org/docs" } });
    expect(b.notes.join(" ")).toContain("1 shape Canvas has nothing like becomes a rectangle. 1 line loses the bends it was given by hand. 1 line goes nowhere and is left out.");
    expect(b.title).toBeNull();
  });

  it("opens a packed page as it does a plain one", async () => {
    const packed = deflateRawSync(Buffer.from(encodeURIComponent(FLOW))).toString("base64");
    const [plain, small] = [await readBoardText("a.drawio", mxfile(["Orders", FLOW])), await readBoardText("a.drawio", mxfile(["Orders", packed]))];
    expect([...small.doc]).toEqual([...plain.doc]);
    expect(small.title).toBe("Orders");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" content="${mxfile(["Orders", FLOW]).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")}"><g/></svg>`;
    expect([...(await readBoardText("a.drawio.svg", svg)).doc]).toEqual([...plain.doc]);
  });

  it("puts several pages side by side, each in a frame of its name", async () => {
    const b = await readBoardText("a.drawio", mxfile(["First &amp; last", model(box("a", "One", "", 1000, 1000, 100, 50))], ["Second", model(box("a", "Two", "", 0, 0, 100, 50))], ["Empty", model("")]));
    expect(shapes(b.doc).filter((s) => s.kind === "frame").map((s) => [s.text, s.x, s.w])).toEqual([["First & last", 0, 180], ["Second", 300, 180]]);
    expect(texted(b.doc, "One")).toMatchObject({ x: 40, y: 40 });
  });

  it("keeps a picture that is in the file and fetches none", async () => {
    const b = await readBoardText("a.drawio", mxfile(["P", model([
      box("a", "", "shape=image;html=1;image=data:image/png,iVBORw0KGgo=;", 0, 0, 10, 10), box("b", "", "shape=image;image=https://tracker.example/x.png;", 20, 0, 10, 10),
    ].join(""))]));
    expect(b.pictures).toHaveLength(1);
    expect(JSON.stringify([...b.doc])).not.toContain("tracker");
    expect(b.notes.join(" ")).toContain("1 picture is not in the file.");
  });

  it("reads a hostile file without breaking", async () => {
    const b = await readBoardText("a.drawio", mxfile(["P", model([
      box("a", "&lt;script&gt;alert(1)&lt;/script&gt;&lt;a href=&quot;javascript:alert(1)&quot;&gt;Go&lt;/a&gt;", "html=1", Number.NaN, 1e300, -5, 1e300),
      box("b", "loop", "", 0, 0, 10, 10, "b"), box("p", "x", "", 0, 0, 10, 10, "q"), box("q", "y", "", 0, 0, 10, 10, "p"), box("a", "twin", "", 0, 0, 10, 10),
      box("__proto__", "proto", "__proto__=1;constructor=2", 0, 0, 10, 10),
      '<mxCell id="e" edge="1" parent="e" source="a" target="a"><mxGeometry as="geometry"/></mxCell>',
    ].join(""))]));
    for (const [id, s] of b.doc) expect([id, validShape(id, s)]).toEqual([id, null]);
    expect(JSON.stringify([...b.doc])).not.toMatch(/alert|javascript/);
    await expect(readBoardText("a.drawio", mxfile(["P", "not packed at all!"]))).rejects.toThrow("damaged");
    await expect(readBoardText("a.xml", "<note>hi</note>")).rejects.toThrow("no draw.io diagram");
    const bomb = deflateRawSync(Buffer.alloc(40 * 1024 * 1024, 97)).toString("base64");
    await expect(readBoardText("a.drawio", mxfile(["P", bomb]))).rejects.toThrow("larger than 30 MB");
    const start = Date.now(), deep = Array.from({ length: 5000 }, (_, i) => box(`d${i}`, "", "swimlane", 1, 1, 10, 10, i ? `d${i - 1}` : "1")).join("");
    expect((await readBoardText("a.drawio", mxfile(["P", model(deep)]))).doc.size).toBe(1999);
    await readBoardText("a.drawio", `<mxfile>${"<diagram>".repeat(400_000)}`);
    expect(Date.now() - start).toBeLessThan(8000);
  });
});

it("a colour becomes the nearest one Canvas has", () => {
  const names = (list: string[]) => list.map((c) => fillFor(c, "none"));
  expect(names(["#dae8fc", "#a5d8ff", "rgb(108, 142, 191)", "light-dark(#dae8fc, #1d293b)"])).toEqual(["progress", "progress", "progress", "progress"]);
  expect(names(["#d5e8d4", "#b2f2bb", "#ffe6cc", "#fff2cc", "#ffec99", "#f8cecc", "#ffc9c9", "#e1d5e7", "#eebefa"])).toEqual(["ok", "ok", "accent", "accent", "accent", "danger", "danger", "private", "private"]);
  expect(names(["#fff", "#1e1e1e", "#f5f5f5", "white", "none", "transparent", "#00000000", "default", "url(x)"])).toEqual(["neutral", "neutral", "neutral", "neutral", "none", "none", "none", "none", "none"]);
});
