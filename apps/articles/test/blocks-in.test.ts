// What may come in from another app: blocks of a saved page, and picture data.
import { describe, expect, it } from "vitest";
import { base64Size, decodeText, fromBase64, isPictureData, pictureType } from "../src/core/bytes";
import { blocksText, cleanBlocks, jsonBytes } from "../src/core/cleanBlocks";
import { LIMITS } from "../src/core/types";

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...new Array(40).fill(1)]).toString("base64")}`;
const p = (text: string) => ({ t: "p", spans: [{ text }] });

describe("cleanBlocks", () => {
  it("keeps every kind of block as it is meant to be", () => {
    const good = [
      { t: "h", level: 3, spans: [{ text: "T" }] }, { t: "p", spans: [{ text: "a", b: true, i: true }, { text: "b", code: true, a: "https://a.example/x" }] }, { t: "quote", spans: [{ text: "q" }] },
      { t: "li", spans: [{ text: "l" }], ordered: true, n: 2, depth: 1 }, { t: "code", text: "x\n\ty" }, { t: "table", head: true, rows: [["a", "b"], ["1", "2"]] },
      { t: "img", src: "https://a.example/i.png", alt: "An i", caption: "c", w: 10, h: 20, pic: 1 }, { t: "rule" },
    ];
    expect(cleanBlocks(good)).toEqual(good);
    expect(blocksText(cleanBlocks(good))).toBe("T\nab\nq\nl\nx\n\ty\na b\n1 2");
  });

  it("makes each block anew, so nothing else rides along", () => {
    expect(cleanBlocks([
      { t: "p", html: "<script>", onclick: "x", spans: [{ text: "ok", a: "javascript:alert(1)", b: "yes", style: "x" }] },
      { t: "h", level: 1, spans: [{ text: "h" }] }, { t: "li", spans: [{ text: "l" }], depth: 99, n: -1 },
      { t: "img", src: "data:image/svg+xml,<svg onload=x>", alt: "x" }, { t: "img", src: "https://a.example/i", alt: 7, pic: 1.5, w: -3 },
      { t: "script", text: "x" }, { t: "p", spans: "x" }, { t: "p", spans: [{ text: "  " }] }, { t: "table", rows: [] }, { t: "code", text: 5 }, null, "p", [p("x")], { __proto__: { t: "rule" } },
    ])).toEqual([{ t: "p", spans: [{ text: "ok" }] }, { t: "h", level: 2, spans: [{ text: "h" }] }, { t: "li", spans: [{ text: "l" }], ordered: false, depth: 0 }, { t: "img", src: "https://a.example/i", alt: "" }, { t: "rule" }]);
    for (const v of [undefined, null, {}, "x", 5]) expect(cleanBlocks(v)).toEqual([]);
    expect(cleanBlocks([p("a\u0000b\u0007\ud800c")])).toEqual([p("abc")]);
  });

  it("stops at its caps, and always fits in storage", () => {
    expect(cleanBlocks(Array.from({ length: 9000 }, () => p("x")))).toHaveLength(LIMITS.blocks);
    const big = cleanBlocks(Array.from({ length: 100 }, () => p("漢".repeat(50_000))));
    expect(Buffer.byteLength(JSON.stringify({ blocks: big }))).toBeLessThan(1024 * 1024);
    expect(big.length).toBeGreaterThan(3);
    const many = cleanBlocks(Array.from({ length: 100 }, (_, i) => ({ t: "img", src: "https://a.example/i", alt: "", pic: i })));
    expect(many.filter((b) => b.t === "img" && b.pic !== undefined).length).toBeLessThanOrEqual(LIMITS.picturesPerPage);
  });
  it("counts bytes as they are stored", () => {
    for (const v of ["abc", "é漢😀\n\"", { a: [1, null, "ü"] }]) expect(jsonBytes(v)).toBe(Buffer.byteLength(JSON.stringify(v)));
  });
});

describe("bytes", () => {
  it("reads base64", () => {
    for (const s of ["", "a", "ab", "abc", "abcd", "\u00ff\u0000x"]) {
      const b64 = Buffer.from(s, "latin1").toString("base64");
      expect(Buffer.from(fromBase64(b64)).toString("latin1")).toBe(s);
      expect(base64Size(b64)).toBe(s.length);
    }
    expect(fromBase64(Buffer.from("abcdef").toString("base64"), 4)).toHaveLength(4);
  });
  it("reads the alphabets it knows, and says when it does not", () => {
    const l1 = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
    expect(decodeText(l1("caf\xe9 \x93x\x94 \x80"), "text/html; charset=ISO-8859-1")).toBe("café “x” €");
    expect(decodeText(l1("caf\xe9"))).toBe("café");
    expect(decodeText(l1(`<?xml version="1.0" encoding="windows-1251"?>\xcf\xf0\xe8\xe2\xe5\xf2 \xb8`))).toMatch(/Привет ё$/);
    expect(decodeText(l1(`<meta charset='shift_jis'>\x82\xa0`))).toBeUndefined();
    expect(decodeText(new Uint8Array(Buffer.from("\ufeffhéé", "utf16le")))).toBe("héé");
    expect(decodeText(l1("ok \xff"), "text/html; charset=utf-8")).toBe("ok \ufffd");
  });
  it("knows a picture by its first bytes, not by its name", () => {
    expect(isPictureData(PNG, LIMITS.picture)).toBe(true);
    expect(pictureType(new Uint8Array(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")))).toBe("image/webp");
    expect(pictureType(new Uint8Array(Buffer.from("\0\0\0 ftypavif")))).toBe("image/avif");
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg xmlns='x'></svg>").toString("base64")}`;
    for (const bad of [svg, PNG.replace("png", "jpeg"), PNG.replace("image/png", "text/html"), `${PNG}"onload=x`, `${PNG.slice(0, 40)}=${PNG.slice(40)}`, "https://a.example/x.png", 5, null, "data:image/png;base64,"]) expect(isPictureData(bad, LIMITS.picture), String(bad).slice(0, 40)).toBe(false);
    expect(isPictureData(PNG, 20)).toBe(false);
  });
});
