// @vitest-environment happy-dom
// What Board and Check-ins make of who is away, and when they ask.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NOBODY_AWAY, WHO_AWAY, awayOn, awayThrough, backAfter, readWhoAway, useWhoAway, type DaySpan, type WhoAway } from "./whoAway";

const row = (id: string, from: string, to: string) => ({ id, name: id, from, to });

describe("the answer", () => {
  it("is read by the person's bare id, once each, soonest first, and what makes no sense is left out", () => {
    const later = row("org/u1", "2026-12-28", "2026-12-30");
    expect([...readWhoAway({ people: [later, row("u1", "2026-12-24", "2026-12-24"), null, { id: 3 }, row("u2", "2026-12-30", "2026-12-28"), row("u3", "x", "y")] }, { people: [later] }, null, { people: "x" })])
      .toEqual([["u1", [{ from: "2026-12-24", to: "2026-12-24" }, { from: "2026-12-28", to: "2026-12-30" }]]]);
    for (const v of [null, undefined, "x", [], {}]) expect(readWhoAway(v)).toBe(NOBODY_AWAY);
  });
  it("says who is away on a day, and on all of several", () => {
    const who = readWhoAway({ people: [row("u1", "2026-12-28", "2026-12-30"), row("u2", "2026-12-21", "2026-12-31")] });
    expect(awayOn(who.get("u1"), "2026-12-30")).toEqual({ from: "2026-12-28", to: "2026-12-30" });
    expect([awayOn(who.get("u1"), "2026-12-31"), awayOn(undefined, "2026-12-30")]).toEqual([null, null]);
    expect([...awayThrough(who, "2026-12-28", "2026-12-31")]).toEqual(["u2"]);
  });
  it("is back on the first weekday after, past other days away", () => {
    const wed = { from: "2026-12-28", to: "2026-12-30" }, fri = { from: "2027-01-01", to: "2027-01-01" }, mon = { from: "2027-01-04", to: "2027-01-04" };
    expect(backAfter([wed], wed)).toBe("2026-12-31");
    expect(backAfter([wed, fri, mon], fri)).toBe("2027-01-05");
  });
});

describe("asking", () => {
  const root = document.createElement("div"), DAYS = [{ from: "2026-12-24", to: "2027-01-23" }];
  let seen: ((v: boolean) => void)[] = [], got: WhoAway = NOBODY_AWAY;
  const host = (actions: string[], answer: unknown) => ({
    context: { workspace: "w1" }, cap: vi.fn(async () => ({ actions: actions.map((id) => ({ id })) })), invoke: vi.fn(async () => answer),
    on: ((name: string, fn: (v: boolean) => void) => { if (name === "visibility") seen.push(fn); return () => {}; }) as never,
  });
  const show = async (m: ReturnType<typeof host>, days: DaySpan[]) => { const View = () => { got = useWhoAway(m, days); return null; }; await act(async () => { render(<View />, root); }); await act(async () => { await new Promise((r) => setTimeout(r)); }); };
  afterEach(async () => { await act(async () => { render(null, root); }); seen = []; got = NOBODY_AWAY; });

  it("asks when it is drawn and when the person comes back, never for no days or without Schedule", async () => {
    const m = host([WHO_AWAY], { status: "ok", output: { people: [row("u1", "2026-12-28", "2026-12-30")] } });
    await show(m, DAYS);
    expect(m.invoke.mock.calls).toEqual([[WHO_AWAY, DAYS[0]]]);
    expect([...got.keys()]).toEqual(["u1"]);
    await act(async () => { for (const f of seen) f(true); });
    expect(m.invoke).toHaveBeenCalledTimes(2);
    const none = host([], null);
    await show(none, DAYS);
    expect(none.invoke).not.toHaveBeenCalled();
    const idle = host([WHO_AWAY], null);
    await show(idle, []);
    expect(idle.cap).not.toHaveBeenCalled();
  });
  it("knows of nobody when it is refused, and drops an answer for a workspace that was left", async () => {
    await show(host([WHO_AWAY], { status: "error" }), DAYS);
    expect(got.size).toBe(0);
    let answer: (v: unknown) => void = () => {};
    const m = host([WHO_AWAY], null);
    m.invoke.mockImplementation(() => new Promise((r) => { answer = r; }));
    await show(m, DAYS);
    m.context = { workspace: "w2" };
    await act(async () => { answer({ status: "ok", output: { people: [row("u1", "2026-12-28", "2026-12-30")] } }); });
    expect(got.size).toBe(0);
  });
});
