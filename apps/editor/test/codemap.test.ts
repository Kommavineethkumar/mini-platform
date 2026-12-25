// A map of your code (Labs, `labsCodeMap`): what is read of each language, which file it means, and the drawing made of it.
import { describe, expect, it } from "vitest";
import { circles, drawMap, said, saidOutside, thinned } from "../src/codemap/draw";
import { gather } from "../src/codemap/gather";
import { layers, reading } from "../src/codemap/layers";
import type { Ask, CodeFile } from "../src/codemap/model";
import { cssSpecs, jsSpecs, namesOf, pageSpecs } from "../src/codemap/reads";
import { linesToCanvas, mapToCanvas, tooMuch } from "../src/codemap/send";
import { endsOf } from "../src/codemap/way";

const read = (files: Record<string, string>, ask: Ask, now = () => 0) => gather(ask, { files: Object.keys(files).sort(), read: async (p) => files[p] ?? null, now, wanted: () => true });
const usesOf = async (files: Record<string, string>, path: string) => { const f = (await read(files, { kind: "folder", path: "" }))?.files.find((x) => x.path === path); return f && { uses: [...f.uses].sort(), outside: f.outside }; };
const file = (path: string, uses: string[] = [], more: Partial<CodeFile> = {}): CodeFile => ({ path, uses, names: [], outside: [], ...more });
const map = (files: CodeFile[], ask: Ask = { kind: "folder", path: "src" }) => drawMap({ ask, files, note: null });

describe("what a file says it uses", () => {
  it("reads every way JavaScript has of saying it, and nothing that only looks like it", () => {
    expect(jsSpecs(`import a, { b } from "./a";\nimport "./side";\nexport * from './all';\nexport { x } from "./x";\nconst r = require("./r");\nconst l = () => import("./late");\nimport type { T } from "./t";`)).toEqual(["./a", "./side", "./all", "./x", "./r", "./late", "./t"]);
    expect(jsSpecs(`// import "./no"\nconst s = 'import "./no"';\nconst p = import(\`./\${x}\`);\nrequire("./a" + b);\nfoo.require("./no");\nfrom("./no");`)).toEqual([]);
  });
  it("reads styles and pages", () => {
    expect(cssSpecs(`@import "a.css";\n@import url(b.css);\n@use "c";\n/* @import "no.css"; */`)).toEqual(["a.css", "b.css", "c"]);
    expect(pageSpecs(`<link rel="stylesheet" href="a.css"><link rel="icon" href="no.png"><!-- <script src="no.js"></script> --><script type="module" src=/main.ts></script><script>import "./in.js"</script>`)).toEqual(["a.css", "/main.ts", "./in.js"]);
  });
  it("finds the file: the ending left out, `./x.js` for x.ts, a folder's index, and tsconfig paths", async () => {
    const files = { "tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }`, "src/a.ts": `import "./b"; import "./c.js"; import "./d"; import "@/e"; import "express"; import "@scope/kit/part"; import "node:fs"; import "path"; import "./gone";`, "src/b.tsx": "", "src/c.ts": "", "src/d/index.ts": "", "src/e.ts": "" };
    expect(await usesOf(files, "src/a.ts")).toEqual({ uses: ["src/b.tsx", "src/c.ts", "src/d/index.ts", "src/e.ts"], outside: ["@scope/kit", "express"] });
  });
  it("Python", async () => {
    expect(await usesOf({ "app/main.py": "import os, requests\nfrom . import views\nfrom .models import User\nfrom app.core.db import connect as c\n", "app/__init__.py": "", "app/views.py": "", "app/models.py": "", "app/core/db.py": "" }, "app/main.py"))
      .toEqual({ uses: ["app/core/db.py", "app/models.py", "app/views.py"], outside: ["requests"] });
  });
  it("Rust", async () => {
    expect(await usesOf({ "Cargo.toml": "[package]\nname = \"x\"\n", "src/main.rs": "mod shop;\nuse crate::shop::price::total;\nuse std::fs;\nuse serde::Serialize;\n", "src/shop/mod.rs": "pub mod price;\n", "src/shop/price.rs": "pub fn total() {}\n" }, "src/main.rs"))
      .toEqual({ uses: ["src/shop/mod.rs", "src/shop/price.rs"], outside: ["serde"] });
  });
  it("Go: the files of the package that hold the names it uses", async () => {
    expect(await usesOf({ "go.mod": "module example.com/x\n", "main.go": `package main\nimport (\n  "fmt"\n  "example.com/x/shop"\n  "github.com/gin-gonic/gin"\n)\nfunc main() { fmt.Println(shop.Price()) }\n`, "shop/price.go": "package shop\nfunc Price() int { return 1 }\n", "shop/stall.go": "package shop\nfunc Stall() {}\n" }, "main.go"))
      .toEqual({ uses: ["shop/price.go"], outside: ["gin"] });
  });
  it("CSS and HTML", async () => {
    const files = { "web/index.html": `<link rel=stylesheet href="main.css"><script src="./app.js"></script><script src="https://cdn.example/x.js"></script>`, "web/main.css": `@import "parts/a.css";`, "web/parts/a.css": "", "web/app.js": "" };
    expect(await usesOf(files, "web/index.html")).toEqual({ uses: ["web/app.js", "web/main.css"], outside: [] });
    expect(await usesOf(files, "web/main.css")).toEqual({ uses: ["web/parts/a.css"], outside: [] });
  });
  it("names what a file hands on, in its own order", () => {
    expect(namesOf("a.ts", "const inner = 1;\nexport function b() {}\nexport const A = 1;\nexport interface C {}\n")).toEqual(["b", "A", "C"]);
    expect(namesOf("a.py", "def run():\n  pass\ndef _own():\n  pass\n")).toEqual(["run"]);
  });
});

describe("which files are on it", () => {
  const files = { "a.ts": `import "./b";`, "b.ts": `import "./c";`, "c.ts": `import "./d";`, "d.ts": "", "z.ts": "", ".env.ts": "" };
  it("a file, what it uses and what uses it", async () => { expect((await read(files, { kind: "file", path: "b.ts" }))?.files.map((f) => f.path)).toEqual(["a.ts", "b.ts", "c.ts"]); });
  it("a folder, with what is in the folders under it and nothing else", async () => {
    expect((await read({ "src/a.ts": "", "src/x/b.ts": "", "srcs/c.ts": "", "src/r.md": "", "src/p.png": "" }, { kind: "folder", path: "src" }))?.files.map((f) => f.path)).toEqual(["src/a.ts", "src/x/b.ts"]);
  });
  it("says when not everything was read", async () => {
    let t = 0;
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}.ts`, ""]));
    expect((await read(many, { kind: "folder", path: "" }, () => (t += 1_500)))?.note).toMatch(/^Only the first \d+ files of 40 were read\.$/);
  });
  it("gives nothing when it is no longer wanted", async () => { expect(await gather({ kind: "folder", path: "" }, { files: ["a.ts"], read: async () => "", now: () => 0, wanted: () => false })).toBeNull(); });
});

describe("rows", () => {
  const box = { w: 100, h: 50 }, room = { gapX: 20, gapY: 40, maxW: 480 };
  it("puts what is used under what uses it", () => {
    const { at } = layers([box, box, box], [[0, 1], [1, 2], [0, 2]], room);
    expect(at.map((p) => p.y)).toEqual([0, 90, 180]);
  });
  it("keeps a lane beside a box for a line that passes its row", () => {
    const { at, via } = layers([box, box, box], [[0, 1], [1, 2], [0, 2]], room), x = via[2]?.[0]?.[0] ?? 0, b = at[1] ?? { x: 0, y: 0 };
    expect(via[0]).toEqual([]);
    expect(x < b.x || x > b.x + 100).toBe(true);
  });
  it("orders a row so that lines don't cross", () => {
    const { at } = layers([box, box, box, box], [[0, 3], [1, 2]], room);
    expect(Math.sign((at[0]?.x ?? 0) - (at[1]?.x ?? 0))).toBe(Math.sign((at[3]?.x ?? 0) - (at[2]?.x ?? 0)));
  });
  it("never lays one box over another, and holds a row to its width", () => {
    const n = 26, edges = Array.from({ length: 40 }, (_, i): [number, number] => [(i * 7) % n, (i * 11 + 3) % n]).filter(([a, b]) => a !== b), { at, w } = layers(Array.from({ length: n }, () => box), edges, room);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const a = at[i], b = at[j]; if (a && b) expect(Math.abs(a.x - b.x) >= 100 || Math.abs(a.y - b.y) >= 50, `${i} and ${j}`).toBe(true); }
    expect(w).toBeLessThan(1400);
  });
  it("reads a circle from where most leaves", () => { expect(reading(3, [[0, 1], [1, 2], [2, 0], [0, 2]])[0]).toBe(0); });
});

describe("the drawing", () => {
  it("finds the circles", () => {
    expect(circles(6, [[0, 1], [1, 0], [2, 3], [3, 4], [4, 2], [4, 5]]).map((g) => g.join())).toEqual(["0,1", "2,3,4"]);
    expect(circles(2, [[0, 0], [0, 1]])).toEqual([]);
  });
  it("draws two that use each other as one line with two heads, in the colour of circles", () => {
    const d = map([file("src/a.ts", ["src/b.ts"]), file("src/b.ts", ["src/a.ts", "src/c.ts"]), file("src/c.ts")]);
    expect(d.circles).toBe(1);
    expect(d.arrows.map(({ from, to, both, circle }) => ({ from, to, both, circle }))).toEqual([{ from: 0, to: 1, both: true, circle: true }, { from: 1, to: 2, both: undefined, circle: undefined }]);
  });
  it("holds every card inside the frame of its folder, frames apart, and arrows that run down within one", () => {
    const d = map([file("src/a.ts", ["src/x/b.ts", "src/y/c.ts"], { outside: ["express", "zod", "pino"] }), file("src/x/b.ts", ["src/x/d.ts", "src/y/c.ts"]), file("src/x/d.ts"), file("src/y/c.ts")]);
    expect(d.frames.map((f) => f.title)).toEqual(["src", "src/x", "src/y"]);
    for (const c of d.cards) { const f = d.frames[c.frame]; expect(f && c.x >= f.x && c.y >= f.y && c.x + c.w <= f.x + f.w && c.y + c.h <= f.y + f.h, c.title).toBe(true); }
    for (const [i, a] of d.frames.entries()) for (const b of d.frames.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    for (const a of d.arrows) expect(endsOf(a, d.cards).down).toBe(true);
    expect(new Set(d.cards.filter((c) => c.as === "file").map((c) => `${c.frame} ${c.tint}`)).size).toBe(3);
    expect(d.cards.find((c) => c.as === "outside")?.title).toBe("express, 2 more");
  });
  it("runs no arrow through a card", () => {
    const n = 14, files = Array.from({ length: n }, (_, i) => file(`src/${["", "x/", "y/"][i % 3]}f${i}.ts`, [3, 5, 8].map((k) => (i + k < n ? `src/${["", "x/", "y/"][(i + k) % 3]}f${i + k}.ts` : "")).filter(Boolean)));
    const d = map(files);
    for (const a of d.arrows) for (const [x, y] of a.via) for (const [i, c] of d.cards.entries()) if (i !== a.from && i !== a.to) expect(x > c.x && x < c.x + c.w && y > c.y && y < c.y + c.h, `${c.title}`).toBe(false);
  });
  it("draws folders when the files are too many, and says so", () => {
    const d = map(Array.from({ length: 90 }, (_, i) => file(`src/p${i % 9}/f${i}.ts`, [`src/p${(i + 1) % 9}/f${(i + 1) % 90}.ts`])));
    expect(d.byFolder).toBe(true);
    expect(d.cards).toHaveLength(9);
    expect(d.cards[0]).toMatchObject({ as: "folder", title: "src/p0", sub: "10 files" });
    expect(d.note).toBe("90 files are too many for one drawing, so each card is a folder.");
    expect(d.circles).toBe(0);
  });
  it("says names as far as there is room", () => {
    expect(said(["a", "b", "c"])).toBe("a, b, c");
    expect(said(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
    expect(said(["aaaa", "bbbb", "cccc"], (w) => w.length < 16)).toBe("aaaa and 2 more");
    expect([saidOutside(["express"]), saidOutside(["express", "zod"])]).toEqual(["express", "express, 1 more"]);
    expect(thinned([[0, 0], [0, 5], [0, 9], [4, 9]])).toEqual([[0, 0], [0, 9], [4, 9]]);
  });
});

describe("what Canvas is handed", () => {
  it("names a board of one's own, and keeps each file's way back", () => {
    const d = map([file("src/a.ts", ["src/b.ts"], { outside: ["zod"] }), file("src/b.ts")]), v = mapToCanvas({ kind: "folder", path: "src" }, d, { board: "canvas.copy.1", title: "Map of src" });
    const sent = v.params.fromEditor as unknown as { title: string; own: unknown; map: { cards: { name: string; source?: unknown }[]; arrows: unknown[] } };
    expect([v.app, v.view, v.slot]).toEqual(["dev.mini.canvas", "main", "pane"]);
    expect(sent.title).toBe("src, 2 files");
    expect(sent.own).toEqual({ board: "canvas.copy.1", title: "Map of src" });
    expect(sent.map.cards.map((c) => c.source)).toEqual([{ kind: "file", path: "src/a.ts", line: 1 }, { kind: "file", path: "src/b.ts", line: 1 }, undefined]);
    expect(JSON.stringify(v)).not.toContain("workspace");
  });
  it("lines go with their place, and too many stay", () => {
    const v = linesToCanvas("src/slots.ts", { line: 3, to: 5, text: "a\nb\nc" }, "isFree", null).params.fromEditor as unknown as { title: string; own?: unknown; lines: unknown };
    expect(v.title).toBe("isFree");
    expect("own" in v).toBe(false);
    expect(v.lines).toEqual({ place: "src/slots.ts, lines 3–5", short: "slots.ts, lines 3–5", text: "a\nb\nc", source: { kind: "file", path: "src/slots.ts", line: 3, to: 5, title: "isFree" } });
    expect(tooMuch({ line: 1, to: 2, text: "x".repeat(3_201) })).toMatch(/fewer lines/);
  });
});
