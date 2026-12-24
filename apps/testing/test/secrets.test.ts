// Nothing secret is ever written down: every shape a credential can come in goes through `scrub*` and is looked for afterwards.
import { describe, expect, it } from "vitest";
import { readCurl, writeCurl } from "../src/core/curl";
import { writeFile } from "../src/core/file";
import { newCollection, newReq } from "../src/core/request";
import { carriesSecret, scrubCollection, scrubSet, scrubText, scrubUrl, secretName, secretValue } from "../src/core/secrets";
import { type Collection, type Req, newId } from "../src/core/types";

const S = "hunter2-S3CRET";
const pair = (name: string, value: string) => ({ id: newId("p"), name, value });
const holds = (v: unknown) => JSON.stringify(v).includes(S);

describe("names that carry a secret", () => {
  it.each(["Authorization", "authorization", "Proxy-Authorization", "Cookie", "Set-Cookie", "X-Api-Key", "x-apikey", "apiKey", "api_key", "accessToken", "access_token", "csrfToken", "client_secret", "clientSecret", "Password", "user_password", "passwd", "pwd", "X-Auth", "X-Session-Id", "privateKey", "X-Signature", "sig", "OTP"])("%s", (n) => expect(secretName(n)).toBe(true));
  it.each(["Accept", "Content-Type", "author", "authored", "X-Request-Id", "page", "maxTokens", "max_tokens", "tokens", "token_type", "passed", "compass", "pinned", "keyboard", "signal", "sessions_open"])("not %s", (n) => expect(secretName(n)).toBe(false));
  it("leaves a place alone, with or without the word before it", () => {
    expect(carriesSecret("Authorization", "Bearer {{token}}")).toBe(false);
    expect(carriesSecret("Authorization", " {{token}} ")).toBe(false);
    expect(carriesSecret("Authorization", `Bearer ${S}`)).toBe(true);
    expect(carriesSecret("Authorization", `{{scheme}} ${S}`)).toBe(true);
  });
});

describe("texts", () => {
  it("knows keys by their look, whatever they are called", () => {
    for (const t of ["Bearer abcdef123456", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-_d", "ghp_abcdefghijklmnop1234", "sk-proj-abcdefghij1234567890", "xoxb-1234567890-abc", "AKIAABCDEFGHIJKLMNOP", "AIzaabcdefghijklmnopqrstuvwxyz0123456"]) {
      expect(scrubText(`note: ${t}.`)).not.toContain(t);
      expect(carriesSecret("X-Thing", t)).toBe(true);
    }
  });
  it("empties JSON fields, deep, numbers and lists too, and keeps everything else as it is written", () => {
    const text = `{\n  "user": "ada", "password": "${S}",\n  "login": {"token": "${S}", "page": 2},\n  "secrets": ["${S}", "${S}"], "apiKey": {"value": "${S}"}, "pin": 1234, "max_tokens": 50, "ref": "{{token}}", "secret": "{{token}}", "n": {{count}}\n}`;
    const out = scrubText(text);
    expect(out).not.toContain(S);
    expect(out).not.toContain("1234");
    expect(out).toContain('"user": "ada", "password": "",');
    expect(out).toContain('"max_tokens": 50, "ref": "{{token}}", "secret": "{{token}}", "n": {{count}}');
    expect(scrubText('{"a": "say \\"password\\": x", "b": [1, 2]}')).toBe('{"a": "say \\"password\\": x", "b": [1, 2]}');
  });
  it("does not trip over JSON that is not finished", () => {
    for (const t of ['{"password": "hunt', '{"password": "', '{"token"', '{"token":', "[", '{"password": 12', `{"a": {{`]) expect(() => scrubText(t)).not.toThrow();
    expect(scrubText('{"password": "hunt')).not.toContain("hunt");
  });
  it("empties form pairs and tags", () => {
    expect(scrubText(`grant=code&client_secret=${S}&page=2`)).toBe("grant=code&client_secret=&page=2");
    expect(scrubText(`<login><user>ada</user><password>${S}</password></login>`)).toBe("<login><user>ada</user><password></password></login>");
  });
});

describe("addresses", () => {
  it("takes out who signs in, secret pairs and a password still being typed", () => {
    expect(scrubUrl(`https://ada:${S}@api.example.com/a?b=1`)).toBe("https://api.example.com/a?b=1");
    expect(scrubUrl(`https://ada:${S}`)).toBe("https://ada");
    expect(scrubUrl(`https://api.example.com/a?api_key=${S}&b=1#access_token=${S}`)).toBe("https://api.example.com/a?api_key=&b=1#access_token=");
    for (const keep of ["http://localhost:3000/a", "https://{{host}}:{{port}}/x", "{{base}}/orders?token={{token}}", "http://[::1]:8080/", "api.example.com/a"]) expect(scrubUrl(keep)).toBe(keep);
  });
});

/** A request with a secret in every place one can be typed. */
function everywhere(): Req {
  return newReq({
    name: "Sign in", method: "POST", url: `https://ada:${S}@api.example.com/login?access_token=${S}`,
    headers: [pair("Authorization", `Bearer ${S}`), pair("Cookie", `sid=${S}`), pair("X-Api-Key", S), pair("X-CSRF-Token", S), { ...pair("X-Secret", S), off: true }],
    body: { kind: "json", text: `{"password": "${S}"}`, fields: [pair("client_secret", S)] }, signIn: { as: "basic", name: "", user: "ada", secret: S },
    checks: [{ id: "k1", on: "body", op: "is", path: ["token"], at: "$.token", kind: "text", value: S }, { id: "k2", on: "header", op: "contains", name: "Set-Cookie", value: S }],
  });
}
const all = (): Collection => newCollection("Login", [everywhere()]);

describe("what is saved, exported and copied", () => {
  it("saves nothing secret, and marks where something was", () => {
    const c = scrubCollection(all()), r = c.requests[0] as Req;
    expect(holds(c)).toBe(false);
    expect(r.headers.map((h) => [h.name, h.value, h.lost])).toEqual([["Authorization", "", true], ["Cookie", "", true], ["X-Api-Key", "", true], ["X-CSRF-Token", "", true], ["X-Secret", "", true]]);
    expect(r.signIn).toEqual({ as: "basic", name: "", user: "ada", secret: "", lost: true });
    expect(r.body.lost).toBe(true);
    expect(r.checks.every((k) => k.lost)).toBe(true);
  });
  it("exports nothing secret and says what was left out", () => {
    const f = writeFile(all(), { id: "s", name: "Test", values: [{ id: "n", name: "token", value: S }] });
    expect(f.text).not.toContain(S);
    expect(f.left).toContain("The value of Authorization in Sign in");
    expect(f.left).toContain("The password for Sign in");
    expect(f.left).toContain("A password or key in the body of Sign in");
    expect(f.left).toContain("A password or key in the address of Sign in");
  });
  it("copies nothing secret as curl, and names each gap", () => {
    const text = writeCurl(everywhere(), () => undefined);
    expect(text).not.toContain(S);
    expect(text).toContain('-H "X-Api-Key: $X_API_KEY"');
    expect(text).toContain('-u "ada:$PASSWORD"');
    expect(text).toContain("access_token=$ACCESS_TOKEN");
    const named = writeCurl(newReq({ url: "https://a.test/{{id}}?q={{term}}", headers: [pair("Authorization", "Bearer {{token}}")] }), (n) => ({ token: S, id: "7" })[n]);
    expect(named).not.toContain(S);
    expect(named).toContain('"https://a.test/7?q=$TERM"');
    expect(named).toContain('"Authorization: Bearer $TOKEN"');
  });
  it("keeps secret values in memory only", () => {
    const s = scrubSet({ id: "s", name: "Live", values: [{ id: "a", name: "token", value: S }, { id: "b", name: "base", value: "https://api.example.com" }, { id: "c", name: "db", value: `postgres://ada:${S}@db/x` }] });
    expect(s.values).toEqual([{ id: "a", name: "token", value: "", lost: true }, { id: "b", name: "base", value: "https://api.example.com" }, { id: "c", name: "db", value: "", lost: true }]);
    expect(secretValue("base", "https://api.example.com")).toBe(false);
  });
  it("holds nothing of a pasted command either, whichever way it carries its secret", () => {
    for (const cmd of [`curl -u ada:${S} https://a.test`, `curl https://ada:${S}@a.test`, `curl a.test -H 'Authorization: Bearer ${S}'`, `curl a.test -H 'authorization: ${S}' -H 'Cookie: a=${S}'`, `curl a.test --oauth2-bearer ${S}`, `curl a.test -b 'sid=${S}'`, `curl a.test -d 'password=${S}'`, `curl a.test --json '{"secret":"${S}"}'`, `curl 'a.test?token=${S}'`]) {
      const r = readCurl(cmd);
      if (!r.ok) throw new Error(r.error);
      const c = newCollection("x", [r.req]);
      expect(holds(scrubCollection(c)), cmd).toBe(false);
      expect(writeFile(c).text, cmd).not.toContain(S);
      expect(writeCurl(r.req, () => undefined), cmd).not.toContain(S);
      expect(r.notes.join(" "), cmd).not.toContain(S);
    }
  });
});
