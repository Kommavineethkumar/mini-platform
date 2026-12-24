import { describe, expect, it } from "vitest";
import { looksLikeJoinLink, parseJoinLink } from "./joinLink";

const T = "abcdefghijklmnop1234";
const link = (portal: string, token = T, more = "") => `mini://join?portal=${encodeURIComponent(portal)}&token=${token}${more}`;

describe("mini://join", () => {
  it("reads a portal and a code into the link a person would paste", () => {
    expect(parseJoinLink(link("https://team.example.test"))).toBe(`https://team.example.test/invite/${T}`);
    expect(parseJoinLink(link("https://team.example.test:8443/"))).toBe(`https://team.example.test:8443/invite/${T}`);
    expect(parseJoinLink(link("http://127.0.0.1:7420"))).toBe(`http://127.0.0.1:7420/invite/${T}`);
    expect(parseJoinLink(` MINI://Join/?token=${T}&portal=https%3A%2F%2Fa.test `)).toBe(`https://a.test/invite/${T}`);
  });
  it("refuses everything else", () => {
    for (const bad of [
      "mini://join", "mini://join?", `mini://join?token=${T}`, link("https://a.test", "short"), link("https://a.test", `${T}/x`), link("https://a.test", T, "&name=Sam"), link("https://a.test", T, `&token=${T}`),
      link("http://a.test"), link("javascript:alert(1)"), link("file:///etc"), link("https://me:pw@a.test"), link("https://a.test/deep/path"), link("https://a.test/?x=1"), link("https://a.test", T, "#x"), link(`https://a.test/${"x".repeat(3000)}`),
    ]) expect(parseJoinLink(bad), bad).toBeNull();
    expect(looksLikeJoinLink("mini://joiner?x")).toBe(false);
    expect(looksLikeJoinLink("mini://open?app=a.b")).toBe(false);
  });
});
