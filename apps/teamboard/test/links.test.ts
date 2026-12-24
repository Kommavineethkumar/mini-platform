// Addresses in notes and comments: what counts as one, where it ends, and what it reads as.
import { describe, expect, it } from "vitest";
import { linksIn, splitLinks } from "../src/links";

const found = (text: string) => splitLinks(text).flatMap((p) => (p.link ? [p.text] : []));

describe("addresses in what people write", () => {
  it("ends an address before the punctuation of the sentence, and keeps brackets that belong to it", () => {
    expect(found("Read https://example.com/a?b=1&c=2, then www.example.org.")).toEqual(["https://example.com/a?b=1&c=2", "www.example.org"]);
    expect(found("(see https://example.com/spec).")).toEqual(["https://example.com/spec"]);
    expect(found("https://en.wikipedia.org/wiki/Board_(game) and **https://example.com/x**")).toEqual(["https://en.wikipedia.org/wiki/Board_(game)", "https://example.com/x"]);
  });

  it("leaves everything else alone, and loses no character", () => {
    const text = "Mail ana@example.com or say javascript:alert(1), file:///etc/hosts, https:// and www. too\n- [ ] step";
    expect(found(text)).toEqual([]);
    const mixed = "One https://a.example/x\ntwo (www.b.example/y) three";
    expect(splitLinks(mixed).map((p) => p.text).join("")).toBe(mixed);
  });

  it("lists each address once with the site first, and the words of a Markdown link", () => {
    const list = linksIn("https://www.example.com/ again https://www.example.com and [The spec](https://docs.example.com/d/1#top)");
    expect(list).toEqual([
      { href: "https://www.example.com/", where: "example.com" },
      { href: "https://docs.example.com/d/1#top", where: "docs.example.com/d/1#top", name: "The spec" },
    ]);
  });

  it("shows the site an address really goes to", () => {
    expect(linksIn("https://bank.example@evil.example/login")[0]?.where).toBe("evil.example/login");
    expect(linksIn("https://example.com/%E2%80%AEgpj.exe")[0]?.where).toBe("example.com/%E2%80%AEgpj.exe");
    expect(linksIn("https://example.com/caf%C3%A9")[0]?.where).toBe("example.com/café");
  });
});
