// `notes.about.v1` asked with `code: true` (about/codeLines.ts): which lines of a file each note names, for the Editor's story of a line.
import { describe, expect, it } from "vitest";
import { codeMarkdown } from "../src/code/block";
import { codeLines, MAX_CODE, MAX_PIECES } from "../src/about/codeLines";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PATH = "src/prices.ts", CODE = "const gap = 20;\n\n  return gap;";
const kept = (line = 12, to = 14, code = CODE) => codeMarkdown({ code, lang: "ts", source: { kind: "file", path: PATH, line, to, title: "priceOf" }, via: "Editor" });

describe("the lines a note names", () => {
  it("are those of the code it keeps, with the code, as the Editor's sheet writes it", () => {
    expect(codeLines(`Prices\n\n${kept()}\n\nand more`, PATH)).toEqual([{ line: 12, to: 14, text: CODE }]);
    expect(codeLines(kept(3, 3, "a ``` b").replace(/\n/g, "\r\n"), PATH)).toEqual([{ line: 3, to: 3, text: "a ``` b" }]);
  });
  it("and those written in the text, without code", () => {
    expect(codeLines(`See ${PATH}:12, (${PATH}:20-24) and ${PATH}, line 7. Or \`${PATH}:9:3\`\n${PATH}, lines 30–31`, PATH)).toEqual([{ line: 12, to: 12 }, { line: 20, to: 24 }, { line: 7, to: 7 }, { line: 9, to: 9 }, { line: 30, to: 31 }]);
  });
  it("not of another file, a path alone, or lines that are none", () => {
    for (const t of [`lib/${PATH}:12`, `${PATH}x:12`, PATH, `${PATH}:0`, `${PATH}:9-3`, `${PATH}, page 3`, `${PATH}:12abc`, `${PATH}, lines 1–9000`]) expect(codeLines(t, PATH), t).toEqual([]);
  });
  it("once each, and a few at most", () => {
    expect(codeLines(`${PATH}:4 ${PATH}:4\n${Array.from({ length: 20 }, (_, i) => `${PATH}:${i + 10}`).join("\n")}`, PATH)).toHaveLength(MAX_PIECES);
  });
});

describe("the action", () => {
  const about = (ctx: never, input: unknown) => worker["notes.about.v1"](input as never, ctx);
  it("says them only when asked to, on the notes that have some", async () => {
    const { ctx } = fakeCtx(), create = (text: string) => worker["notes.create.v1"]({ text } as never, ctx);
    const a = await create(`Gaps\n\n${kept()}`), b = await create(`Only the file\n${PATH}`);
    const rows = (await about(ctx as never, { path: PATH, code: true })).sections.flatMap((s) => s.notes), of = (n: { id: string }) => rows.find((r) => r.id === n.id);
    expect(of(a)?.code).toEqual([{ line: 12, to: 14, text: CODE }]);
    expect(of(b)).not.toHaveProperty("code");
    expect((await about(ctx as never, { path: PATH })).sections.flatMap((s) => s.notes).some((n) => "code" in n)).toBe(false);
    expect((await about(ctx as never, { url: "https://a.example/x", code: true })).sections).toEqual([]);
  });
  it("holds no more code than one answer may; the lines are named all the same", async () => {
    const { ctx } = fakeCtx(), big = "x".repeat(19_000);
    for (let i = 0; i < 12; i++) await worker["notes.create.v1"]({ text: `Big ${i}\n\n${kept(1, 1, big)}` } as never, ctx);
    const code = (await about(ctx as never, { path: PATH, code: true })).sections.flatMap((s) => s.notes).flatMap((n) => n.code ?? []);
    expect(code).toHaveLength(12);
    expect(code.reduce((n, c) => n + (c.text?.length ?? 0), 0)).toBeLessThanOrEqual(MAX_CODE);
    expect(code.some((c) => c.text === undefined)).toBe(true);
  });
});
