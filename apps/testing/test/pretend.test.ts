import { describe, expect, it } from "vitest";
import { type Given, STAND_IN, coverGiven, forCall, fromAnswer, judgeCalls, newGiven, partsOf, readCall, readPretend, rowFor, rowsOf, sayCall, sayParts, serversOf, tableOf } from "../src/core/pretend";
import { newCollection, newReq } from "../src/core/request";
import { loadPretends, savePretend } from "../src/core/store";
import type { Answer } from "../src/core/types";
import { fakeKv } from "./fakeHost";

const answer = (body: string, headers: Record<string, string> = {}, status = 200): Answer => ({ status, url: "", headers: { "content-type": "application/json", ...headers }, text: body, ms: 1, size: body.length, redirects: [] });
const look = (values: Record<string, string>) => (name: string) => values[name];
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk";

describe("where an answer answers", () => {
  it("leaves the places open that change from call to call, and only those", () => {
    const open = (path: string) => partsOf(path).map((p) => ("any" in p ? "*" : p.text)).join("/");
    expect(open("/v2/users/{{id}}/posts")).toBe("v2/users/*/posts");
    expect(open("/orders/1041/lines/0f8fad5b-d9cb-469f-a165-70867728950e")).toBe("orders/*/lines/*");
    expect(open("/files/65a1b2c3d4e5f60718293a4b")).toBe("files/*");
    expect(open("/v1/teas/assam/T-9")).toBe("v1/teas/assam/T-9");
    expect(open("/a%20b/")).toBe("a b");
    expect(partsOf("/files/{{name}}.json")).toEqual([{ text: "files" }, { any: "name", name: "name", before: "", after: ".json" }]);
    expect(sayParts(partsOf("/orders/{{order}}/7"))).toBe("/orders/{{order}}/7");
  });
  it("is worked out from the request, with the server's own path in front, and follows it when it changes", () => {
    const c = newCollection("Shop", [newReq({ id: "a", url: "{{base}}/teas?tag=green&page={{page}}&api_key=zzz" }), newReq({ id: "b", method: "POST", url: "https://api.example.com/orders" }), newReq({ id: "c" }), newReq({ id: "d", page: { check: "x", host: "h", steps: 1, blanks: [] } })]);
    const p = { answers: [newGiven({ id: "g1", req: "a", query: true, body: "{}" }), newGiven({ id: "g2", method: "DELETE", path: "/orders/7", status: 204, body: "", mood: "fail", times: 2 }), newGiven({ id: "g3", req: "gone" })] };
    const rows = rowsOf(c, p, look({ base: "https://api.vendor.test/v2/" }));
    expect(rows.map((r) => [r.spot.method, sayParts(r.spot.parts), r.given?.id])).toEqual([["GET", "/v2/teas", "g1"], ["POST", "/orders", undefined], ["DELETE", "/orders/7", "g2"]]);
    expect(tableOf(rows)).toMatchObject([
      { id: "g1", method: "GET", path: ["v2", "teas"], query: [["tag", "green"], ["page", null], ["api_key", null]], mood: "normal", times: 0 },
      { id: "g2", method: "DELETE", status: 204, path: ["orders", { any: "", was: "7" }], query: [], mood: "fail", times: 2 },
    ]);
    expect(sayParts(rowsOf(c, p, look({}))[0]?.spot.parts ?? [])).toBe("/teas");
    expect(serversOf(c, look({ base: "https://api.vendor.test/v2/" }))).toEqual(["api.vendor.test", "api.example.com"]);
  });
});

describe("what is kept of an answer", () => {
  const r = newReq({ url: "https://a.test/session" });
  it("replaces what looks like a password or a key, says how many, and keeps the rest as it is", () => {
    const made = fromAnswer(r, answer(`{ "access_token": "s3cr3t-value", "user": { "name": "Ada", "pin": 4821 }, "note": "Bearer abcdefghijkl", "count": 3 }`, { "set-cookie": "sid=abc123; Path=/; HttpOnly", "x-api-key": "k-123", date: "now", "content-length": "9", "access-control-allow-origin": "*", location: "/me?token=abc" }));
    if ("error" in made) throw new Error(made.error);
    const { given: g, covered } = made, text = JSON.stringify(g);
    expect(text).not.toMatch(/s3cr3t|4821|abcdefghijkl|abc123|k-123|token=abc/);
    expect(JSON.parse(g.body)).toEqual({ access_token: STAND_IN, user: { name: "Ada", pin: 0 }, note: STAND_IN, count: 3 });
    expect(g.headers).toEqual([["content-type", "application/json"], ["set-cookie", `sid=${STAND_IN}; Path=/; HttpOnly`], ["x-api-key", STAND_IN], ["location", `/me?token=${STAND_IN}`]]);
    expect(covered).toBeGreaterThanOrEqual(5);
    // What was replaced once is not found again.
    expect(coverGiven(g)).toEqual({ given: g, covered: 0 });
  });
  it("keeps what an answer was told to do when a newer one takes its place", () => {
    const was = newGiven({ id: "g", mood: "busy", times: 2, expect: { op: "exactly", n: 3 } });
    expect(fromAnswer(r, answer("[]", {}, 201), was)).toMatchObject({ given: { id: "g", mood: "busy", times: 2, expect: { op: "exactly", n: 3 }, status: 201, body: "[]" }, covered: 0 });
  });
  it("does not keep a file or a very long answer", () => {
    expect(fromAnswer(r, { ...answer(""), base64: "AAAA" })).toHaveProperty("error");
    expect(fromAnswer(r, answer("x".repeat(300_001)))).toHaveProperty("error");
  });
  it("never writes a password or a key, also one typed by hand", async () => {
    const { cap, writes } = fakeKv();
    await savePretend(cap, "c", { port: 5123, answers: [newGiven({ id: "g", path: "/me", body: `{"password":"hunter2","jwt":"${JWT}"}`, headers: [["Authorization", "Basic dXNlcjpwYXNz"]] })] });
    expect(writes.join()).not.toMatch(/hunter2|eyJ|dXNlcjpwYXNz/);
    expect(await loadPretends(cap, ["c", "d"])).toMatchObject({ c: { port: 5123, answers: [{ id: "g", path: "/me" }] } });
  });
  it("does not trip over what storage holds", () => {
    for (const bad of [null, 3, "x", {}, { answers: "no" }]) expect(readPretend(bad)).toBeNull();
    expect(readPretend({ answers: [null, { id: 1 }, { id: "a", headers: [] }] })?.answers.map((g: Given) => [g.id, g.status, g.mood])).toEqual([["a", 200, "normal"]]);
  });
});

describe("a call", () => {
  it("is held with its keys covered, and says what it was told", () => {
    const c = readCall({ type: "call", at: 5, method: "POST", target: "/v2/users?page=2&api_key=live-123", headers: [["Authorization", "Bearer live-token-1"], ["Accept", "*/*"], ["X-Api-Key", "live-9"]], body: '{"name":"Ada","password":"hunter2"}', bodySize: 34, how: "none", status: 404 });
    expect(JSON.stringify(c)).not.toMatch(/live-|hunter2/);
    expect(c).toMatchObject({ path: "/v2/users", size: 34, headers: [["Authorization", "••••••"], ["Accept", "*/*"], ["X-Api-Key", "••••••"]] });
    expect(sayCall(c)).toEqual({ tone: "bad", says: "No answer saved for POST /v2/users" });
    expect(forCall(c)).toMatchObject({ method: "POST", path: "/v2/users", status: 200, mood: "normal" });
    const rows = rowsOf(newCollection("C", [newReq({ id: "u", method: "POST", url: "https://a.test/v2/{{kind}}" })]), { answers: [] }, look({}));
    expect([rowFor(rows, c)?.id, rowFor(rows, { method: "POST", path: "/v2" }), rowFor(rows, { method: "GET", path: "/v2/users" })]).toEqual(["u", undefined, undefined]);
    expect(sayCall(readCall({ type: "call", how: "slow", status: 200, seconds: 3 })).says).toBe("Answered 200 after 3 s");
    expect(sayCall(readCall({ type: "call", how: "refused", why: "page" })).says).toBe("Turned away: a web page called");
  });
});

describe("what a program should have asked", () => {
  it("waits while it runs, and says what came when it does not hold", () => {
    const two = { op: "exactly" as const, n: 2 }, one = { op: "atLeast" as const, n: 1 };
    expect([0, 1, 2, 3].map((n) => judgeCalls(two, n, true).tone)).toEqual(["none", "none", "ok", "bad"]);
    expect(judgeCalls(two, 1, false)).toEqual({ tone: "bad", says: "Called once, expected twice" });
    expect(judgeCalls(two, 3, true).says).toBe("Called 3 times, expected twice");
    expect([judgeCalls(one, 0, false).says, judgeCalls(one, 5, true)]).toEqual(["Never called, expected at least once", { tone: "ok", says: "Called 5 times, as expected" }]);
    expect(judgeCalls({ op: "exactly", n: 0 }, 0, true)).toEqual({ tone: "ok", says: "Not called, as expected" });
    expect(judgeCalls({ op: "exactly", n: 0 }, 1, true)).toEqual({ tone: "bad", says: "Called once, expected never" });
  });
});
