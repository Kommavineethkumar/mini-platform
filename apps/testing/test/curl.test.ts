import { describe, expect, it } from "vitest";
import { looksLikeCurl, readCurl, shellWords, writeCurl } from "../src/core/curl";
import { newReq } from "../src/core/request";
import type { Req } from "../src/core/types";

const read = (s: string) => { const r = readCurl(s); if (!r.ok) throw new Error(r.error); return r; };
const pairs = (r: Req) => r.headers.map((h) => [h.name, h.value]);

describe("words of a command", () => {
  it("splits as a shell does", () => {
    expect(shellWords(`a 'b c' "d \\"e\\" $" f\\ g ''`).words).toEqual(["a", "b c", 'd "e" $', "f g", ""]);
    expect(shellWords("a \\\n  b \\\r\n c").words).toEqual(["a", "b", "c"]);
    expect(shellWords(`'it'\\''s'`).words).toEqual(["it's"]);
    expect(shellWords(String.raw`$'a\nb\x41\u00e9\'c\\'`).words).toEqual(["a\nbAé'c\\"]);
    expect(shellWords(`"$TOKEN" $\{HOST}/x '$NO'`).words).toEqual(["{{TOKEN}}", "{{HOST}}/x", "$NO"]);
    expect(shellWords("a b | jq .").words).toEqual(["a", "b"]);
    expect(shellWords("a 'b").open).toBe(true);
  });
});

describe("reading curl", () => {
  it("knows one when it sees one", () => {
    expect(looksLikeCurl("  $ curl https://a.test")).toBe(true);
    expect(looksLikeCurl("curl")).toBe(true);
    expect(looksLikeCurl("curly.example.com")).toBe(false);
    expect(looksLikeCurl("https://curl.se")).toBe(false);
  });
  it("reads what a browser copies", () => {
    const { req, notes } = read(`curl 'https://api.example.com/orders?page=2' \\
  -H 'accept: application/json' \\
  -H 'content-type: application/json' \\
  -H 'authorization: Bearer abc.def' \\
  --data-raw $'{"name":"Ada\\'s","n":1}' \\
  --compressed --insecure`);
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://api.example.com/orders?page=2");
    expect(pairs(req)).toEqual([["accept", "application/json"]]);
    expect(req.signIn).toMatchObject({ as: "bearer", secret: "abc.def" });
    expect(req.body).toMatchObject({ kind: "json", text: `{"name":"Ada's","n":1}` });
    expect(req.options.ownCertificate).toBe(true);
    expect(notes).toEqual([]);
  });
  it("reads what a browser copies for cmd.exe", () => {
    const { req } = read(`curl ^"https://api.example.com/a?b=1^&c=2^" ^\r\n  -H ^"accept: */*^" ^\r\n  --data-raw ^"^{^\\^"a^\\^":1^}^"`);
    expect(req.url).toBe("https://api.example.com/a?b=1&c=2");
    expect(pairs(req)).toEqual([["accept", "*/*"]]);
    expect(req.body).toMatchObject({ kind: "json", text: '{"a":1}' });
  });
  it("takes flags glued, joined and spelled out", () => {
    const { req } = read(`curl -sSkXPUT -Haccept:text/plain --header=X-A:1 --request PATCH --url localhost:3000/a -m 2.5`);
    expect(req.method).toBe("PATCH");
    expect(req.url).toBe("http://localhost:3000/a");
    expect(pairs(req)).toEqual([["accept", "text/plain"], ["X-A", "1"]]);
    expect(req.options).toEqual({ follow: true, ownCertificate: true, timeoutMs: 2500 });
  });
  it("joins data as a form, encodes it when asked, and puts it in the address with -G", () => {
    const form = read(`curl a.test -d a=1 -d 'b=x%20y' --data-urlencode 'c=p&q'`).req;
    expect(form.body.kind).toBe("form");
    expect(form.body.fields.map((f) => [f.name, f.value])).toEqual([["a", "1"], ["b", "x y"], ["c", "p&q"]]);
    const get = read(`curl -G a.test/s -d q=tea --data-urlencode 'x=a b'`).req;
    expect([get.method, get.url, get.body.kind]).toEqual(["GET", "https://a.test/s?q=tea&x=a%20b", "none"]);
  });
  it("sets the two headers of --json, reads -u, -I, -A, -e and -b", () => {
    const j = read(`curl a.test --json '{"a":1}'`).req;
    expect([j.method, j.body.kind, pairs(j)]).toEqual(["POST", "json", [["Accept", "application/json"]]]);
    const r = read(`curl -I -u 'ada:p:w' -A me -e https://x.test -b 'a=1; b=2' a.test`).req;
    expect(r.method).toBe("HEAD");
    expect(r.signIn).toMatchObject({ as: "basic", user: "ada", secret: "p:w" });
    expect(pairs(r)).toEqual([["User-Agent", "me"], ["Referer", "https://x.test"], ["Cookie", "a=1; b=2"]]);
  });
  it("makes a value of a shell variable, and a key header the sign-in", () => {
    const { req } = read('curl "https://$HOST/a" -H "X-Api-Key: abc123" -H "Authorization: Bearer $TOKEN"');
    expect(req.url).toBe("https://{{HOST}}/a");
    expect(req.signIn).toMatchObject({ as: "header", name: "X-Api-Key", secret: "abc123" });
    expect(pairs(req)).toEqual([["Authorization", "Bearer {{TOKEN}}"]]);
  });
  it("says what it cannot carry over, plainly", () => {
    expect(read("curl a.test -F file=@a.png").notes).toEqual(["This command sends a form with files, which Tests cannot send yet. The rest is here."]);
    expect(read("curl a.test -d @body.json").notes[0]).toContain("in a file");
    expect(read("curl a.test --proxy http://p").notes).toEqual(["Left out: --proxy"]);
    expect(read("curl a.test --digest -u a:b").notes[0]).toContain("digest");
    expect(read("curl a.test -X PURGE").notes[0]).toContain("PURGE");
    expect(read("curl a.test b.test").notes[0]).toContain("more than one address");
    expect(read("curl 'a.test").notes[0]).toContain("not closed");
    expect(readCurl("curl -s")).toEqual({ ok: false, error: "There is no address in that command." });
    expect(readCurl("wget a.test").ok).toBe(false);
  });
  it("keeps the whole of a form with a # in it", () => {
    const { body } = read("curl a.test -d 'color=#ff0000&size=2'").req;
    expect(body.fields.map((f) => [f.name, f.value])).toEqual([["color", "#ff0000"], ["size", "2"]]);
  });
  it("never throws on noise", () => {
    for (const s of ["curl", "curl -", "curl --", "curl -X", "curl -H", "curl \\", "curl $'", 'curl "', "curl ${", "curl -d", "curl \u0000 a", "curl 'http://[::1'"]) expect(() => readCurl(s)).not.toThrow();
  });
});

describe("writing curl", () => {
  it("round-trips a request", () => {
    const from = newReq({ method: "PUT", url: "https://api.example.com/a?b=1&c=x%20y", headers: [{ id: "h", name: "X-Name", value: "it's" }], body: { kind: "json", text: '{"a": "it\'s $5"}', fields: [] } });
    const text = writeCurl(from, () => undefined), back = read(text).req;
    expect(text).toContain("-X PUT");
    expect([back.method, back.url, pairs(back), back.body.text]).toEqual(["PUT", from.url, [["X-Name", "it's"]], from.body.text]);
  });
  it("puts the values in, and leaves a name where there is none", () => {
    const r = newReq({ url: "{{base}}/orders/{{id}}" });
    expect(writeCurl(r, (n) => ({ base: "https://a.test" })[n])).toBe('curl "https://a.test/orders/$ID" \\\n  -L');
  });
  it("shows a Vault key as a gap in every way it can be sent", () => {
    const item = { id: "v1", label: "Live key" };
    const w = (as: "bearer" | "basic" | "header" | "query", name = "") => writeCurl(newReq({ url: "https://a.test/x", signIn: { as, name, user: "", secret: "", item } }), () => undefined);
    expect(w("bearer")).toContain('-H "Authorization: Bearer $TOKEN"');
    expect(w("basic")).toContain('-u "$USER:$PASSWORD"');
    expect(w("header", "X-Key")).toContain('-H "X-Key: $X_KEY"');
    expect(w("query", "key")).toContain('"https://a.test/x?key=$KEY"');
    expect(w("bearer")).not.toContain("Live key");
  });
});
