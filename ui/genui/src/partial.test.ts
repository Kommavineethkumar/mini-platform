import { describe, expect, it } from "vitest";
import { createJsonReader } from "./partial";

const read = (...pieces: string[]) => {
  const r = createJsonReader();
  for (const p of pieces) r.write(p);
  return r;
};

describe("reading JSON while it is written", () => {
  const doc = { title: 'A "trip" to Tromsø \u{1F30C}\n', list: [1, -2.5e3, true, false, null, "", [], {}, [[{ a: "b" }]]], o: { "k/~": "\\", n: 0 } };

  it("ends at what JSON.parse gives, however the text is cut", () => {
    for (const text of [JSON.stringify(doc), JSON.stringify(doc, null, 2), JSON.stringify(doc).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)]) {
      for (const size of [1, 2, 3, 7, text.length]) {
        const r = createJsonReader();
        for (let i = 0; i < text.length; i += size) r.write(text.slice(i, i + size));
        expect(r.state).toBe("ended");
        expect(r.value).toEqual(doc);
      }
    }
  });

  it("shows a text as it grows, and holds back a number until it has ended", () => {
    const r = read('{"a":"Wh');
    expect(r.value).toEqual({ a: "Wh" });
    expect(r.openAt(r.value)).toBe("a");
    r.write('ere","n":1');
    expect(r.value).toEqual({ a: "Where" });
    r.write("2");
    expect(r.value).toEqual({ a: "Where" });
    r.write(',"b":tru');
    expect(r.value).toEqual({ a: "Where", n: 12 });
    expect(r.openAt(r.value)).toBe("b");
    r.write("e");
    expect(r.value).toEqual({ a: "Where", n: 12 });
    r.write("}");
    expect(r.value).toEqual({ a: "Where", n: 12, b: true });
    expect(r.isOpen(r.value)).toBe(false);
  });

  it("knows which list, object and key are still being written", () => {
    const r = read('{"components":[{"id":"root","children":["a","b"]},{"id":"a","label":"Na');
    const root = r.value as { components: Record<string, unknown>[] };
    expect(r.openAt(root)).toBe("components");
    expect(r.openAt(root.components)).toBe(1);
    expect(r.isOpen(root.components[0])).toBe(false);
    expect(r.isOpen(root.components[0].children)).toBe(false);
    expect(r.openAt(root.components[1])).toBe("label");
    r.write('me"');
    expect(r.openAt(root.components[1])).toBeUndefined();
    expect(r.isOpen(root.components[1])).toBe(true);
    r.write(',"val');
    expect(r.openAt(root.components[1])).toBeUndefined();
    expect(root.components[1]).toEqual({ id: "a", label: "Name" });
  });

  it("stops at the first thing that is not JSON, and keeps what came before it", () => {
    for (const bad of ['{"a":1,}', '{"a" 1}', "[1 2]", '["a\\x"]', "{a:1}", "[tru]", "[01]", '["a\nb"]', "[,1]", '{"a":1]', "nope "]) {
      expect([bad, read(bad).state]).toEqual([bad, "broken"]);
    }
    const r = read('{"a":"kept","b":@');
    expect(r.state).toBe("broken");
    expect(r.write('"more"}')).toBe(false);
    expect(r.value).toEqual({ a: "kept" });
    expect(read("[".repeat(500)).state).toBe("broken");
  });

  it("never reaches a prototype", () => {
    const r = read('{"__proto__":{"bad":true},"a":1}');
    expect(r.state).toBe("ended");
    expect((r.value as Record<string, unknown>).bad).toBeUndefined();
    expect(Object.getPrototypeOf(r.value)).toBe(Object.prototype);
  });
});
