import { describe, expect, it, vi } from "vitest";
import { makeAppRecords } from "../src/appRecords";

const KIND = { app: "local.repairs", appName: "Repair desk", table: "repairs", one: "repair", many: "repairs", title: "name", fields: [{ name: "name", words: "what", type: "text" }] };
const later = () => new Promise((r) => setTimeout(r, 0));

describe("mini.appRecords", () => {
  it("asks again when the window says something changed, for what changed only, and not after the stop", async () => {
    const ask = vi.fn(async (type: string) => (type === "appRecords.kinds" ? { kinds: [KIND, { app: "../x" }] } : { read: { state: "ready", records: [{ id: "r1", fields: { name: "Printer", x: { a: 1 } } }], mayWrite: true, people: ["Asha", 5] } }));
    const r = makeAppRecords(ask), kinds = vi.fn(), read = vi.fn();
    const stop = r.api.kinds(kinds);
    r.api.watch({ app: "local.repairs", table: "repairs" }, read);
    await later();
    expect(kinds).toHaveBeenLastCalledWith([KIND]);
    expect(read).toHaveBeenLastCalledWith({ state: "ready", records: [{ id: "r1", fields: { name: "Printer" } }], mayWrite: true, people: ["Asha"] });
    r.changed({ app: "local.repairs", table: "repairs" }); r.changed({ app: "local.other", table: "repairs" });
    await later();
    expect([kinds.mock.calls.length, read.mock.calls.length]).toEqual([1, 2]);
    r.changed({});
    await later();
    expect([kinds.mock.calls.length, read.mock.calls.length]).toEqual([2, 2]);
    stop(); r.connected();
    await later();
    expect([kinds.mock.calls.length, read.mock.calls.length]).toEqual([2, 3]);
  });
  it("says it could not ask, and never rejects", async () => {
    const r = makeAppRecords(async () => { throw new Error("gone"); }), kinds = vi.fn(), read = vi.fn();
    r.api.kinds(kinds); r.api.watch({ app: "a", table: "b" }, read);
    await later();
    expect(kinds).toHaveBeenCalledWith(null);
    expect(read.mock.calls[0]?.[0].state).toBe("failed");
    expect(await r.api.change({ app: "a", table: "b", id: "r", fields: { x: 1 } })).toMatchObject({ ok: false });
  });
  it("sends what an empty field was as empty", async () => {
    const ask = vi.fn(async () => ({ answer: { ok: true } })), r = makeAppRecords(ask);
    expect(await r.api.change({ app: "a", table: "b", id: "r", fields: { due: "2026-12-31" }, expect: { due: undefined } })).toEqual({ ok: true });
    expect(ask).toHaveBeenCalledWith("appRecords.change", { app: "a", table: "b", record: "r", fields: { due: "2026-12-31" }, expect: { due: "" } }, expect.any(Number));
  });
});
