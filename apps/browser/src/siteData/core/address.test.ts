import { describe, expect, it } from "vitest";
import { filled, inputsOf, mayAsk, robotsAllow, slotsFor, slotted } from "./address";
import { readRecipe, readSource } from "./source";

const city = [{ id: "city", name: "City", example: "Chennai" }];
describe("addresses with something to fill in", () => {
  it("offers what a person may want to change, and nothing about how a page is drawn", () => {
    expect(slotsFor("https://x.example/search?q=oak+desk&page=2&utm_source=a&sort=price")).toEqual([{ name: "Search", example: "oak desk", in: "query", key: "q" }]);
    expect(slotsFor("https://x.example/cities/chennai")).toEqual([{ name: "City", example: "chennai", in: "path", key: "1" }]);
  });
  it("keeps a value inside its place", () => {
    const url = slotted("https://x.example/cities/new%20delhi?from=new+delhi", "new delhi", "city");
    expect(url).toBe("https://x.example/cities/{city}?from=new+delhi");
    expect(filled(url, { city: "../admin?x=1#a" })).toBe("https://x.example/cities/..%2Fadmin%3Fx%3D1%23a?from=new+delhi");
    expect(filled("https://x.example/s?q={city}", { city: "a b&c=d" })).toBe("https://x.example/s?q=a+b%26c%3Dd");
  });
  it("never lets a value choose the site, and refuses addresses with a key or a sign-in in them", () => {
    expect(mayAsk("https://{city}.example/", city)).toBe(false);
    expect(mayAsk("https://x.example/{town}", city)).toBe(false);
    expect(mayAsk("https://x.example/{city}", city)).toBe(true);
    for (const u of ["https://x.example/?api_key=1", "https://x.example/?apikey=1", "https://x.example/?token=1", "https://a:b@x.example/", "file:///etc/passwd", "http://192.168.1.1/", "http://localhost:80/", "javascript:alert(1)"]) expect([u, mayAsk(u)]).toEqual([u, false]);
  });
  it("takes what is asked for and nothing else", () => {
    expect(inputsOf(undefined, city)).toEqual({ city: "Chennai" });
    expect(inputsOf({ city: " Mumbai\n" }, city)).toEqual({ city: "Mumbai" });
    expect(() => inputsOf({ town: "x" }, city)).toThrow(/no input/);
    expect(() => inputsOf({ city: "x".repeat(500) }, city)).toThrow(/1 to/);
    expect(() => inputsOf({ city: { a: 1 } }, city)).toThrow(/must be text/);
    expect(() => inputsOf({ city: "Rome" }, [{ id: "city", name: "City", example: "Chennai", choices: ["Chennai", "Pune"] }])).toThrow(/one of Chennai, Pune/);
  });
});

describe("robots.txt", () => {
  const says = "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\nDisallow: /*.pdf$\nAllow: /private/open\n";
  it("goes by the longest rule that fits, and by the group for Mini when there is one", () => {
    expect(robotsAllow(says, "https://x.example/page")).toBe(true);
    expect(robotsAllow(says, "https://x.example/private/a")).toBe(false);
    expect(robotsAllow(says, "https://x.example/private/open/1")).toBe(true);
    expect(robotsAllow(says, "https://x.example/a/b.pdf")).toBe(false);
    expect(robotsAllow(says, "https://x.example/a/b.pdf?x")).toBe(true);
    expect(robotsAllow(`${says}\nUser-agent: Mini\nDisallow: /`, "https://x.example/page")).toBe(false);
    expect(robotsAllow("", "https://x.example/")).toBe(true);
    expect(robotsAllow("<html>not a robots file</html>", "https://x.example/")).toBe(true);
  });
  it("is quick with a rule made to be slow", () => {
    const t = performance.now();
    robotsAllow(`User-agent: *\nDisallow: /${"*a".repeat(240)}$`, `https://x.example/${"a".repeat(2000)}b`);
    expect(performance.now() - t).toBeLessThan(200);
  });
});

describe("a source from outside", () => {
  const good = { name: "Books", page: "https://x.example/books", every: 1, fields: [{ id: "name", name: "Name", kind: "text" }, { id: "price", name: "Price", kind: "money", unit: "GBP" }], ways: [{ from: "json", url: "https://x.example/books.json", rows: ["items"], pick: { name: ["name"], price: ["price", 0] } }], look: { few: 3, many: 3, had: { name: 100, price: 100 }, keys: ["a"] } };
  it("is taken as data, field by field", () => {
    expect(readRecipe(good)).toMatchObject({ name: "Books", every: 1, inputs: [] });
    expect(readRecipe({ ...good, ways: [{ from: "list", url: "https://x.example/", row: { box: "ul", item: "li" }, pick: { name: "a@0" } }], every: 1 })?.every).toBe(5);
    expect(JSON.stringify(readRecipe({ ...good, onload: "x", ways: [{ ...good.ways[0], script: "alert(1)" }] }))).not.toMatch(/alert|onload/);
  });
  it("is refused whole when a part of it is not what it may be", () => {
    for (const bad of [
      null, 1, [], { ...good, fields: [] }, { ...good, page: "file:///etc/passwd" }, { ...good, ways: [] },
      { ...good, ways: [{ ...good.ways[0], url: "http://127.0.0.1/x" }] }, { ...good, ways: [{ ...good.ways[0], from: "script" }] },
      { ...good, ways: [{ ...good.ways[0], rows: [{}] }] }, { ...good, fields: [{ id: "__proto__", name: "x", kind: "text" }] },
      { ...good, fields: [good.fields[0], good.fields[0]] }, { ...good, ways: [{ ...good.ways[0], url: "https://x.example/{who}" }] }, { ...good, name: "" },
    ]) expect(readRecipe(bad)).toBeNull();
    expect(readSource({ ...good, id: "nope" })).toBeNull();
    expect(readSource({ ...good, id: "d_abcdef123456", owner: { kind: "person" } })).toMatchObject({ v: 1, agent: true, past: [] });
  });
});
