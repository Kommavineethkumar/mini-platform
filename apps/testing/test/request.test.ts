import { describe, expect, it } from "vitest";
import { nameFor, readQuery, takeSignIn, withScheme, writeQuery } from "../src/core/address";
import { base64, build, newReq } from "../src/core/request";
import type { Req } from "../src/core/types";
import { fill, lookIn, namesIn, namesOf } from "../src/core/values";

const look = (v: Record<string, string>) => (n: string) => v[n];
const wire = (r: Req, v: Record<string, string> = {}) => { const b = build(r, look(v)); if (!b.ok) throw new Error(JSON.stringify(b)); return b.wire; };
const h = (name: string, value: string, more = {}) => ({ id: name, name, value, ...more });

describe("addresses", () => {
  it("adds the scheme a developer would mean", () => {
    expect(withScheme("api.example.com/a")).toBe("https://api.example.com/a");
    for (const l of ["localhost:3000", "127.0.0.1", "192.168.1.4:80/x", "10.0.0.2", "172.20.1.1", "nas.local", "[::1]:8080"]) expect(withScheme(l)).toBe(`http://${l}`);
    expect(withScheme("172.40.1.1")).toBe("https://172.40.1.1");
    expect(withScheme("{{base}}/x")).toBe("{{base}}/x");
  });
  it("reads and writes the pairs after ?, places and all", () => {
    const url = "https://a.test/s?q=a%20b&x={{id}}&flag#top";
    expect(readQuery(url).map((p) => [p.name, p.value])).toEqual([["q", "a b"], ["x", "{{id}}"], ["flag", ""]]);
    expect(writeQuery(url, [{ name: "q", value: "1&2" }, { name: "x", value: "{{id}}" }])).toBe("https://a.test/s?q=1%262&x={{id}}#top");
    expect(writeQuery(url, [])).toBe("https://a.test/s#top");
  });
  it("names a request by its path", () => {
    expect([nameFor("https://a.test/orders/{{id}}?x=1"), nameFor("a.test"), nameFor("")]).toEqual(["/orders/{{id}}", "a.test", "New request"]);
  });
  it("takes a sign-in out of an address, and leaves an @ in a path", () => {
    expect(takeSignIn("https://ada:p%40w@a.test/x")).toEqual({ url: "https://a.test/x", user: "ada", secret: "p@w" });
    expect(takeSignIn("https://a.test/@ada")).toBeNull();
  });
});

describe("values", () => {
  it("finds names and fills them", () => {
    expect(namesIn("{{ a }}/{{b}}/{{a}}/{{}}")).toEqual(["a", "b"]);
    const missing: string[] = [];
    expect(fill("{{a}}-{{b}}-{{c}}", look({ a: "1", c: "" }), missing)).toBe("1-{{b}}-{{c}}");
    expect(missing).toEqual(["b", "c"]);
  });
  it("prefers what was just kept, and never reads what is on every object", () => {
    const l = lookIn({ id: "s", name: "", values: [{ id: "1", name: "id", value: "old" }] }, { id: "new" });
    expect([l("id"), l("constructor"), l("toString")]).toEqual(["new", undefined, undefined]);
  });
  it("lists only names that would be sent", () => {
    expect(namesOf(newReq({ url: "{{a}}", headers: [h("x", "{{b}}", { off: true })], body: { kind: "none", text: "{{c}}", fields: [] } }))).toEqual(["a"]);
  });
});

describe("the request that is sent", () => {
  it("puts values in by where they stand", () => {
    const r = newReq({ method: "POST", url: "{{base}}/a/{{id}}?q={{term}}", body: { kind: "json", text: '{"name": "{{name}}", "n": {{n}}}', fields: [] } });
    const w = wire(r, { base: "localhost:80", id: "7", term: "a&b", name: 'say "hi"\n', n: "3" });
    expect(w.url).toBe("http://localhost:80/a/7?q=a%26b");
    expect(JSON.parse(w.body ?? "")).toEqual({ name: 'say "hi"\n', n: 3 });
    expect(w.headers).toEqual({ "Content-Type": "application/json" });
  });
  it("names what is missing and sends nothing", () => {
    const b = build(newReq({ url: "a.test/{{id}}", headers: [h("Authorization", "Bearer {{token}}"), h("X-Api-Key", "", { lost: true })] }), look({}));
    expect(b).toEqual({ ok: false, missing: ["id", "token"], lost: ["X-Api-Key"] });
  });
  it("signs in", () => {
    const s = (over: object) => newReq({ url: "https://a.test/x", signIn: { as: "none", name: "", user: "", secret: "", ...over } });
    expect(wire(s({ as: "bearer", secret: "t" })).headers).toEqual({ Authorization: "Bearer t" });
    expect(wire(s({ as: "basic", user: "ada", secret: "pä" })).headers).toEqual({ Authorization: `Basic ${Buffer.from("ada:pä").toString("base64")}` });
    expect(wire(s({ as: "header", name: "X-Key", secret: "k" })).headers).toEqual({ "X-Key": "k" });
    expect(wire(s({ as: "query", name: "key", secret: "a&b" })).url).toBe("https://a.test/x?key=a%26b");
    expect(wire(s({ as: "header", name: "X-Key", item: { id: "v1", label: "Live" } }))).toMatchObject({ headers: {}, attach: { itemId: "v1", as: "header", name: "X-Key" } });
    expect(wire(s({ as: "bearer", item: { id: "v1", label: "Live" }, secret: "never" }))).toMatchObject({ headers: {}, attach: { itemId: "v1", as: "bearer" } });
    expect(build(s({ as: "bearer", lost: true }), look({}))).toMatchObject({ ok: false, lost: ["the token"] });
  });
  it("sends a form, leaves out what is switched off, and only asks for more when it is asked to", () => {
    const r = newReq({ method: "POST", url: "https://a.test", headers: [h("A", "1"), h("a", "2"), h("B", "3", { off: true })], body: { kind: "form", text: "", fields: [h("x y", "1&2"), h("z", "", { off: true })] } });
    expect(wire(r)).toEqual({ method: "POST", url: "https://a.test", headers: { A: "1, 2", "Content-Type": "application/x-www-form-urlencoded" }, body: "x%20y=1%262" });
    expect(wire(newReq({ url: "https://a.test", options: { follow: false, ownCertificate: true, timeoutMs: 5000 } }))).toMatchObject({ followRedirects: false, ownCertificate: true, timeoutMs: 5000 });
  });
  it("keeps the address whole around a value with a # in it", () => {
    const to = (url: string, v: string) => wire(newReq({ url }), { v }).url;
    expect(to("https://a.test/{{v}}/info?x=1", "C#")).toBe("https://a.test/C%23/info?x=1");
    expect(to("https://a.test/i?x={{v}}&y=1", "C#")).toBe("https://a.test/i?x=C%23&y=1");
    expect(to("{{v}}", "https://a.test/page#top")).toBe("https://a.test/page");
  });
  it("says in words why an address or a header cannot be sent", () => {
    expect(build(newReq(), look({}))).toMatchObject({ problem: "Type an address first." });
    expect(build(newReq({ url: "ftp://a.test" }), look({}))).toMatchObject({ problem: "Only http and https addresses can be tested here." });
    expect(build(newReq({ url: "https:///x" }), look({}))).toMatchObject({ ok: false });
    expect(build(newReq({ url: "a.test", headers: [h("Bad Name", "1")] }), look({}))).toMatchObject({ problem: expect.stringContaining("Bad Name") });
    expect(build(newReq({ url: "a.test", headers: [h("X", "a\nb")] }), look({}))).toMatchObject({ problem: expect.stringContaining("line break") });
  });
  it("writes base64 as everyone does", () => { for (const t of ["", "a", "ab", "abc", "é€😀"]) expect(base64(t)).toBe(Buffer.from(t).toString("base64")); });
});
