import { describe, expect, it } from "vitest";
import { cover } from "./cover";

describe("an address as it is shown", () => {
  it("keeps what tells calls apart and covers what lets someone in", () => {
    expect(cover("https://a.test/orders/42?page=2&token=abc123xyz")).toEqual({ path: "/orders/42?page=2&token=…", url: "https://a.test/orders/42?page=2&token=…", hid: true, blanks: "https://a.test/orders/42?page=2&token={{token}}" });
    expect(cover("https://a.test/orders/42?page=2")).toMatchObject({ path: "/orders/42?page=2", hid: false, blanks: "https://a.test/orders/42?page=2" });
  });
  it("a name and password, a key in the path and a key under a plain name are covered too", () => {
    const made = "sk_test_4242abcdefABCDEF1234", c = cover(`https://ada:pw@a.test/keys/${made}?q=${made}`);
    expect(c.hid).toBe(true);
    for (const s of [c.path, c.url, c.blanks]) { expect(s).not.toContain(made); expect(s).not.toContain("pw@"); }
    expect(c.blanks).toBe("https://a.test/keys/{{secret}}?q={{q}}");
    expect(cover("https://a.test/reset/9f8e7d6c5b4a39281706").path).toBe("/reset/…");
  });
  it("what is not an address shows nothing", () => { expect(cover("nonsense")).toMatchObject({ path: "", url: "" }); });
});
