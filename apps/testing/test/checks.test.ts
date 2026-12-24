import { describe, expect, it } from "vitest";
import { evaluate, gotLine, limitFor, offersFor, sentence, statusCheck, subjectFor, timeCheck, withOp, withValue } from "../src/core/checks";
import { getAt, parseJson, placeOf, plainOf, rawAt, sayPlace } from "../src/core/json";
import { formatJsonPath } from "@mini/kit";
import type { Answer, Check, Path } from "../src/core/types";

const TEXT = '{"user": {"name": "Ada", "id": 12345678901234567891, "ok": true, "none": null}, "items": [{"id": 1}, {"id": 2}], "a b": {"c": "x"}, "empty": [], "token": "s3", "price": 1.50}';
const answer = (over: Partial<Answer> = {}): Answer => ({ status: 200, url: "https://a.test", headers: { "content-type": "application/json", "set-cookie": "sid=abc" }, text: TEXT, ms: 84, size: 10, redirects: [], ...over });
const at = (...path: Path): Pick<Check, "id" | "on" | "path" | "at"> => ({ id: "k", on: "body", path, at: placeOf(path) });
const run = (c: Check, a = answer()) => evaluate(c, subjectFor(a));

describe("places in an answer", () => {
  it("reads a value and the text it is written as", () => {
    const v = parseJson(TEXT)?.value;
    for (const [path, raw] of [[["user", "name"], '"Ada"'], [["user", "id"], "12345678901234567891"], [["items", 1, "id"], "2"], [["a b", "c"], '"x"'], [["price"], "1.50"], [["items", 0], '{"id": 1}'], [[], TEXT]] as [Path, string][]) {
      expect(rawAt(TEXT, path)).toBe(raw);
      expect(getAt(v, path)).toEqual(JSON.parse(raw));
    }
    for (const path of [["nope"], ["user", "name", "x"], ["items", 9], ["items", "id"], ["user", "constructor"]] as Path[]) { expect(getAt(v, path)).toBeUndefined(); expect(rawAt(TEXT, path)).toBeUndefined(); }
    expect(rawAt('{"a":1,"a":{"b":[1,"]}"]}}', ["a", "b", 1])).toBe('"]}"');
  });
  it("names a place letter for letter as the kit's JSON view does", () => {
    for (const path of [[], ["items", 0, "id"], ["a b"], ["$id"], ["é"], ["_x9"], ["9x"], ["a\"b", "c.d"], ["x\n"]] as Path[]) expect(placeOf(path)).toBe(formatJsonPath(path));
  });
  it("says a place for people and for the view", () => {
    expect(sayPlace(["items", 0, "id"])).toBe("items[0].id");
    expect(sayPlace(["a b", "c"])).toBe("[“a b”].c");
    expect(placeOf(["items", 0, "a b"])).toBe('$.items[0]["a b"]');
    expect(sayPlace([])).toBe("the answer");
    expect([plainOf('"x"'), plainOf("1.50"), plainOf("[1]")]).toEqual(["x", "1.50", "[1]"]);
  });
});

describe("checks", () => {
  it("read as sentences and hold an answer to them", () => {
    const cases: [Check, string, boolean, string?][] = [
      [statusCheck(200), "Status is 200", true],
      [{ ...statusCheck(200), value: "201" }, "Status is 201", false, "expected 201, got 200"],
      [{ id: "k", on: "status", op: "success", value: "" }, "Status is a success", true],
      [timeCheck(84), "Answers within 200 ms", true],
      [{ ...timeCheck(1), value: "50" }, "Answers within 50 ms", false, "expected an answer within 50 ms, got 84 ms"],
      [{ ...at("user", "name"), op: "is", kind: "text", value: "Ada" }, "user.name is “Ada”", true],
      [{ ...at("user", "name"), op: "is", kind: "text", value: "Bob" }, "user.name is “Bob”", false, "expected “Bob”, got “Ada”"],
      [{ ...at("user", "id"), op: "is", kind: "number", value: "12345678901234567890" }, "user.id is 12345678901234567890", false, "expected 12345678901234567890, got 12345678901234567891"],
      [{ ...at("user", "id"), op: "is", kind: "number", value: "12345678901234567891" }, "user.id is 12345678901234567891", true],
      [{ ...at("price"), op: "is", kind: "number", value: "1.5" }, "price is 1.5", true],
      [{ ...at("user", "ok"), op: "is", kind: "flag", value: "false" }, "user.ok is false", false, "expected false, got true"],
      [{ ...at("user", "none"), op: "is", kind: "nothing", value: "null" }, "user.none is null", true],
      [{ ...at("user", "name"), op: "contains", value: "da" }, "user.name contains “da”", true],
      [{ ...at("user", "id"), op: "type", value: "text" }, "user.id is any text", false, "expected text, got a number"],
      [{ ...at("items"), op: "atLeast", value: "3" }, "items has at least 3 entries", false, "expected at least 3 entries, got 2 entries"],
      [{ ...at("empty"), op: "is", kind: "json", value: "[]" }, "empty is []", true],
      [{ ...at("items", 0), op: "is", kind: "json", value: '{"id":1}' }, 'items[0] is {"id":1}', true],
      [{ ...at("nope"), op: "exists", value: "" }, "nope is there", false, "expected it to be there, got nothing there"],
      [{ ...at("nope"), op: "missing", value: "" }, "nope is not there", true],
      [{ id: "k", on: "header", op: "contains", name: "Content-Type", value: "json" }, "Header Content-Type contains “json”", true],
      [{ id: "k", on: "header", op: "exists", name: "etag", value: "" }, "Header etag is there", false, "expected it to be there, got no such header"],
      [{ id: "k", on: "text", op: "contains", value: "Ada" }, "The answer contains “Ada”", true],
    ];
    for (const [c, says, ok, got] of cases) {
      const r = run(c);
      expect(sentence(c)).toBe(says);
      expect(r.ok, says).toBe(ok);
      if (got) expect(gotLine(r)).toBe(got);
    }
  });
  it("never repeats what came at a secret place", () => {
    expect(JSON.stringify(run({ ...at("token"), op: "is", kind: "text", value: "x" }))).not.toContain("s3");
    expect(JSON.stringify(run({ id: "k", on: "header", op: "is", name: "Set-Cookie", value: "x" }))).not.toContain("abc");
    expect(run({ ...at("token"), op: "is", kind: "text", value: "", lost: true })).toMatchObject({ ok: false, lost: true });
  });
  it("says so when the answer is not JSON", () => {
    expect(run({ ...at("a"), op: "exists", value: "" }, answer({ text: "<p>hi</p>" })).got).toBe("an answer that is not JSON");
    expect(run({ ...at("a"), op: "exists", value: "" }, answer({ text: "" })).got).toBe("an empty answer");
    expect(run({ ...at("a"), op: "exists", value: "" }, answer({ text: undefined, base64: "AAAA" })).ok).toBe(false);
  });
  it("offers what makes sense for a value, and only the shape of a secret one", () => {
    const labels = (path: Path) => offersFor(path, placeOf(path), rawAt(TEXT, path) ?? "").map((o) => o.label);
    expect(labels(["user", "name"])).toEqual(["is exactly this", "contains…", "is any text", "is there"]);
    expect(labels(["user", "id"])).toEqual(["is exactly this", "is any number", "is there"]);
    expect(labels(["items"])).toEqual(["has at least 2 entries", "is any list"]);
    expect(labels(["empty"])).toEqual(["has at least 1 entry", "is any list", "is an empty list"]);
    expect(labels(["user"])).toEqual(["is there", "is any group of values"]);
    expect(labels(["token"])).toEqual(["is any text", "is there"]);
    for (const path of [["user", "name"], ["user", "id"], ["user", "ok"], ["user", "none"], ["items"], ["user"], ["token"], ["price"]] as Path[]) for (const o of offersFor(path, placeOf(path), rawAt(TEXT, path) ?? "")) expect(run(o.check).ok, `${placeOf(path)} ${o.label}`).toBe(true);
  });
  it("changes in place without losing its mind", () => {
    const name: Check = { ...at("user", "name"), op: "is", kind: "text", value: "Ada" };
    expect(withValue(name, "42")).toMatchObject({ kind: "text", value: "42" });
    const n: Check = { ...at("n"), op: "is", kind: "number", value: "4" };
    expect(withValue(n, "5")).toMatchObject({ kind: "number" });
    expect(withValue(n, "five")).toMatchObject({ kind: "text" });
    expect(withOp(name, "type")).toMatchObject({ op: "type", value: "text" });
    expect(withOp(withOp(name, "type"), "is")).toMatchObject({ op: "is", value: "" });
    expect(withOp(name, "exists")).toMatchObject({ op: "exists", value: "" });
    expect(withOp(name, "atLeast").value).toBe("1");
  });
  it("gives a slow day some room", () => { expect([limitFor(3), limitFor(84), limitFor(260), limitFor(45_000)]).toEqual([100, 200, 1000, 90_000]); });
});
