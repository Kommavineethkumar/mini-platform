import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { applyFilter, busiestWeekday, exportPayload, externalAgents, heatDays, heatTitles, eventWhatShown, kindLabel, mostActive, readWho, resultView, ruleFromEvent, sinceFor, summarize, weekdayIndex, whoOptions, eventLine } from "../activity/logic";

const ev = (o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id: "e", at: 1_000_000, actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, kind: "action.invoke", summary: "Read FEASIBILITY.md", result: "ok", detail: {}, ...o });

describe("what happened, beside a Who", () => {
  const what = (actor: ActivityEvent["actor"], summary: string) => eventWhatShown(ev({ actor, summary }));
  it("drops the name the host starts the line with", () => {
    expect(what({ kind: "user" }, "You: Create a note")).toBe("Create a note");
    expect(what({ kind: "app", appId: "dev.mini.focus" }, "dev.mini.focus: Session Status")).toBe("Session Status");
    expect(what({ kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, "Agent (run_1): Create a note failed")).toBe("Create a note failed");
    expect(what({ kind: "external", agentId: "x1", name: "Claude Code" }, "Claude Code: List notes")).toBe("List notes");
    expect(what({ kind: "app", appId: "dev.mini.notes" }, "dev.mini.notes used files.read")).toBe("Used files.read");
  });
  it("leaves every other line as it is", () => {
    expect(what({ kind: "user" }, "Your notes: exported")).toBe("Your notes: exported");
    expect(what({ kind: "app", appId: "dev.mini.focus" }, "dev.mini.notes: List notes")).toBe("dev.mini.notes: List notes");
    expect(what({ kind: "user" }, "You: ")).toBe("You: ");
  });
});

describe("most active apps", () => {
  const now = 100 * 86_400_000;
  const at = (days: number, appId?: string) => ev({ at: now - days * 86_400_000, ...(appId ? { appId } : {}) });
  it("counts the range's events by app, busiest first, and leaves out events of no app", () => {
    const events = [at(1, "a"), at(1, "b"), at(2, "b"), at(20, "a"), at(20, "a"), at(1)];
    expect(mostActive(events, "7d", 4, now)).toEqual([{ appId: "b", count: 2, share: 1 }, { appId: "a", count: 1, share: 0.5 }]);
    expect(mostActive(events, "30d", 1, now)).toEqual([{ appId: "a", count: 3, share: 1 }]);
    expect(mostActive([], "7d", 4, now)).toEqual([]);
  });
});

describe("heat grid", () => {
  it("indexes weekdays Monday first", () => {
    expect(weekdayIndex("2026-11-02")).toBe(0); // Monday
    expect(weekdayIndex("2026-11-08")).toBe(6); // Sunday
  });
  it("pads so the first column starts on Monday", () => {
    const d = heatDays([{ date: "2026-11-04", count: 5 }, { date: "2026-11-03", count: 2 }]);
    expect(d).toEqual([0, 2, 5]);
    expect(heatDays([])).toEqual([]);
    expect(heatDays([{ date: "2026-11-02", count: 1 }])).toEqual([1]);
  });
  it("says each day's date and count, and nothing for the cells before the first day", () => {
    const days = [{ date: "2026-11-04", count: 1 }, { date: "2026-11-03", count: 0 }];
    const t = heatTitles(days);
    expect(t).toHaveLength(heatDays(days).length);
    expect(t[0]).toBe("");
    expect(t[1]).toMatch(/3.*: no actions$/);
    expect(t[2]).toMatch(/4.*: 1 action$/);
  });
  it("finds the busiest weekday among weekdays", () => {
    const days = [{ date: "2026-11-02", count: 1 }, { date: "2026-11-03", count: 9 }, { date: "2026-11-07", count: 50 }];
    expect(busiestWeekday(days)).toBe("Tuesday");
    expect(busiestWeekday([])).toBeUndefined();
  });
});

describe("summary", () => {
  it("prefers host totals", () => {
    expect(summarize({ days: [], totals: { actions: 1516, allowed: 36, denied: 6, runs: 9 } }, [])).toEqual({ actions: 1516, allowed: 36, denied: 6, runs: 9 });
  });
  it("derives numbers when totals are missing", () => {
    const events = [ev({ task: "r1" }), ev({ task: "r1" }), ev({ task: "r2", kind: "request.decided", detail: { decision: "allow_once" } }), ev({ kind: "request.decided", result: "denied", detail: { decision: "deny" } })];
    expect(summarize({ days: [{ date: "2026-11-02", count: 7 }, { date: "2026-11-03", count: 3 }] }, events)).toEqual({ actions: 10, allowed: 1, denied: 1, runs: 2 });
    expect(summarize(undefined, events).actions).toBe(4);
  });
});

describe("filters", () => {
  const now = 100 * 86_400_000;
  const list = [
    ev({ id: "1", at: now - 1000, summary: "Typed a comment on github.com" }),
    ev({ id: "2", at: now - 2000, actor: { kind: "user" }, summary: "Started a task" }),
    ev({ id: "3", at: now - 3000, actor: { kind: "app", appId: "dev.mini.notes" }, appId: "dev.mini.notes", summary: "Listed tabs" }),
    ev({ id: "4", at: now - 40 * 86_400_000, summary: "Old thing" }),
  ];
  const base = { actor: "all" as const, app: "", q: "", range: "90d" as const };
  it("filters by actor group, app, text and time", () => {
    expect(applyFilter(list, base, now).map((e) => e.id)).toEqual(["1", "2", "3", "4"]);
    expect(applyFilter(list, { ...base, actor: "you" }, now).map((e) => e.id)).toEqual(["2"]);
    expect(applyFilter(list, { ...base, actor: "agent" }, now).map((e) => e.id)).toEqual(["1", "4"]);
    expect(applyFilter(list, { ...base, app: "dev.mini.notes" }, now).map((e) => e.id)).toEqual(["3"]);
    expect(applyFilter(list, { ...base, q: "GITHUB" }, now).map((e) => e.id)).toEqual(["1"]);
    expect(applyFilter(list, { ...base, range: "30d" }, now).map((e) => e.id)).toEqual(["1", "2", "3"]);
  });
  it("splits Agent into Mini's agent and each external agent by id (AGT-56)", () => {
    const ext = [
      ev({ id: "5", at: now - 500, actor: { kind: "external", agentId: "ag_cc", name: "Claude Code" } }),
      ev({ id: "6", at: now - 600, actor: { kind: "external", agentId: "ag_cu", name: "Cursor" } }),
    ];
    const both = [...list, ...ext];
    expect(applyFilter(both, { ...base, actor: "mini-agent" }, now).map((e) => e.id)).toEqual(["1", "4"]);
    expect(applyFilter(both, { ...base, actor: "ext:ag_cc" }, now).map((e) => e.id)).toEqual(["5"]);
    expect(applyFilter(both, { ...base, actor: "ext:nobody" }, now)).toEqual([]);
    expect(applyFilter(both, { ...base, actor: "agent" }, now).map((e) => e.id)).toEqual(["1", "4", "5", "6"]);
  });
  it("names each external agent once, the connected list first, and offers them between Mini's agent and Apps", () => {
    const events = [
      ev({ at: 1, actor: { kind: "external", agentId: "a2", name: "Old name" } }),
      ev({ at: 2, actor: { kind: "external", agentId: "a2", name: "Cursor" } }),
      ev({ at: 3, actor: { kind: "external", agentId: "a1", name: "From the log" } }),
      ev({ at: 4, actor: { kind: "external", agentId: "a3", name: "" } }),
    ];
    const agents = externalAgents(events, [{ id: "a1", name: "Claude Code" }, { id: "a4", name: "Cursor" }]);
    expect(agents).toEqual([{ id: "a1", name: "Claude Code" }, { id: "a2", name: "Cursor" }, { id: "a4", name: "Cursor" }, { id: "a3", name: "External agent" }]);
    expect(whoOptions(agents).map((o) => o.label)).toEqual(["Anyone", "You", "Mini's agent", "Claude Code", "Cursor (a2)", "Cursor (a4)", "External agent", "Apps", "Mini"]);
    expect(whoOptions([]).map((o) => o.value)).toEqual(["all", "you", "mini-agent", "app", "system"]);
  });
  it("reads a route's who only when it is a filter", () => {
    expect(readWho("ext:ag_1")).toBe("ext:ag_1");
    expect(readWho("mini-agent")).toBe("mini-agent");
    expect(readWho("ext:")).toBeUndefined();
    expect(readWho("everyone")).toBeUndefined();
    expect(readWho(3)).toBeUndefined();
  });
  it("computes time windows", () => {
    expect(sinceFor("7d", 8 * 86_400_000)).toBe(86_400_000);
    const t = new Date(2026, 10, 7, 15, 30).getTime();
    expect(new Date(sinceFor("today", t)).getHours()).toBe(0);
  });
});

describe("display", () => {
  it("shows the decision when there is one", () => {
    expect(resultView(ev({ detail: { decision: "allow_once" } }))).toEqual({ text: "Allowed once", kind: "ok" });
    expect(resultView(ev({ detail: { decision: "deny" } })).kind).toBe("danger");
    expect(resultView(ev({ result: "pending" })).text).toBe("Waiting");
    expect(resultView(ev({ result: "error" })).text).toBe("Failed");
    expect(resultView(ev())).toEqual({ text: "Done", kind: "ok" });
  });
  it("names kinds", () => {
    expect(kindLabel("capability.call")).toBe("Capability");
    expect(kindLabel("foo.bar_baz")).toBe("Foo bar baz");
  });
  it("exports JSON with a dated name", () => {
    const x = exportPayload([ev()], {}, new Date(2026, 10, 7).getTime());
    expect(x.name).toBe("mini-activity-20261107.json");
    expect(JSON.parse(x.body)[0].actorLabel).toBe("Agent");
  });
  it("suggests a rule from an event", () => {
    expect(ruleFromEvent(ev({ action: "terminal.run.v1", detail: { site: "github.com" } }))).toEqual({ actionPattern: "terminal.run.v1", actorKind: "agent", where: "github.com" });
    expect(ruleFromEvent(ev({ action: undefined, detail: { capability: "vault", op: "fill" } })).actionPattern).toBe("cap:vault.fill");
    expect(ruleFromEvent(ev({ actor: { kind: "external", agentId: "a", name: "x" } })).actorKind).toBe("external");
  });
});

import { redactSecrets } from "../common/redact";
describe("redactSecrets", () => {
  it("hides secret-looking keys at any depth and keeps the rest", () => {
    expect(redactSecrets({ headers: { Authorization: "Bearer a", "Set-Cookie": "b", cookie: "c", Accept: "d" }, cookies: 3 })).toEqual({ headers: { Authorization: "[hidden]", "Set-Cookie": "[hidden]", cookie: "[hidden]", Accept: "d" }, cookies: 3 });
    const out = redactSecrets({ site: "a.com", password: "x", nested: { apiKey: "k", list: [{ token: "t", ok: 1 }] }, empty: { secret: "" } });
    expect(out).toEqual({ site: "a.com", password: "[hidden]", nested: { apiKey: "[hidden]", list: [{ token: "[hidden]", ok: 1 }] }, empty: { secret: "" } });
  });
  it("exports without secrets", () => {
    const { body } = exportPayload([{ id: "1", ts: 1, kind: "x", actor: { type: "user" }, summary: "s", detail: { password: "NOPE" } } as never], {});
    expect(body).not.toContain("NOPE");
  });
});

describe("eventLine", () => {
  const app = { kind: "app", appId: "dev.mini.browser" } as const;
  const you = { kind: "user" } as const;
  const names = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes" };
  it("leaves out the app the Who column names, and names any other", () => {
    expect(eventLine({ kind: "action.invoke", actor: app, summary: "dev.mini.browser: Read Dashboard widgets" }, names)).toBe("Read Dashboard widgets");
    expect(eventLine({ kind: "action.invoke", actor: you, summary: "Removed dev.mini.notes" }, names)).toBe("Removed Notes");
    expect(eventLine({ kind: "action.invoke", actor: you, summary: "Removed com.acme.time" }, names)).toBe("Removed com.acme.time");
  });
  it("says where an app was installed by the workspace's name", () => {
    const ev = (summary: string) => ({ kind: "app.installed", actor: you, summary });
    expect(eventLine(ev("Installed Notes 1.7.0 (user)"), names)).toBe("Installed Notes 1.7.0");
    expect(eventLine(ev("Installed Board 1.1.2 (workspace:a/ws_1)"), names, (id) => (id === "a/ws_1" ? "Engineering" : undefined))).toBe("Installed Board 1.1.2 for Engineering");
    expect(eventLine(ev("Installed Board 1.1.2 (workspace:a/ws_2)"), names)).toBe("Installed Board 1.1.2 for one workspace");
  });
});
