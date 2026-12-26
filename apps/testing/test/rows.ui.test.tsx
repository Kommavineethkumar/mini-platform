// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { newCollection, newReq } from "../src/core/request";
import { loadTables } from "../src/core/store";
import worker from "../src/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { json } from "./fakeHost";
import { type Drawn, draw, settle } from "./uiHarness";

let d: Drawn | undefined;
afterEach(() => { d?.end(); d = undefined; });
const people = () => newCollection("People", [newReq({ name: "Open", url: "https://a.test/{{role}}", checks: [{ id: "k", on: "status", op: "is", value: "{{expected}}" }] })]);
const TEXT = "role,expected,password\nadmin,200,pw-one-1\nguest,200,pw-two-2\nguest,200,pw-three\nuser,200,pw-four";
const answer = (w: { url: string }) => json({ said: "PRIVATE" }, w.url.endsWith("guest") ? 403 : 200);
const opened = async (labs = { rows: true }) => { d = await draw(answer, { labs, before: (m) => { m.addSet(people()); m.showRun(m.state.set ?? ""); } }); return d; };

describe("Run once for each row", () => {
  it("is nowhere while its switch is off", async () => {
    const v = await opened({ rows: false });
    expect(v.text()).not.toMatch(/each row|ways to run/i);
    await v.press(v.button("More for People"));
    expect(v.text()).not.toMatch(/ways to run/i);
  });
  it("reads a pasted table, runs it, names what the failures share and opens one with its row", async () => {
    const v = await opened();
    await v.press(v.button("Once for each row"));
    await v.type(v.field("Paste cells from a spreadsheet"), TEXT);
    expect(v.text()).not.toContain("pw-one-1".repeat(2));
    expect(v.all(".ts-peek")[0]?.textContent).toContain("hidden");
    await v.press(v.button("Use 4 rows"));
    expect(v.text()).toContain("1 request for each row, 4 in all.");
    await v.press(v.button("Run 4 rows"));
    await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
    expect(v.text()).toContain("2 of 4 rows passed.");
    expect(v.text()).toContain("Fails for every row where role is guest (2 of 4).");
    expect(v.writes.join("\n")).not.toMatch(/PRIVATE|pw-/);
    await v.press(v.button("Row 2, Open: Failed, 403. Open"));
    expect(v.text()).toContain("With row 2");
    expect(v.text()).toContain("Expected 200, got 403");
    await v.send();
    expect(v.sent.at(-1)?.url).toBe("https://a.test/guest");
    await v.press(v.button("Stop using this row"));
    await v.send();
    expect(v.sent.at(-1)?.url).toBe("https://a.test/guest"); // Nothing is sent: role has no value any more.
    expect(v.text()).toContain("has no value yet");
  });
  it("a table taken away can be put back, and goes with its collection", async () => {
    const v = await opened(), id = v.m.state.set ?? "";
    await act(async () => { v.m.rows.use(id, { names: ["role"], rows: [["x"]] }); });
    await act(async () => { v.m.rows.drop(id); }); await settle();
    expect(await loadTables(v.host.cap, [id])).toEqual({});
    await v.press(v.button("Undo"));
    expect((await loadTables(v.host.cap, [id]))[id]?.table.rows).toEqual([["x"]]);
    await act(async () => { v.m.removeSet(id); }); await settle();
    expect(v.kv.has(`table:${id}`)).toBe(false);
  });
  it("from the command bar the worker runs the rows, only with the switch on", async () => {
    const v = await opened(), id = v.m.state.set ?? "";
    await act(async () => { v.m.rows.use(id, { names: ["role", "expected"], rows: [["admin", "200"], ["guest", "200"], ["guest", "200"]] }); }); await settle();
    const ctx = (on: boolean) => ({ actor: { kind: "user" }, settings: { labsRows: on }, context: {}, log() {}, invoke: async () => ({}), cap: async (c: string, op: string, a: { url: string }) => (c === "net.fetch" ? answer(a) : v.host.cap(c, op, a)) }) as unknown as WorkerCtx;
    expect((await worker["testing.run.v1"]({ collection: id }, ctx(true))).message).toBe("People: 1 of 3 rows passed. Fails for every row where role is guest (2 of 3).");
    expect((await worker["testing.run.v1"]({ collection: id }, ctx(false))).message).toMatch(/role has no value/);
  });
});
