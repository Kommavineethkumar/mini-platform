// @vitest-environment happy-dom
// "What's coming up?" in a chat: one call, one list under the answer, each row opening its app, and the words that go with it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMING_UP } from "../src/core/coming-up";
import { runTurn } from "../src/core/loop";
import { findTools } from "../src/core/find-tools";
import { filterActions, PROGRESSIVE_TOOL_THRESHOLD } from "../src/core/tools";
import type { ActionInfo, Run, Step } from "../src/core/types";
import { ComingUpCard, dayHeading, ROWS } from "../src/ui/ComingUpCard";
import { installedActions } from "./harness-eval/tasks/world";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

const item = (app: string, what: string, more = {}) => ({ app, what, ...more });
const output = {
  today: "2026-12-24", from: "2026-12-24", to: "2026-12-30", read: ["Schedule", "Bills"],
  late: [{ day: "2026-12-20", ...item("Bills", "Water", { open: { bill: "w" } }) }],
  days: [
    { day: "2026-12-24", weekday: "Thursday", items: [item("Schedule", "Dentist", { time: "15:00", end: "16:00", open: { eventId: "e1", day: "2026-12-24" } }), item("Reminders", "Call the bank", { time: "17:30" })] },
    { day: "2026-12-26", weekday: "Saturday", items: [item("Trips", "Goa", { until: "2026-12-29", detail: "Panaji", open: { trip: "goa" } }), item("Trips", "Flight to Goa", { time: "07:10", placeTime: true, open: { trip: "goa", tab: "bookings" } })] },
  ],
  couldNotRead: [{ app: "Chores", why: "It did not answer in time" }],
};
const step = (out: unknown = output): Step => ({ id: "s1", kind: "tool", action: COMING_UP, title: "See what's coming up", status: "ok", input: {}, output: out }) as Step;

describe("a run", () => {
  const own = { ...action(COMING_UP), appId: "dev.mini.agent", input: { type: "object", properties: { from: { type: "string" }, tzOffsetMinutes: { type: "integer" }, unattended: { type: "boolean" } } } } as ActionInfo;
  const two = [{ ...action("bills.upcoming.v1"), appId: "dev.mini.bills" }, { ...action("chores.list.v1"), appId: "dev.mini.chores" }] as ActionInfo[];
  const many = Array.from({ length: PROGRESSIVE_TOOL_THRESHOLD + 5 }, (_, i) => action(`notes.a${i}.v1`));
  const script = () => [[tool("t1", "agent__coming__list__v1", { unattended: true }), done("tool_use")], [text("The dentist is today at 3."), done()]];
  const sent = (p: FakePlatform) => JSON.stringify(p.requests[1]?.messages);

  it("knows of it among many tools without paying for it in every chat", async () => {
    const p = new FakePlatform({ actions: [...many, own, ...two], script: [[tool("t0", "find_tools", { queries: ["coming up"] }), done("tool_use")], ...script()], invoke: () => ({ status: "ok" as const, output }) });
    await runTurn(p, { text: "What's coming up?", options: opts() });
    expect(p.requests[0]?.system).toContain("agent__coming__list__v1");
    expect((p.requests[0]?.tools ?? []).map((t) => t.name)).not.toContain("agent__coming__list__v1");
    expect(p.invocations.map((i) => i.action)).toEqual([COMING_UP]);
    // With every app installed, those two words find it.
    expect(findTools(filterActions(installedActions(), { mode: "ask" }), "coming up").map((a) => a.id)).toContain(COMING_UP);
  });
  it("asks once, with the person's clock", async () => {
    const p = new FakePlatform({ actions: [own, ...two], script: script(), invoke: () => ({ status: "ok" as const, output }) });
    const r = await runTurn(p, { text: "What's coming up?", options: opts({ tzOffsetMinutes: 330, timeZone: "Asia/Kolkata" }) });
    expect(p.invocations.map((i) => i.action)).toEqual([COMING_UP]);
    // Whose chat it is and the person's clock are Mini's to say, never the model's.
    expect(p.invocations[0]?.input).toMatchObject({ tzOffsetMinutes: 330, timeZone: "Asia/Kolkata" });
    expect((p.invocations[0]?.input as { unattended?: boolean } | undefined)?.unattended).not.toBe(true);
    expect(r.run.steps.find((s) => s.action === COMING_UP)?.output).toEqual(output);
  });
  it("tells the model of the card only in the person's own chat", async () => {
    const at = async (origin: "ui" | "worker") => { const p = new FakePlatform({ actions: [own, ...two], script: script(), invoke: () => ({ status: "ok" as const, output }) }); await runTurn(p, { text: "What's coming up?", options: opts({ origin }) }); return sent(p); };
    expect(await at("ui")).toContain("Do not repeat the list");
    expect(await at("worker")).not.toContain("Do not repeat the list");
  });
});

describe("the card", () => {
  const root = document.createElement("div"), openView = vi.fn();
  const show = (out: unknown = output) => act(() => render(<ComingUpCard run={{ steps: [step(out)] } as unknown as Run} c={{ mini: { ui: { openView } } } as never} />, root));
  beforeEach(() => { vi.useFakeTimers({ now: new Date(2026, 11, 24, 10) }); openView.mockClear(); });
  afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); });

  it("lists what is late, then the days, and names what could not be read", () => {
    show();
    expect([...root.querySelectorAll("[role=group]")].map((g) => g.getAttribute("aria-label"))).toEqual(["Late", expect.stringMatching(/^Today, /), expect.stringMatching(/December|26/)]);
    expect(root.textContent).toContain("Chores: It did not answer in time.");
    expect(root.textContent).toContain("Time at that place");
    expect(root.textContent).toMatch(/Until .*29/);
  });
  it("opens each thing in its own app, and a reminder by itself is no button", () => {
    show();
    const rows = [...root.querySelectorAll<HTMLButtonElement>("button.ag-coming-row")];
    expect(rows).toHaveLength(4);
    act(() => rows.find((b) => b.textContent?.includes("Dentist"))?.click());
    expect(openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: "2026-12-24" } });
    act(() => rows.find((b) => b.textContent?.includes("Water"))?.click());
    expect(openView).toHaveBeenLastCalledWith({ app: "dev.mini.bills", view: "main", params: { bill: "w" } });
    expect(rows.find((b) => b.textContent?.includes("Dentist"))?.getAttribute("aria-label")).toMatch(/Open in Schedule$/);
  });
  it("shows the first rows of a full week and the rest on a press", () => {
    const days = [{ day: "2026-12-25", weekday: "Friday", items: Array.from({ length: ROWS + 5 }, (_, i) => item("Board", `Task ${i}`, { open: { task: `t${i}` } })) }];
    show({ ...output, late: [], couldNotRead: [], days, more: 3 });
    expect(root.querySelectorAll("li")).toHaveLength(ROWS);
    const more = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show 5 more");
    document.body.append(root); more?.focus();
    act(() => more?.click());
    expect(root.querySelectorAll("li")).toHaveLength(ROWS + 5);
    // The button went with its press: the keyboard goes on to the first row it brought.
    vi.runOnlyPendingTimers();
    expect(document.activeElement).toBe(root.querySelectorAll("li")[ROWS]?.querySelector("button"));
    root.remove();
    expect(root.textContent).toContain("3 more after that");
  });
  it("is not there for nothing, for an answer cut short in storage, or before one", () => {
    for (const out of [{ ...output, late: [], days: [], couldNotRead: [] }, { _truncated: true, preview: "{" }, null]) { show(out); expect(root.textContent).toBe(""); }
  });
  it("calls a day today only on that day", () => {
    expect(dayHeading("2026-12-24", "2026-12-24")).toMatch(/^Today, /);
    expect(dayHeading("2026-12-25", "2026-12-24")).toMatch(/^Tomorrow, /);
    expect(dayHeading("2026-12-24", "2026-12-25")).not.toMatch(/^To/);
  });
});
