import { describe, expect, it } from "vitest";
import { Mixed, type Readable, foldText, isLong, keyLabel, maskSecrets, oneLine, readable, secretKey } from "../src/readable";

const row = (n: Readable, key: string) => {
  if (n.kind !== "rows") throw new Error(`not rows: ${n.kind}`);
  const r = n.rows.find((x) => x.key === key);
  if (!r) throw new Error(`no row ${key}`);
  return r;
};

describe("field names", () => {
  it("reads camel case, snake case, ids and addresses as words", () => {
    expect(["tabId", "created_at", "URL", "itemIDs", "HTMLText", "x"].map(keyLabel)).toEqual(["Tab ID", "Created at", "URL", "Item IDs", "HTML text".replace("HTML", "Html"), "X"]);
  });
  it("knows a secret by its name, and not a word that only looks like one", () => {
    for (const k of ["password", "apiKey", "API_KEY", "accessToken", "authtoken", "client_secret", "Authorization", "setCookie", "sessionId", "recoveryPhrase", "pin", "one_time_code", "privateKey"]) expect(secretKey(k), k).toBe(true);
    for (const k of ["author", "pinned", "key", "shortcutKey", "tabId", "text", "authority", "zipCode", "spinner"]) expect(secretKey(k), k).toBe(false);
  });
});

describe("secrets", () => {
  it("hides the value of a secret field at any depth, but not a count or a yes or no", () => {
    const n = readable({ user: { name: "Ada", password: "hunter2" }, tokens: 1200, pin: 4321, hasPassword: true, list: [{ api_key: "abc" }] });
    expect(JSON.stringify(n)).not.toMatch(/hunter2|4321|"abc"/);
    expect(row(n, "tokens").node).toEqual({ kind: "text", text: "1200" });
    expect(row(n, "hasPassword").node).toEqual({ kind: "text", text: "Yes" });
    expect(row(n, "pin").node).toEqual({ kind: "hidden" });
    expect(readable({ password: new Mixed([{ text: "hunter2" }, { from: 1 }]) })).toMatchObject({ rows: [{ node: { kind: "hidden" } }] });
  });
  it("hides secrets inside a text, and leaves ordinary words alone", () => {
    const secret = ["sk-proj-abcdefghijklmnop1234", "ghp_abcdefghijklmnopqrstuvwxyz0123", "AKIAIOSFODNN7EXAMPLE", "eyJhbGciOiJI.eyJzdWIiOiIx.abc-def"];
    for (const s of secret) expect(maskSecrets(`before ${s} after`), s).toBe("before (hidden) after");
    expect(maskSecrets("export API_KEY=abc123def456")).toBe("export API_KEY=(hidden)");
    expect(maskSecrets('{"token": "a b c", "name":"x"}')).toBe('{"token": (hidden), "name":"x"}');
    expect(maskSecrets("https://a.example/x?token=abc123&page=2")).toBe("https://a.example/x?token=(hidden)&page=2");
    expect(maskSecrets("https://me:pw@a.example/")).toBe("https://me:(hidden)@a.example/");
    expect(maskSecrets("Authorization: Bearer abcdefghijklmnop")).toBe("Authorization: Bearer (hidden)");
    expect(maskSecrets("-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----")).toBe("(hidden)");
    for (const s of ["The secret: be kind", "Token of thanks", "Reset your password today", "https://a.example/?page=2"]) expect(maskSecrets(s)).toBe(s);
  });
});

describe("values", () => {
  it("handles nothing, empties, cycles, numbers and times", () => {
    for (const v of [undefined, null, "", "  ", [], {}, () => 1]) expect(readable(v)).toEqual({ kind: "nothing" });
    expect(readable(0)).toEqual({ kind: "text", text: "0" });
    expect(row(readable({ createdAt: 1_700_000_000_000 }), "createdAt").node).toEqual({ kind: "time", at: 1_700_000_000_000 });
    expect(row(readable({ createdAt: 1_700_000_000_000 }, { exact: true }), "createdAt").node).toEqual({ kind: "text", text: "1700000000000" });
    expect(row(readable({ port: 1_700_000_000_000 }), "port").node.kind).toBe("text"); // the name does not say it is a time
    const loop: Record<string, unknown> = {}; loop.self = loop;
    expect(() => readable(loop)).not.toThrow();
  });
  it("shows a picture's data by its size, folds long text, keeps ids quiet, and cuts a very long list", () => {
    expect(readable(`data:image/png;base64,${"A".repeat(4096)}`)).toEqual({ kind: "text", text: "A picture, about 3 KB" });
    const long = "word ".repeat(100);
    expect(readable(long)).toMatchObject({ long: true });
    expect(isLong("a\nb\nc\nd\ne\nf")).toBe(true);
    expect(foldText(long).length).toBeLessThan(250);
    expect(foldText(long).endsWith("word…")).toBe(true);
    expect(row(readable({ tabId: "t1", name: "A" }), "tabId").muted).toBe(true);
    const n = readable(Array.from({ length: 130 }, (_, i) => i));
    expect(n.kind === "list" && [n.items.length, n.more]).toEqual([100, 30]);
  });
  it("names a list's items by their title and keeps the rest as fields", () => {
    const n = readable([{ id: "n1", title: "Plan\n week" }, "plain", { title: "Only" }]);
    if (n.kind !== "list") throw new Error("not a list");
    expect(n.items.map((i) => [i.title, i.node.kind])).toEqual([["Plan week", "rows"], [undefined, "text"], ["Only", "nothing"]]);
  });
  it("says a value in one line", () => {
    expect([oneLine("a\n b"), oneLine([1, 2]), oneLine([1]), oneLine(null), oneLine({ title: "T" }), oneLine({ a: 1 }), oneLine("x".repeat(90)).length, oneLine("hunter2", 80, "password")])
      .toEqual(["a b", "2 items", "1 item", "nothing", "T", "details", 80, "(hidden)"]);
  });
  it("hides a value whose name is kept beside it, as headers and environment variables are", () => {
    const secret = [{ name: "Authorization", value: "zebra9" }, { key: "API_TOKEN", value: "zebra9" }];
    expect(JSON.stringify(readable(secret))).not.toContain("zebra9");
    expect(readable(secret[1])).toMatchObject({ rows: [{ key: "key" }, { key: "value", node: { kind: "hidden" } }] });
    expect(JSON.stringify(readable([{ name: "Colour", value: "red" }]))).toContain("red");
    expect(maskSecrets("DB_PASSWORD=correcthorse")).toBe("DB_PASSWORD=(hidden)");
  });
  it("masks a long, awkward text without holding up the window", () => {
    const t = performance.now();
    for (const s of ["a-", "sk-", "sk-a-", "password-", "&a", "'a", "token "]) maskSecrets(s.repeat(Math.floor(20_000 / s.length)));
    expect(performance.now() - t).toBeLessThan(400); // several seconds when a repeat starts again at every letter
  });
});
