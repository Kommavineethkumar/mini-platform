import { describe, expect, it } from "vitest";
import { WHY, checkPattern } from "../src/highlights/pattern";

const why = (p: string, matchCase = false) => { const r = checkPattern(p, matchCase); return r.ok ? `ok ${r.line}` : r.why; };

describe("patterns that can take too long are refused", () => {
  it.each([
    ["(a+)+$", WHY.nested], ["(a*)*b", WHY.nested], ["(.*)+x", WHY.nested], ["([a-z]+)*\\d", WHY.nested], ["(\\w+\\s?)*$", WHY.nested], ["((ab)+c?)+d", WHY.nested], ["(a?){1,}b", WHY.nested], ["(a{1,9})+b", WHY.nested], ["(?:a{2,}){2,}", WHY.nested],
    ["(a|a)*b", WHY.choices], ["(a|ab)*c", WHY.choices], ["(\\d|\\w)+!", WHY.choices], ["(?:x|X)*y", WHY.choices], ["(s|\\u017f)*y", WHY.choices], ["(?:/(?:a|a))+b", WHY.choices],
    ["(\\w)\\1+", WHY.back], ["(?<n>a)\\k<n>", WHY.back], ["(?=a+)b", WHY.look], ["(?<=\\d*)x", WHY.look], ["(?=a)*b", "This is not a complete pattern yet."],
    [".*.*.*=", WHY.much], ["\\s*\\w*\\s*\\w*\\s*\\w*\\s*$", WHY.much], [`${"a?".repeat(30)}${"a".repeat(30)}`, WHY.much], ["(a|a)".repeat(30) + "b", WHY.much], ["(?:a|a){30}b", WHY.much], ["x{0,900}x{0,900}x{0,900}y", WHY.much], ["(?:/a*b?a*)+c", WHY.nested],
    ["(?:abcdefghij){900}", WHY.big], ["(?i:error)", WHY.flags],
  ])("%s", (p, said) => { const got = why(p); if (p === "(?=a)*b") expect(got).not.toMatch(/^ok/); else expect(got).toBe(said); });
});

describe("patterns people use are taken", () => {
  it.each([
    "error|warning", "\\bERR\\w*", "\\d+ms", "\\d+:\\d+:\\d+(?:\\.\\d+)?", "\\S+\\s+\\S+", "\\w+\\W+\\w+", "(?:foo|bar)+", "(?:/[\\w-]+)+", "https?://[^\\s\"'<>]+", "\\[[^\\]]*\\]", "^\\s*at .*$", "(\\d{1,3}\\.){3}\\d{1,3}", "[^\\s=]+=\\S+", "0x[0-9a-f]+", "(?<!no )errors?", "\\p{Lu}\\w+", "(?:ab)*c", "v\\d+(?:\\.\\d+)*",
  ])("%s", (p) => { expect(why(p)).toMatch(/^ok (2000|1000)$/); });
  it("searches less of a line for one with two open ends", () => { expect(why("start.*end")).toBe("ok 2000"); expect(why(".*foo.*bar")).toMatch(/^ok (300|500)$/); });
  it("says in words what is not a pattern", () => {
    expect(why("(abc")).toBe("A round bracket is open or closed once too often.");
    expect(why("[abc")).toContain("bracket");
    expect(why("*a")).toContain("nothing before");
  });
});

describe("what is taken is quick on the worst line", () => {
  const nasty = ["a", "ab", "/a", "foo ", "0", "1:", " ", "\t x", "a=", "[", "/-", "foobar", "x1.", "aA_"].map((s) => s.repeat(2000).slice(0, 1999) + "\u0001");
  it.each([".*foo.*bar", "\\d+:\\d+:\\d+!", "\\S+\\s+\\S+\\s+!", "(?:/[\\w-]+)+!", "\\w+\\W+\\w+!", "a+$", "\\s+$", "(?:foo|bar)+!", "\\w+.*=!", "(?:ab)*c", "v?\\d+(?:\\.\\d+)*!", "[a-z]{1,60}\\d", "[^=]+=[^=]+!"])("%s", (p) => {
    const c = checkPattern(p, false);
    if (!c.ok) throw new Error(c.why);
    const re = new RegExp(p, "giu");
    for (const l of nasty) { const s = l.slice(-c.line), t = performance.now(); re.lastIndex = 0; while (re.exec(s)) if (re.lastIndex >= s.length) break; expect(performance.now() - t).toBeLessThan(400); }
  });
});
