import { describe, expect, it, vi } from "vitest";
import { makeAppPins } from "../src/appPins";

const AT = { account: "a", org: "o", workspace: "a/w", project: "p" };
const PIN = { id: "pin~p~repairs~open~~", app: "local.repairs", table: "repairs", show: "open", appName: "Repair desk", label: "Open repairs", many: "repairs", state: "ready", value: 3, late: 1, rows: [{ id: "r1", title: "Printer", when: "2027-01-02", late: true, at: "New", extra: 1 }, { id: "", title: "x" }] };
const later = () => new Promise((r) => setTimeout(r, 0));

describe("mini.appPins", () => {
  it("answers what is on the page, reads it strictly, and asks again when something changed", async () => {
    const ask = vi.fn(async (_t: string, _p: Record<string, unknown>) => ({ read: { state: "ready", pins: [PIN, { ...PIN, app: "../x" }, { ...PIN, show: "everything" }], apps: [{ app: "local.repairs", appName: "Repair desk", offers: [{ app: "local.repairs", table: "repairs", show: "all", label: "All repairs", on: true }, { app: "local.other", table: "x", show: "all", label: "Not its own" }] }] } }));
    const r = makeAppPins(ask), on = vi.fn(), stop = r.api.watch(AT, on);
    await later();
    expect(ask).toHaveBeenCalledWith("appPins.read", { context: AT }, expect.any(Number));
    const read = on.mock.calls[0]?.[0];
    expect(read.pins).toEqual([{ ...PIN, rows: [{ id: "r1", title: "Printer", when: "2027-01-02", late: true, at: "New" }] }]);
    expect(read.apps[0].offers.map((o: { label: string }) => o.label)).toEqual(["All repairs"]);
    r.changed(); r.changed(); r.changed();
    await later(); await later();
    // One while that one was on its way, not three.
    expect(ask).toHaveBeenCalledTimes(3);
    stop(); r.changed();
    await later();
    expect(ask).toHaveBeenCalledTimes(3);
  });
  it("never rejects, and says that it was not done", async () => {
    const r = makeAppPins(async () => { throw new Error("gone"); }), on = vi.fn();
    r.api.watch(AT, on);
    await later();
    expect(on.mock.calls[0]?.[0]).toEqual({ state: "failed", pins: [], apps: [] });
    expect(await r.api.add(AT, { app: "local.repairs", table: "repairs", show: "open" })).toMatchObject({ ok: false, says: expect.any(String) });
  });
  it("sends what to show, or which one to take off", async () => {
    const ask = vi.fn(async (_t: string, _p: Record<string, unknown>) => ({ answer: { ok: true } })), r = makeAppPins(ask);
    expect(await r.api.add(AT, { app: "local.repairs", table: "repairs", show: "open" })).toEqual({ ok: true });
    expect(await r.api.remove(AT, PIN as never)).toEqual({ ok: true });
    expect(ask.mock.calls.map((c) => c[1])).toEqual([{ context: AT, add: { app: "local.repairs", table: "repairs", show: "open" } }, { context: AT, remove: { app: "local.repairs", id: PIN.id } }]);
  });
});
