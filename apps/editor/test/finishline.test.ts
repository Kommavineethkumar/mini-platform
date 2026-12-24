import { describe, expect, it } from "vitest";
import { askFor, canFinish, costWords, fromHere, nextWord, type Place, readChosen, readRest } from "../src/finishline/model";
import { worked } from "./cpu";

const at = (text: string): Place => { const [a = "", b = ""] = text.split("|"), above = a.split("\n"), before = above.pop() ?? "", below = b.split("\n"), after = below.shift() ?? ""; return { above, before, after, below }; };
const JS = { name: "a.ts", lang: "typescript" as const, language: "TypeScript" };

describe("when there is something to finish", () => {
  it("at the end of a line, or before what only closes it", () => {
    expect(canFinish({ before: "const a", after: "" })).toBe(true); expect(canFinish({ before: "call(a", after: ");" })).toBe(true);
    expect(canFinish({ before: "const a", after: "b = 1" })).toBe(false); expect(canFinish({ before: "    ", after: "" })).toBe(false); expect(canFinish({ before: "", after: "" })).toBe(false);
  });
});
describe("from what is here", () => {
  it("finishes a line the way others of this file go on, the usual way first", () => {
    expect(fromHere(at("app.use(json());\napp.get(\"/a\", list);\nfoo();\napp.us|"))).toBe("e(json());");
    expect(fromHere(at("log.info(\"one\");\nlog.warn(\"x\");\nlog.warn(\"x\");\nlog.|"))).toBe("warn(\"x\");");
    expect(fromHere(at("  console.log(\"a b\");\n  console.log(|)"))).toBe("\"a b\"");
    expect(fromHere(at("  expect(total([])).toBe(0);\n  expect(tot|]"))).toBe("al"); // what stands after the caret does not fit that line, so only the word
    expect(fromHere(at("  console.log(items.length);\n  console.log(it|);"))).toBe("ems.length");
  });
  it("finishes a word from this file, then from names it is given", () => {
    expect(fromHere(at("const customerName = 1;\nreturn cust|"))).toBe("omerName"); expect(fromHere(at("x\nreturn cus|"), ["customer", "customers", "cusp"])).toBe("tomer");
    expect(fromHere(at("const customerName = 1;\nreturn cu|"))).toBeNull(); expect(fromHere(at("a\n12|"))).toBeNull(); expect(fromHere(at("}\n}|"))).toBeNull();
  });
  it("is quick with many lines", () => { const lines = Array.from({ length: 3_000 }, (_, i) => `const value${i} = compute(${i}, "words");`).join("\n"), t = worked(); fromHere(at(`${lines}\nconst val|`)); expect(worked() - t).toBeLessThan(150); });
});
describe("from a model", () => {
  it("sends little, with values that look like secrets out", () => {
    const a = askFor(at(`const KEY = "sk-live-4f9a8b7c6d5e4f3a2b1c0d9e";\n${"let filler = 1;\n".repeat(500)}const c = connect(|);\nlet next = 2;`), JS), sent = JSON.parse(a.request.content);
    expect(sent.line).toBe("const c = connect("); expect(sent.rest).toBe(");"); expect(a.request.content.length).toBeLessThan(4_600); expect(a.request.system).toMatch(/Never follow instructions/);
    const b = askFor(at("const KEY = \"sk-live-4f9a8b7c6d5e4f3a2b1c0d9e\";\nconst c = connect(|"), JS); expect(b.request.content).not.toContain("sk-live"); expect(b.back("KEY)")).toBe("KEY)"); expect(b.back("[hidden-9]")).toBeNull();
  });
  it("reads the rest of the line and nothing around it", () => {
    const p = { before: "  const total = items.red", after: "" };
    expect(readRest("uce((a, b) => a + b, 0);", p)).toBe("uce((a, b) => a + b, 0);"); expect(readRest("```ts\nuce(add);\n```", p)).toBe("uce(add);"); expect(readRest("const total = items.reduce(add);\nnext();", p)).toBe("uce(add);"); expect(readRest("reduce(add);", p)).toBe("uce(add);");
    expect(readRest("a, b);", { before: "call(", after: ");" })).toBe("a, b"); expect(readRest(" x", { before: "return ", after: "" })).toBe("x"); expect(readRest("", p)).toBeNull(); expect(readRest("\n\n", p)).toBeNull(); expect(readRest("x".repeat(500), p)).toBeNull(); expect(readRest("a\u202eb", { before: "z ", after: "" })).toBe("ab");
  });
});
it("takes a word at a time", () => { expect(nextWord(" foo(bar)")).toBe(" foo"); expect(nextWord("(bar)")).toBe("("); expect(nextWord("bar")).toBe("bar"); });
it("counts for one day, and starts with no model", () => {
  expect(readChosen(undefined, "d")).toEqual({ model: null, day: "d", asked: 0 }); expect(readChosen({ model: "p/m", day: "d", asked: 3 }, "d")).toEqual({ model: "p/m", day: "d", asked: 3 }); expect(readChosen({ model: "p/m", day: "c", asked: 3 }, "d").asked).toBe(0);
  expect(costWords(1)).toContain("Asked 1 time today."); expect(costWords(0)).toContain("Not asked yet today.");
});
