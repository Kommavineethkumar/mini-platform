import { describe, expect, it, vi } from "vitest";
import { OPEN_LINKS_MAX, openLinkKey, openLinks, openLinksLabel, parseOpenLinks, webLinksIn } from "../src/openLinks";

const urls = (text: string) => webLinksIn(text).map((l) => l.url);

describe("webLinksIn", () => {
  it("lists Markdown and bare links in order, with the words on them", () => {
    expect(webLinksIn("Stay: [The **lake** house](https://lake.example/rooms?from=4#two)\nTrain https://rail.example/8-40.")).toEqual([
      { url: "https://lake.example/rooms?from=4#two", title: "The lake house" },
      { url: "https://rail.example/8-40" },
    ]);
  });
  it("lists each page once, and takes words a later mention has", () => {
    expect(webLinksIn("https://www.a.example/x/ and [Plan A](http://a.example/x) and https://a.example/x?y=1")).toEqual([
      { url: "https://www.a.example/x/", title: "Plan A" }, { url: "https://a.example/x?y=1" },
    ]);
    expect(openLinkKey("https://a.example/#/one")).not.toBe(openLinkKey("https://a.example/#/two"));
  });
  it("leaves out pictures, code and other schemes, and a link with a password in it", () => {
    expect(urls("![map](https://a.example/map.png) `https://b.example` ``x ` https://b2.example`` [mail](mailto:a@b.example) [x](javascript:alert(1)) https://me:pw@c.example/ https://d.example")).toEqual(["https://d.example"]);
    expect(urls("```\nhttps://a.example\n```\nhttps://b.example\n~~~sh\ncurl https://c.example\n~~~\n- ```\n  https://d.example\n  ```\nhttps://e.example")).toEqual(["https://b.example", "https://e.example"]);
    expect(urls("```\nhttps://a.example")).toEqual([]); // a block that never closes is code to its end
  });
  it("lets go of what only surrounds a bare address, and keeps what belongs to it", () => {
    expect(urls("(see https://a.example/a), \"https://b.example/b\", **https://c.example/c**, _https://d.example/d_. <https://e.example/e>")).toEqual(
      ["https://a.example/a", "https://b.example/b", "https://c.example/c", "https://d.example/d", "https://e.example/e"]);
    expect(urls("https://a.example/wiki/Lake_(film) https://b.example/a_b_ [w](https://a.example/wiki/Sea_(film)) [t](https://c.example \"Title\") [s](<https://d.example/x>)")).toEqual(
      ["https://a.example/wiki/Lake_(film)", "https://b.example/a_b_", "https://a.example/wiki/Sea_(film)", "https://c.example", "https://d.example/x"]);
  });
  it("keeps an address exactly as it was written", () => {
    const url = "HTTPS://Shop.Example/a%20b?q=caf%C3%A9&utm_source=x#Part-2";
    expect(urls(`Go to ${url} now`)).toEqual([url]);
    expect(urls("https://bücher.example/größe")).toEqual(["https://bücher.example/größe"]);
  });
  it("never throws, and a long hostile text takes no time", () => {
    for (const v of [null, undefined, 3, {}, "", "https://", "[](https://)", "[a](https://a.example"]) expect(() => webLinksIn(v)).not.toThrow();
    const at = Date.now();
    webLinksIn(`https://a.example ${"[".repeat(50_000)}${"`".repeat(20_000)}${"(".repeat(20_000)}`);
    webLinksIn(`https://a.example ${"[a](".repeat(20_000)}`);
    webLinksIn(`https://a.example/${"(".repeat(7000)}${"*".repeat(50_000)}`);
    expect(Date.now() - at).toBeLessThan(2000);
    expect(webLinksIn(Array.from({ length: 500 }, (_, i) => `https://p${i}.example`).join("\n"))).toHaveLength(200);
  });
});

describe("parseOpenLinks", () => {
  const link = (url: unknown, title?: unknown) => ({ url, title });
  it("reads a title, links and the way back, and nothing else", () => {
    expect(parseOpenLinks({ title: " Trip\nplan ", links: [{ ...link("https://a.example/", "A"), html: "<b>" }], back: { view: "main", params: { noteId: "n_1" }, app: "dev.other" }, from: "dev.other" })).toEqual(
      { title: "Trip plan", links: [{ url: "https://a.example/", title: "A" }], left: 0, back: { view: "main", params: { noteId: "n_1" } } });
  });
  it("takes only web links a tab may open, each once", () => {
    const bad = ["javascript:alert(1)", "file:///etc/passwd", "mini://history", "https://u:p@a.example/", "https://a.example/\u0000", "https://a b.example", "not a link", 4, null, `https://a.example/${"x".repeat(9000)}`];
    expect(parseOpenLinks({ title: "T", links: [...bad.map((u) => link(u)), null, "https://z.example", link("https://b.example"), link("http://www.b.example/")] })?.links).toEqual([{ url: "https://b.example" }]);
    expect(parseOpenLinks({ title: "T", links: bad.map((u) => link(u)) })).toBeNull();
  });
  it("opens at most 20 and says how many were left out", () => {
    const got = parseOpenLinks({ title: "T", links: Array.from({ length: 25 }, (_, i) => link(`https://p${i}.example/`)) });
    expect(got?.links).toHaveLength(OPEN_LINKS_MAX);
    expect(got?.left).toBe(5);
  });
  it("cuts long titles by whole characters and drops a way back that is not one", () => {
    const got = parseOpenLinks({ title: "🌊".repeat(300), links: [link("https://a.example/", "é".repeat(900))], back: { view: "main", params: { big: "x".repeat(5000) } } });
    expect(Array.from(got?.title ?? "")).toHaveLength(120);
    expect(got?.title.endsWith("🌊…")).toBe(true);
    expect(got?.links[0]?.title).toHaveLength(200);
    expect(got).not.toHaveProperty("back");
  });
  it("answers null for anything that is not one, and never throws", () => {
    for (const v of [null, 1, "x", [], {}, { links: "x" }, { links: [] }, { links: {} }, { title: "T" }]) expect(parseOpenLinks(v)).toBeNull();
  });
});

describe("openLinks", () => {
  it("sends the intent with only its own fields", async () => {
    const send = vi.fn(async () => ({ ok: true, handler: "x" }));
    await openLinks({ intents: { send } as never }, { title: "Trip", links: [{ url: "https://a.example/", title: "A", extra: 1 } as never, { url: "https://b.example/" }], back: { view: "main", params: { noteId: "n_1" } } });
    expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "open.links", data: { title: "Trip", links: [{ url: "https://a.example/", title: "A" }, { url: "https://b.example/" }], back: { view: "main", params: { noteId: "n_1" } } } });
    expect(openLinksLabel(8)).toBe("Open 8 links together");
  });
});
