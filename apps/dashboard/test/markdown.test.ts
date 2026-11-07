import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "../src/core/markdown";

describe("markdown", () => {
  it("reads headings, paragraphs, lists, quotes, code and rules", () => {
    const b = parseMarkdown("# Title\n\nSome *text*\nacross lines\n\n- one\n- two\n\n1. a\n2. b\n\n> quoted\n\n```\ncode <b>\n```\n---\n#### deep");
    expect(b.map((x) => x.t)).toEqual(["h", "p", "ul", "ol", "quote", "code", "hr", "h"]);
    expect(b[0]).toMatchObject({ level: 1 });
    expect(b[1]).toMatchObject({ t: "p", c: [{ t: "text", v: "Some " }, { t: "em" }, { t: "text", v: " across lines" }] });
    expect((b[2] as any).items).toHaveLength(2);
    expect(b[5]).toEqual({ t: "code", v: "code <b>" });
    expect((b[7] as any).level).toBe(3);
  });
  it("reads bold, code and links", () => {
    expect(parseInline("a **b** `c` [d](https://x.dev/y) e")).toEqual([
      { t: "text", v: "a " }, { t: "strong", c: [{ t: "text", v: "b" }] }, { t: "text", v: " " }, { t: "code", v: "c" }, { t: "text", v: " " },
      { t: "link", href: "https://x.dev/y", c: [{ t: "text", v: "d" }] }, { t: "text", v: " e" },
    ]);
  });
  it("keeps HTML as plain text: there is no way to produce markup", () => {
    const b = parseMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[click](javascript:alert(1)) [ok](https://a.b)');
    const json = JSON.stringify(b);
    expect(json).toContain("<script>alert(1)</script>");
    expect(b[0]).toMatchObject({ t: "p", c: [{ t: "text" }] });
    const links = (b[1] as any).c.filter((x: any) => x.t === "link");
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe("https://a.b");
  });
  it("only allows http, https and mailto links", () => {
    expect(safeHref("https://a.b/c?d=1")).toBe("https://a.b/c?d=1");
    expect(safeHref("mailto:a@b.co")).toBe("mailto:a@b.co");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "//evil.com", "https://a b", "vbscript:x", " JAVASCRIPT:1"]) expect(safeHref(bad)).toBeNull();
  });
  it("handles odd input without throwing", () => {
    for (const s of ["", "\n\n", "**", "[a](", "`", "*", "```", "> ", "- ", "#", "\\", "[[[[", "**a*b**", "_a_b"]) expect(() => parseMarkdown(s)).not.toThrow();
  });
});
