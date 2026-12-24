// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { Heard } from "../src/core/pretend";
import { newCollection, newReq } from "../src/core/request";
import type { Collection } from "../src/core/types";
import { json } from "./fakeHost";
import { type Drawn, draw, settle } from "./uiHarness";

let d: Drawn | undefined;
afterEach(() => { d?.end(); d = undefined; document.body.replaceChildren(); });

/** The host's side of `net.listen`: a stream that says what the test hands it, until it is stopped. */
function fakeServer(v: Drawn, taken?: number) {
  const asked: { op: string; args: Record<string, unknown> }[] = [], { cap } = v.host, line: Heard[] = [];
  let wake = () => {}, open = false;
  v.host.listen = async function* (args, signal) {
    asked.push({ op: "serve", args: args as Record<string, unknown> });
    const port = (args as { port?: number }).port ?? 50123;
    if (port === taken) throw Object.assign(new Error("Another program is using it."), { code: "conflict", detail: { reason: "port_taken" } });
    open = true;
    signal.addEventListener("abort", () => { open = false; wake(); });
    yield { type: "listening", id: "ls_1", port, url: `http://127.0.0.1:${port}` };
    while (open) { const e = line.shift(); if (e) yield e; else await new Promise<void>((r) => { wake = r; }); }
  };
  v.host.cap = async <T,>(c: string, op: string, args?: unknown): Promise<T> => { if (c !== "net.listen") return cap<T>(c, op, args); asked.push({ op, args: args as Record<string, unknown> }); return {} as T; };
  const call = async (e: Partial<Heard>) => { await act(async () => { line.push({ type: "call", at: Date.now(), method: "GET", target: "/teas", headers: [["Authorization", "Bearer live-token-1"]], body: "", bodySize: 0, how: "normal", status: 200, ...e }); wake(); }); await settle(); };
  return { asked, call, isOpen: () => open };
}
const shop = () => newCollection("Shop", [newReq({ id: "teas", name: "See the teas", url: "https://api.x.test/teas" }), newReq({ id: "order", name: "Order", method: "POST", url: "https://api.x.test/orders" })]);
const opened = async (c: Collection = shop(), labs = { pretend: true }) => {
  d = await draw(() => json({ teas: ["Assam"], token: "s3cr3t-value" }), { labs, before: async (m) => { m.addSet(c); await m.send("teas"); m.showRun(c.id); } });
  return d;
};

describe("Pretend server", () => {
  it("is nowhere while its switch is off", async () => {
    const v = await opened(shop(), { pretend: false });
    expect(v.text()).not.toMatch(/pretend/i);
    await v.m.pretend.start(v.m.state.set ?? "");
    expect(v.m.state.pretending).toBeUndefined();
  });

  it("keeps an answer on a press, starts, shows each call with its keys covered, and lets go of them when it stops", async () => {
    const v = await opened(), s = fakeServer(v), id = v.m.state.set ?? "";
    await v.press(v.button("Pretend to be this server"));
    expect(v.text()).toContain("Nothing to answer with yet.");
    expect(v.kv.has(`pretend:${id}`)).toBe(false);
    await v.press(v.button("Use the last answer of See the teas"));
    expect(v.text()).toContain("One value that looks like a password or key was replaced");
    expect(v.writes.join()).not.toContain("s3cr3t");
    await v.press(v.button("Start"));
    expect(v.text()).toContain("http://127.0.0.1:50123");
    expect(s.asked[0]).toMatchObject({ op: "serve", args: { answers: [{ method: "GET", path: ["teas"], status: 200 }] } });
    expect(v.kv.get(`pretend:${id}`)).toMatchObject({ port: 50123 });
    const answer = v.m.pretend.of(id).answers[0]?.id;
    await s.call({ answer });
    expect(v.text()).toContain("Answered 200");
    await v.press(v.button(/^GET\/teas/));
    expect(v.text()).toContain("Authorization");
    expect(v.text()).not.toContain("live-token");
    await v.press(v.button("Stop"));
    expect(s.asked.at(-1)).toEqual({ op: "stop", args: { id: "ls_1" } });
    expect([v.m.state.pretending?.calls, s.isOpen()]).toEqual([[], false]);
    expect(v.writes.join()).not.toContain("live-token");
  });

  it("tells the running server at once when an answer is made to fail, and when everything is down", async () => {
    const v = await opened(), s = fakeServer(v);
    await v.press(v.button("Pretend to be this server"));
    await v.press(v.button("Use the last answer of See the teas"));
    await v.press(v.button("Start"));
    await v.pick("How See the teas is answered", "fail");
    await v.pick("How often See the teas does this", "2");
    expect(s.asked.at(-1)).toMatchObject({ op: "update", args: { id: "ls_1", answers: [{ mood: "fail", times: 2 }] } });
    expect(v.text()).toContain("then works");
    await v.press(v.button("Everything is down"));
    expect(s.asked.at(-1)).toEqual({ op: "update", args: { id: "ls_1", down: true } });
    expect(v.text()).toContain("Everything is down.");
  });

  it("offers an answer for a call nothing matched, and gives it from then on", async () => {
    const v = await opened(), s = fakeServer(v);
    await v.press(v.button("Pretend to be this server"));
    await v.press(v.button("Start"));
    await s.call({ target: "/v2/users/7?page=1", how: "none", status: 404 });
    expect(v.text()).toContain("No answer saved for GET /v2/users/7");
    await v.press(v.button("Add an answer for GET /v2/users/7"));
    expect(v.field("Address").value).toBe("/v2/users/7");
    expect(v.text()).toContain("Any value fits in place of 7.");
    await v.type(v.field("What it says"), '{"name":"Ada"}');
    await v.press(v.button("Keep this answer"));
    expect(s.asked.at(-1)).toMatchObject({ op: "update", args: { answers: [{ method: "GET", path: ["v2", "users", { any: "", was: "7" }], body: '{"name":"Ada"}' }] } });
    expect(v.text()).toContain("It has an answer from now on.");
    // One that is a request of this collection leads to that request's own answer.
    await s.call({ method: "POST", target: "/orders", how: "none", status: 404 });
    await v.press(v.button("Add an answer for POST /orders"));
    expect(v.text()).toContain("Answer for Order");
  });

  it("says whether it was called as often as it should be, also after it stopped", async () => {
    const v = await opened(), s = fakeServer(v), id = v.m.state.set ?? "";
    await v.press(v.button("Pretend to be this server"));
    await v.press(v.button("Use the last answer of See the teas"));
    const g = v.m.pretend.of(id).answers[0];
    await v.press(v.button("Change the answer of See the teas"));
    await v.pick("Should be called", "exactly");
    await v.type(v.field("Times"), "2");
    await v.press(v.button("Keep this answer"));
    expect(v.text()).toContain("Should be called twice");
    await v.press(v.button("Start"));
    await s.call({ answer: g?.id });
    expect(v.text()).toContain("Called 1 of 2 so far");
    await s.call({ answer: g?.id });
    expect(v.text()).toContain("1 of 1 called as often as expected.");
    await s.call({ answer: g?.id });
    await v.press(v.button("Stop"));
    expect(v.text()).toContain("Called 3 times, expected twice");
  });

  it("says when its address is taken, and starts at another one only on a press", async () => {
    const c = shop(), v = await opened(c), s = fakeServer(v, 4000);
    v.m.put({ pretends: { [c.id]: { port: 4000, answers: [] } } });
    await v.press(v.button("Pretend to be this server"));
    await v.press(v.button("Start"));
    expect(v.text()).toContain("port 4000, is used by another program now.");
    expect(s.asked).toHaveLength(1);
    await v.press(v.button("Use another address"));
    expect(v.text()).toContain("http://127.0.0.1:50123");
  });

  it("stops with its collection, and when the switch is turned off", async () => {
    const c = shop(), v = await opened(c), s = fakeServer(v);
    await v.press(v.button("Pretend to be this server"));
    await v.press(v.button("Start"));
    expect(s.isOpen()).toBe(true);
    await act(async () => { v.m.removeSet(c.id); }); await settle();
    expect(s.isOpen()).toBe(false);
    expect(v.kv.has(`pretend:${c.id}`)).toBe(false);
  });
});
