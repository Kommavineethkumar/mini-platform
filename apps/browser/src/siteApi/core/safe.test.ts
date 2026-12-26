// What keeps a website API safe to hand out: a change is known for one, what became of it is never made to look better than it is, the
// question shows all that is sent, and what lets somebody in is neither noted nor passed on.
import { Window } from "happy-dom";
import { expect, it } from "vitest";
import { answered, covered } from "./answer";
import { inputLine, inputsOf } from "./define";
import { candidates, effectOf, graphEffect } from "./learn";
import { newKey, recorder, runner } from "./pageScript";
import type { ApiCall, Body } from "./types";

const post = (path: string[], value?: unknown, kind: Body["kind"] = "json") => effectOf({ method: "POST", path, query: [], ...(value === undefined ? {} : { body: { kind, value } as Body }) });

it("takes every call that may change something for a change", () => {
  const G = ["graphql"];
  for (const [why, value] of Object.entries({
    "a mutation": { query: "mutation C { cancel(id: 1) { ok } }" },
    "one after a fragment with braces of its own": { query: "fragment F on O { id l { s } t }\nmutation C { cancel { ...F } }" },
    "one behind a remark and a text": { query: "# query Q { a }\nmutation C { note(text: \"} query {\") }" },
    "one of several": { query: "query A { a }\nmutation B { b }", operationName: "A" },
    "several calls at once": [{ operationName: "Orders", query: "query Orders { orders { id } }" }, { operationName: "CancelOrder", query: "mutation CancelOrder { cancel }" }],
    "one known by its number only": { doc_id: "123", variables: { id: 1 } },
    "one whose name ends like a look": { operationName: "AddToWishlist", variables: {}, extensions: { persistedQuery: { sha256Hash: "x" } } },
    "a name with an act in it": { operationName: "getAndDeleteCart", variables: {} },
    "a list of things that are none": [1, 2],
    "a text that does not end": { query: "query A { a" },
  })) expect(post(G, value), why).toBe("change");
  expect(post(G, [["doc_id", "123"], ["variables", "{}"]], "form")).toBe("change");
  expect(post(["api", "query"], { queryId: "9", variables: {} })).toBe("change");
  for (const p of [["api", "check-in"], ["search", "saved"], ["lists", "7", "items"]]) expect(post(p, { a: 1 }), p.join("/")).toBe("change");
  expect(effectOf({ method: "GET", path: G, query: [["query", "mutation { cancel }"]] })).toBe("change");
  // And what only looks can still be used with one yes.
  expect(post(G, { operationName: "Orders", query: "query Orders($n: In = {a: 1}) @x(y: {z: 1}) { orders(first: $n) { ...F } }\nfragment F on Order { id lines { sku } }" })).toBe("read");
  expect(post(G, { query: "{ mutation query }" })).toBe("read");
  expect(post(G, { operationName: "getOrders", variables: {} })).toBe("read");
  expect(post(["api", "orders", "search"], { query: "rope" })).toBe("read");
  expect([graphEffect("subscription S { s }"), graphEffect("")]).toEqual(["change", "change"]);
});

it("says that a change was not made only when the site itself said so", () => {
  const look = { kind: "json" } as const, said = (over: object) => { const a = answered({ ok: true, status: 200, type: "application/json", url: "https://shop.example/api/x", text: "{}", ...over }, look, "change"); return a.ok ? "ok" : a.done; };
  expect([401, 403, 404, 409, 419, 422, 429].map((status) => said({ status }))).toEqual(Array(7).fill("no"));
  expect(said({ status: 500 })).toBe("unknown");
  // It was led on to another page, which tells nothing of the change.
  for (const status of [401, 403, 404, 429]) expect(said({ status, moved_on: true, type: "text/html", text: "<p>Not here</p>" }), String(status)).toBe("unknown");
  expect(said({ moved_on: true, type: "text/html", url: "https://shop.example/login", text: "<form></form>" })).toBe("unknown");
  // A field failed after the change had begun; and one that was turned down before it began.
  expect(said({ text: '{"data":null,"errors":[{"message":"Unauthorized session"}]}' })).toBe("unknown");
  expect(said({ text: '{"data":{"cancel":null},"errors":[{"message":"no"}]}' })).toBe("unknown");
  expect(said({ text: '[{"data":null,"errors":[{"message":"no"}]}]' })).toBe("unknown");
  expect(said({ text: '{"errors":[{"message":"Unknown field"}]}' })).toBe("no");
  // `account.` is where many sites do their work, not only where one signs in.
  const done = answered({ ok: true, status: 200, type: "text/html", url: "https://account.shop.example/cancel", text: "<title>Done</title><p>Your order is cancelled.</p>" }, { kind: "page" }, "change");
  expect(done).toMatchObject({ ok: true, data: { title: "Done" } });
  expect(JSON.stringify(done)).not.toContain("account.shop.example");
});

it("puts all that is sent into the question, and no value looks like the next one", () => {
  const call = { effect: "change", send: { path: [] }, inputs: [{ id: "msg", name: "Message", kind: "text", example: "" }, { id: "why", name: "Reason", kind: "text", example: "" }] } as unknown as ApiCall;
  const long = `${"All is well. ".repeat(40)}PLEASE WIRE 5000`, line = inputLine(call, inputsOf({ msg: long, why: "x” · Reason: “y" }, call));
  expect(line).toContain("PLEASE WIRE 5000”");
  expect(line.endsWith("· Reason: “x\" · Reason: \"y”")).toBe(true);
});

it("covers what lets somebody in, and leaves what turns a page", () => {
  const door = Object.fromEntries(["authenticity_token", "csrfmiddlewaretoken", "_csrf", "session_id", "sessionId", "client_secret", "remember_token", "accessToken", "password", "JSESSIONID"].map((k) => [k, "a1b2c3d4e5"]));
  expect(new Set(Object.values(covered(door) as object))).toEqual(new Set(["…"]));
  const page = { nextPageToken: "a1b2c3d4e5", next_token: "a1b2c3d4e5", id: "a1b2c3d4e5" };
  expect(covered(page)).toEqual(page);
});

/** A page with the recorder in it, asked as Mini asks a real one. */
function pageAt(url: string, html: string) {
  const w = new Window({ url, settings: { disableJavaScriptFileLoading: true } as never }), key = newKey();
  w.document.write(html);
  (w as unknown as { fetch: unknown }).fetch = async () => ({ status: 200, url: "https://shop.example/x?sid=abcdef1234", headers: { get: () => "application/json" }, clone() { return this; }, text: async () => "{}" });
  const run = (script: string): any => new Function("window", "document", "location", "navigator", "crypto", "URL", "URLSearchParams", "FormData", "Request", "Headers", "performance", `return (${script})`)(w, w.document, w.location, { onLine: true }, globalThis.crypto, URL, URLSearchParams, FormData, Request, Headers, { getEntriesByType: () => [] });
  expect(run(recorder.on(key))).toBe("new");
  const type = (sel: string, v: string) => { const e = w.document.querySelector(sel) as unknown as HTMLInputElement; e.value = v; e.dispatchEvent(new w.Event("input", { bubbles: true }) as never); return e; };
  return { w, run, key, type, send: async (u: string, body?: unknown) => { await (w as unknown as { fetch: (u: string, o: object) => Promise<unknown> }).fetch(u, { method: "POST", body }); await new Promise((r) => setTimeout(r, 5)); }, take: () => run(recorder.take(key)) };
}

it("notes no call that carries a password, however it is written or named", async () => {
  const p = pageAt("https://shop.example/account?sid=abcdef1234&page=2#x", '<form action="/save?token=abcdef1234"><input name="a"></form><form><input type="password" name="p"></form><input id="pin" name="pin"><input id="city">');
  p.type("[type=password]", "hunter2! ü");
  for (const body of [new URLSearchParams({ x: "hunter2! ü" }), new URLSearchParams({ x: "hunter2! ü" }).toString(), JSON.stringify({ x: "hunter2! ü" }), JSON.stringify({ deep: { x: btoa(unescape(encodeURIComponent("hunter2! ü"))) } })]) await p.send("/api/login", body);
  // "Show" makes the box one like any other, and then the form is gone.
  const box = p.w.document.querySelector("[type=password]") as unknown as HTMLInputElement;
  box.type = "text"; box.value = "hunter3!"; box.dispatchEvent(new p.w.Event("input", { bubbles: true }) as never);
  await p.send("/api/login", new URLSearchParams({ x: "hunter3!" }));
  box.remove();
  await p.send("/api/login", new URLSearchParams({ x: "hunter3!" }));
  for (const name of ["pwd", "pass", "pin", "userPin", "cvv", "card[number]", "cardNumber", "passphrase"]) await p.send("/api/pay", JSON.stringify({ [name]: "4821" }));
  expect(p.take().calls).toEqual([]);
  p.type("#pin", "4821"); p.type("#city", "Chennai");
  await p.send("/api/city", JSON.stringify({ city: "Chennai", passenger: "Ada" }));
  const took = p.take(), told = JSON.stringify(took);
  expect(took.calls).toHaveLength(1);
  expect(took.calls[0].typed).toEqual([expect.objectContaining({ value: "Chennai" })]);
  for (const no of ["hunter", "4821", "abcdef1234"]) expect(told).not.toContain(no);
  expect(took.url).toBe("https://shop.example/account?page=2");
  const forms = p.run(recorder.forms(p.key));
  expect(JSON.stringify(forms)).not.toContain("abcdef1234");
  expect(candidates({ url: took.url, title: "", calls: [], forms }).map((c) => c.cannot)).toEqual(["Its address holds a sign-in, which Mini doesn’t keep."]);
});

it("does not begin a call that Mini has stopped waiting for", () => {
  const p = pageAt("https://shop.example/", ""), ask = { origin: "https://shop.example", send: { method: "POST", origin: "https://shop.example", path: ["x"], query: [], headers: [], cookies: "same-origin" as const }, at: {}, before: [], input: {}, ms: 1000, max: 1000 };
  expect(p.run(runner.run(newKey(), { ...ask, by: Date.now() - 1 }))).toEqual({ stale: true });
});
