import { describe, expect, it } from "vitest";
import { iconsForUrls } from "./answerIcons";
import { MAX_ICON } from "./icon";

const PNG = "data:image/png;base64,AAAA";
const SVG = "data:image/svg+xml;utf8,<svg/>";

describe("iconsForUrls", () => {
  it("returns the stored icon keyed by the input url", () => {
    const stored = { "example.com": PNG, "docs.example.org": SVG };
    expect(iconsForUrls(["https://example.com/a/b?x=1", "http://docs.example.org"], stored)).toEqual({
      "https://example.com/a/b?x=1": PNG,
      "http://docs.example.org": SVG,
    });
  });

  it("gives every url of one host the icon, keyed by each url", () => {
    expect(iconsForUrls(["https://example.com/a", "https://example.com/b"], { "example.com": PNG })).toEqual({
      "https://example.com/a": PNG,
      "https://example.com/b": PNG,
    });
  });

  it("ignores a host that has no icon, a non-web url and an unparsable string", () => {
    const stored = { "example.com": PNG };
    expect(iconsForUrls(["https://other.test/", "mailto:a@example.com", "javascript:alert(1)", "/relative/path", "not a url", ""], stored)).toEqual({});
  });

  it("matches www and non-www and keeps the port", () => {
    const stored = { "example.com": PNG, "localhost:3000": SVG };
    expect(iconsForUrls(["https://www.example.com/x", "https://EXAMPLE.com/y", "http://localhost:3000/", "http://localhost:4000/"], stored)).toEqual({
      "https://www.example.com/x": PNG,
      "https://EXAMPLE.com/y": PNG,
      "http://localhost:3000/": SVG,
    });
  });

  it("drops a stored value that is not a valid image data url or is over 8 KB", () => {
    const stored: Record<string, unknown> = {
      "a.test": "https://a.test/favicon.ico",
      "b.test": "data:text/html;base64,AAAA",
      "c.test": "javascript:alert(1)",
      "d.test": 42,
      "e.test": "data:image/png;base64," + "A".repeat(MAX_ICON),
      "f.test": PNG,
    };
    const urls = ["a", "b", "c", "d", "e", "f"].map((h) => `https://${h}.test/`);
    expect(iconsForUrls(urls, stored)).toEqual({ "https://f.test/": PNG });
  });

  it("answers nothing when nothing is stored", () => {
    expect(iconsForUrls(["https://example.com/"], undefined)).toEqual({});
    expect(iconsForUrls(["https://example.com/"], null as unknown as undefined)).toEqual({});
  });

  it("does not hand out inherited object keys as icons", () => {
    expect(iconsForUrls(["http://constructor/", "http://__proto__/"], {})).toEqual({});
  });
});
