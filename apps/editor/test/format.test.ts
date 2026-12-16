// Format document: JSON is laid out again from the person's own characters, or left exactly as it is with a plain reason.
import { describe, expect, it } from "vitest";
import { canFormat, formatText } from "../src/format";

const ok = (text: string) => { const r = formatText(text, "json"); if (!r.ok) throw new Error(r.reason); return r; };
const reason = (text: string) => { const r = formatText(text, "json"); if (r.ok) throw new Error("it formatted"); return r.reason; };
/** Every character outside a string that is not white space: formatting may move these apart, never change them. */
const marks = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (m) => (m.startsWith('"') ? m : ""));

describe("Format document", () => {
  it("formats JSON with one value per line and two spaces", () => {
    const r = ok('{"name":"mini","tags":["a","b"],"n":{"x":1,"ok":true,"none":null}}');
    expect(r.text).toBe('{\n  "name": "mini",\n  "tags": [\n    "a",\n    "b"\n  ],\n  "n": {\n    "x": 1,\n    "ok": true,\n    "none": null\n  }\n}');
    expect(r.changed).toBe(true);
  });

  it("keeps empty lists and objects on one line", () => {
    expect(ok('{"a":[ ],"b":{\n}}').text).toBe('{\n  "a": [],\n  "b": {}\n}');
    expect(ok("[]").text).toBe("[]");
  });

  it("keeps every value exactly as written: long numbers, repeated names, their order, escapes", () => {
    const src = '{"2":12345678901234567890,"1":1.0,"1":1e400,"s":"a\\u00e9\\n \\" , : { }","neg":-0.50}';
    const out = ok(src).text;
    expect(marks(out)).toBe(marks(src));
    expect(out).toContain('"2": 12345678901234567890,\n  "1": 1.0,\n  "1": 1e400,');
    expect(out).toContain('"s": "a\\u00e9\\n \\" , : { }"');
  });

  it("follows the file's own indent, final newline, line endings and byte-order mark", () => {
    expect(ok('{\n    "a": {"b":1}\n}\n').text).toBe('{\n    "a": {\n        "b": 1\n    }\n}\n');
    expect(ok('{\n\t"a": [1]\n}').text).toBe('{\n\t"a": [\n\t\t1\n\t]\n}');
    expect(ok('{\r\n  "a":1}\r\n').text).toBe('{\r\n  "a": 1\r\n}\r\n');
    expect(ok('﻿{"a":1}').text).toBe('﻿{\n  "a": 1\n}');
  });

  it("says a file that is already formatted has nothing to change", () => {
    const text = '{\n  "a": 1\n}\n';
    expect(ok(text)).toEqual({ ok: true, text, changed: false });
  });

  it("gives the same text when run twice", () => {
    const once = ok('[1,{"a":[true,false,null,"x"]},[[]],-1.5e-3]').text;
    expect(ok(once).text).toBe(once);
    expect(JSON.parse(once)).toEqual([1, { a: [true, false, null, "x"] }, [[]], -0.0015]);
  });

  it("leaves the text untouched and says why when the file does not parse", () => {
    expect(reason('{\n  "a": 1,\n}')).toBe("Line 2: there is a comma with nothing after it.");
    expect(reason("[1,]")).toBe("Line 1: there is a comma with nothing after it.");
    expect(reason('{\n  "a": 1\n  "b": 2\n}')).toBe("Line 3: a comma is missing before this.");
    expect(reason('{"a" 1}')).toBe('Line 1: a colon is missing after the name.');
    expect(reason('{"a": "open\n}')).toBe("Line 1: a text value is missing its closing quote.");
    expect(reason('{"a": [1, 2}')).toBe('Line 1: "}" closes something that "]" should close.');
    expect(reason('{"a": 1')).toBe('The file ends before every "{" and "[" is closed.');
    expect(reason('{"a": 1} x')).toBe("Line 1: there is more text after the end of the JSON.");
    expect(reason("{a: 1}")).toBe('Line 1: a name must be in double quotes.');
    expect(reason('{"a": 01}')).toBe('Line 1: "01" is not a JSON number.');
    expect(reason('{"a": tru}')).toBe('Line 1: "tru" is not a JSON value.');
    expect(reason('{"a": \'x\'}')).toBe("Line 1: \"'\" is not expected here.");
    expect(reason('{"a": "b\\q"}')).toBe('Line 1: "\\q" is not a JSON escape.');
    expect(reason('{\n  // why\n  "a": 1\n}')).toBe("Line 2: comments are not allowed in JSON.");
    expect(reason("")).toBe("The file is empty.");
    expect(reason("  \n ")).toBe("The file is empty.");
    expect(reason('{"a":')).toBe("The file ends where a value should be.");
    // The result holds no text at all on failure: the caller has nothing to write.
    expect(formatText('{"a": 1,}', "json")).toEqual({ ok: false, reason: "Line 1: there is a comma with nothing after it." });
  });

  it("does not run out of stack on deep nesting", () => {
    const deep = "[".repeat(1000) + "]".repeat(1000);
    expect(marks(ok(deep).text)).toBe(deep);
  });

  it("refuses a result too large to edit instead of building it", () => {
    expect(reason("[".repeat(20000) + "]".repeat(20000))).toBe("Formatted, this file would be too large to edit here.");
  });

  it("agrees with JSON.parse on what is JSON, and never changes what the text means", () => {
    // A fixed pseudo-random walk over JSON-looking fragments: about half the texts parse.
    let seed = 42;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const bits = ["{", "}", "[", "]", ",", ":", '"a"', '"b\\n"', "1", "-2.5e3", "true", "null", " ", "\n", '"', "0", "x"];
    const valid = ['{"a":[1,2,{"b":null}],"c":"x"}', "[[],{},[1,[2,[3]]]]", '{"a":{"b":{"c":[true,false]}}}', '"just text"', "-0.5e+10"];
    let parsed = 0;
    for (let k = 0; k < 4000; k++) {
      let text = valid[rnd(valid.length)];
      // Either a valid text with white space sprinkled in, or the same with one fragment dropped in or cut out.
      if (rnd(2)) { const at = rnd(text.length + 1); text = rnd(2) ? text.slice(0, at) + bits[rnd(bits.length)] + text.slice(at) : text.slice(0, at) + text.slice(at + 1); }
      let want: unknown, json = true;
      try { want = JSON.parse(text); } catch { json = false; }
      const r = formatText(text, "json");
      expect(r.ok, text).toBe(json);
      if (r.ok) { parsed++; expect(JSON.parse(r.text), text).toEqual(want); expect(marks(r.text)).toBe(marks(text)); }
    }
    expect(parsed).toBeGreaterThan(1000);
  });

  it("formats JSON only, and says so for anything else", () => {
    expect(canFormat("json")).toBe(true);
    expect((["typescript", "markdown", "css", "html", "rust", null] as const).map(canFormat)).toEqual([false, false, false, false, false, false]);
    expect(formatText("a { }", "css")).toEqual({ ok: false, reason: "Format document works on JSON files only." });
  });
});
