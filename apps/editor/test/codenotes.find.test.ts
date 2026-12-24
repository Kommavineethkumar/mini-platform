// Finding the code kept in a note in the file as it reads now (src/codenotes/find.ts).
import { describe, expect, it } from "vitest";
import { MAX_TEXT_LINES, fileLines, findCode } from "../src/codenotes/find";

const PRICE = `export function priceOf(stall: Stall): number {
  const base = stall.metres * RATE;
  if (stall.corner) return base * 1.2;
  return base;
}`;
const HEAD = `import { RATE } from "./rates";

/** What a stall costs. */
`;
const TAIL = `

export function nameOf(stall: Stall): string {
  return stall.name.trim();
}
`;
const FILE = HEAD + PRICE + TAIL;
const look = (now: string, text = PRICE, line = 4, to = line + text.split("\n").length - 1, path = "src/prices.ts") => findCode(fileLines(path, now), { line, to, text });

describe("the very lines", () => {
  it("are the same where they were, whatever the line ends, the spaces at the end of a line and a byte order mark", () => {
    for (const now of [FILE, FILE.replace(/\n/g, "\r\n"), FILE.replace("RATE;", "RATE;  "), `\ufeff${FILE}`, FILE.replace("return base;", "return base;\f")]) expect(look(now)).toEqual({ state: "same" });
  });
  it("have moved when lines came or went above them, and when the note's line numbers do not fit them", () => {
    expect(look(`// one\n// two\n${FILE}`)).toEqual({ state: "moved", line: 6, to: 10 });
    expect(look(FILE, PRICE, 4, 30)).toEqual({ state: "moved", line: 4, to: 8 });
    expect(look(`${TAIL}\n${PRICE}`)).toMatchObject({ state: "moved" });
  });
  it("that stand more than once are the nearest of them", () => {
    const reset = "function reset() {\n  count = 0;\n}", far = "\n".repeat(30);
    expect(look(`${reset}\n${far}\n${reset}\n${far}`, reset, 28)).toEqual({ state: "moved", line: 35, to: 37 });
    expect(look(`${reset}\n${far}\n${reset}`, reset, 35)).toEqual({ state: "same" });
  });
  it("one of three copies changed where it stood is the changed one, not another copy", () => {
    const copy = "  on(key) {\n    this.count += 1;\n    this.last = key;\n    this.tell(key);\n  }", now = copy.replace("+= 1", "+= 2");
    expect(look(`${now}\n\n${copy}\n\n${copy}\n`, copy, 1)).toEqual({ state: "changed", line: 1, to: 5, text: now });
  });
  it("of a lone bracket or an empty piece say nothing wrong", () => {
    expect(look(FILE, "}", 8)).toEqual({ state: "same" });
    expect(look(FILE, "}", 9)).toEqual({ state: "moved", line: 8, to: 8 });
    expect(look(FILE, "\n  \n", 2)).toEqual({ state: "gone" });
  });
});

describe("lines that changed", () => {
  it("inside: the ends still stand", () => {
    const now = PRICE.replace("1.2", "1.25").replace("  return base;", "  if (stall.late) return base + FEE;\n  return base;");
    expect(look(HEAD + now + TAIL)).toEqual({ state: "changed", line: 4, to: 9, text: now });
    expect(look(`// new\n${HEAD}${now}${TAIL}`)).toMatchObject({ line: 5, to: 10, text: now });
  });
  it("at the first line, the last line, and both", () => {
    const first = PRICE.replace("(stall: Stall)", "(stall: Stall, day: Day)");
    for (const above of ["", "// one\n// two\n"]) expect(look(above + HEAD + first + TAIL)).toMatchObject({ state: "changed", text: first });
    const part = "  const base = stall.metres * RATE;\n  if (stall.corner) return base * 1.2;\n  return base;";
    const last = part.replace("return base;", "return round(base);");
    expect(look(FILE.replace(part, last), part, 5)).toMatchObject({ line: 5, to: 7, text: last });
    const both = last.replace("* RATE", "* RATE * days");
    expect(look(`// up\n${FILE.replace(part, both)}`, part, 5)).toMatchObject({ line: 6, to: 8, text: both });
  });
  it("with many lines put in the middle go on to the end of the part", () => {
    const now = PRICE.replace("  return base;\n}", `${Array.from({ length: 80 }, (_, i) => `  note(${i});`).join("\n")}\n  return base;\n}`);
    expect(look(HEAD + now + TAIL)).toMatchObject({ line: 4, to: 88, text: now });
  });
  it("in their indent alone count as changed, and the whole of them is found", () => {
    const deeper = PRICE.split("\n").map((l) => `  ${l}`).join("\n");
    expect(look(`${HEAD}namespace a {\n${deeper}\n}\n`)).toEqual({ state: "changed", line: 5, to: 9, text: deeper });
    expect(look(HEAD + PRICE.replace(/^ {2}/gm, "\t") + TAIL)).toMatchObject({ state: "changed", line: 4, to: 8 });
  });
  it("beyond what is left of them are found by the name of the part, also far away", () => {
    const anew = "export function priceOf(s: Stall, days: number): Money {\n  return money(days).times(s.size);\n}";
    expect(look(HEAD + anew + TAIL)).toMatchObject({ state: "changed", line: 4, to: 6, text: anew });
    expect(look(`${"// filler line\n".repeat(900)}${anew}\n`)).toMatchObject({ state: "changed", line: 901, to: 903 });
    const py = "def price(stall):\n    base = stall.metres * RATE\n    return base";
    expect(look("import x\n\n\ndef price(stall, day):\n    return table[day][stall]\n\n\ndef other():\n    pass\n", py, 1, 3, "a.py")).toMatchObject({ state: "changed", line: 4 });
  });
  it("of one line are found by its name, or by the line beside the old place that reads most like it", () => {
    expect(look("const MIN = 1;\nconst MAX = 9;\n", "const MAX = 5;", 2)).toEqual({ state: "changed", line: 2, to: 2, text: "const MAX = 9;" });
    expect(look("a();\nb();\nsocket.timeout(800);\n", "socket.timeout(500);", 2)).toMatchObject({ state: "changed", line: 3, to: 3 });
  });
  it("say all of where they are, with the first 400 lines of what they say", () => {
    const long = `function all() {\n${Array.from({ length: 600 }, (_, i) => `  step(${i});`).join("\n")}\n}`, r = look(long.replace("step(3)", "step(33333)"), long, 1);
    expect(r).toMatchObject({ state: "changed", line: 1, to: 602 });
    expect(r.state === "changed" && r.text.split("\n").length).toBe(MAX_TEXT_LINES);
  });
});

describe("code that is gone", () => {
  it("is not taken for something else", () => {
    expect(look(HEAD + TAIL)).toEqual({ state: "gone" });
    expect(look("")).toEqual({ state: "gone" });
    expect(look("export const a = 1;\n\nfunction other() {\n  return base;\n}\n")).toEqual({ state: "gone" });
  });
});

it("looks through a large file quickly", () => {
  const now = Array.from({ length: 40_000 }, (_, i) => `  const value${i} = read(${i % 50});`).join("\n"), text = Array.from({ length: 1_500 }, (_, i) => `  const value${i + 20_000} = read(${i % 50}, 1);`).join("\n");
  const at = performance.now();
  look(now, text, 20_001);
  expect(performance.now() - at).toBeLessThan(3_000);
});
