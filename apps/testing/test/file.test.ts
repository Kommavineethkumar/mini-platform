import { describe, expect, it } from "vitest";
import { fileName, holdsSecrets, readFile, writeFile } from "../src/core/file";
import { practiceSet } from "../src/core/practice";
import { newCollection, newReq } from "../src/core/request";

const open = (v: unknown) => { const r = readFile(typeof v === "string" ? v : JSON.stringify(v)); if (!r.ok) throw new Error(r.error); return r.opened; };
/** Everything but the ids, which are new each time. */
const bare = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === "id" ? undefined : x)));

describe("a collection as a file", () => {
  it("comes back the same", () => {
    const c = { ...practiceSet(), stopOnFail: true };
    c.requests.push(newReq({ name: "Form", method: "POST", url: "https://a.test?x=1", headers: [{ id: "h", name: "Accept", value: "*/*", off: true }], body: { kind: "form", text: "", fields: [{ id: "f", name: "a", value: "b" }] }, options: { follow: false, ownCertificate: true, timeoutMs: 5000 } }));
    const f = writeFile(c, { id: "s", name: "Test", values: [{ id: "n", name: "unused", value: "1" }] }), o = open(f.text);
    expect(bare(o.collection)).toEqual(bare(c));
    expect(o.values).toEqual([]);
    expect(f.left).toEqual([]);
    expect(f.name).toBe("Tea shop.tests.json");
    expect(f.text).toContain('"says": "status is “ready”"');
  });
  it("takes the values it names along, and marks a key that stays in Vault", () => {
    const c = newCollection("Orders", [newReq({ name: "One", url: "{{base}}/orders", signIn: { as: "bearer", name: "", user: "", secret: "", item: { id: "vault-1", label: "Live key" } } })]);
    const f = writeFile(c, { id: "s", name: "Test", values: [{ id: "a", name: "base", value: "https://a.test" }, { id: "b", name: "other", value: "2" }] });
    expect(f.text).not.toMatch(/vault-1|Live key|other/);
    expect(f.left).toEqual(["The Vault key for One"]);
    const o = open(f.text);
    expect(o.values).toMatchObject([{ name: "base", value: "https://a.test" }]);
    expect(o.collection.requests[0]?.signIn).toMatchObject({ as: "bearer", lost: true, secret: "" });
  });
  it("makes a name every system takes", () => { expect([fileName('A/B: "c"'), fileName("..."), fileName("")]).toEqual(["A B c.tests.json", "Collection.tests.json", "Collection.tests.json"]); });
});

describe("opening a file", () => {
  it("refuses what it does not know, in words", () => {
    for (const [t, says] of [["{", "not JSON"], ["[]", "not a collection"], ['{"format":"mini.tests","version":2}', "newer Mini"], ['{"info":{"schema":"https://schema.getpostman.com/json/collection/v1.0.0/"}}', "old format"]] as const) {
      const r = readFile(t);
      expect(r.ok ? "" : r.error).toContain(says);
    }
  });
  it("trusts nothing inside", () => {
    const o = open({ format: "mini.tests", version: 1, name: "x\u202e\n".repeat(200), requests: [{ name: 5, method: "DROP", address: ["x"], headers: "no", checks: [{ on: "body", op: "eval", path: ["a"] }, { on: "constructor", op: "is" }, { on: "body", op: "is", path: ["a", { b: 1 }, -1], value: { x: 1 } }], keep: [{ name: "a", path: [] }], timeoutMs: -4, signIn: { as: "root", item: { id: "stolen" } } }, null, 7] });
    const [r] = o.collection.requests;
    expect(o.collection.name.length).toBeLessThanOrEqual(120);
    expect(o.collection.name).not.toMatch(/[\n\u202e]/);
    expect(r).toMatchObject({ name: "5", method: "GET", url: "", headers: [], keeps: [], signIn: { as: "none" }, options: { timeoutMs: 30_000 } });
    expect(r?.checks).toMatchObject([{ on: "body", op: "is", path: ["a"], value: "" }]);
    expect(JSON.stringify(o)).not.toContain("stolen");
  });
  it("points out secrets that came in the file", () => {
    expect(holdsSecrets(open({ format: "mini.tests", version: 1, name: "a", requests: [{ address: "https://a.test", headers: [{ name: "Authorization", value: "Bearer abcdefgh" }] }] }))).toBe(true);
    expect(holdsSecrets(open(writeFile(practiceSet()).text))).toBe(false);
  });
  it("opens a Postman collection", () => {
    const o = open({
      info: { name: "Shop", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" }, auth: { type: "bearer", bearer: [{ key: "token", value: "{{token}}" }] },
      variable: [{ key: "base", value: "https://a.test" }],
      item: [{ name: "Orders", item: [
        { name: "List", event: [{ listen: "test", script: { exec: ["pm.test('x')"] } }], request: { method: "GET", header: [{ key: "Accept", value: "*/*" }, { key: "X", value: "1", disabled: true }], url: { raw: "{{base}}/orders/:id?page=1", variable: [{ key: "id", value: "7" }] } } },
        { name: "Create", request: { method: "POST", auth: { type: "noauth" }, url: "{{base}}/orders", body: { mode: "raw", raw: '{"a":1}', options: { raw: { language: "json" } } } } },
      ] }, { name: "Up", request: { method: "POST", url: "https://a.test/up", body: { mode: "formdata", formdata: [] } } }],
    });
    expect(o.from).toBe("postman");
    expect(o.collection.requests.map((r) => [r.name, r.method, r.url, r.signIn.as])).toEqual([["Orders / List", "GET", "{{base}}/orders/7?page=1", "bearer"], ["Orders / Create", "POST", "{{base}}/orders", "none"], ["Up", "POST", "https://a.test/up", "bearer"]]);
    expect(o.collection.requests[0]?.headers.map((h) => [h.name, !!h.off])).toEqual([["Accept", false], ["X", true]]);
    expect(o.collection.requests[1]?.body).toMatchObject({ kind: "json", text: '{"a":1}' });
    expect(o.values).toMatchObject([{ name: "base", value: "https://a.test" }]);
    expect(o.notes).toHaveLength(2);
  });
});
