import { describe, expect, it } from "vitest";
import { buildBriefing, type AppSource, type BriefingInput } from "../src/core/briefing";
import { timeOfDay } from "../src/core/format";
import type { WidgetData, WidgetItem } from "../src/core/types";

const src = (data: WidgetData, extra: Partial<AppSource> = {}): AppSource => ({ installed: true, data, ...extra });
const req = (id: string, risk: "low" | "medium" | "high", createdAt = 1) => ({ id, kind: "action", summary: `Do ${id}`, risk, createdAt });
// Local-time dates, so the tests read the same in every time zone. NOW is 09:00 on 5 January.
const at = (h: number, m = 0, day = 5) => new Date(2026, 0, day, h, m).getTime();
const NOW = at(9);
const SCHEDULE = { app: "dev.mini.schedule", view: "main" };
const row = (id: string, title: string, time: unknown, extra: Record<string, unknown> = {}) => ({ id, title, time, open: SCHEDULE, ...extra }) as WidgetItem;
const meetingsOf = (...items: WidgetItem[]): AppSource => src({ kind: "list", items });
const full = (): BriefingInput => ({
  now: NOW,
  meetings: meetingsOf(row("e1", "Weekly sync", at(10, 30)), row("e2", "Planning", at(14)), row("e3", "Offsite prep", at(9, 30, 6))),
  requests: { ok: true, requests: [req("a", "low", 3), req("b", "high", 1), req("c", "medium", 2)] },
  runs: [{ id: "r1", title: "Draft report", status: "waiting" }, { id: "r2", title: "Index", status: "running" }, { id: "r3", title: "Old", status: "done" }],
  bots: src({ kind: "list", items: [{ id: "b1", title: "Triage", badge: "Circuit open", tint: "danger", open: { app: "dev.mini.agent", view: "main", params: { conversationId: "b1" } } }, { id: "b2", title: "Scout", badge: "Active", tint: "ok" }], footer: { text: "1 active · 1 needs attention" } }),
  focus: src({ kind: "markdown", markdown: "Focus · 12m left" }),
  due: src({ kind: "list", items: [{ id: "t1", title: "Ship", badge: "2d overdue", tint: "danger" }, { id: "t2", title: "Plan", badge: "Fri" }], footer: { text: "1 overdue · 2 due" } }),
  recipes: src({ kind: "list", items: [{ id: "x", title: "Morning briefing", badge: "8:00" }, { id: "y", title: "Backup", badge: "18:30", tint: "danger" }] }),
});
const by = (b: ReturnType<typeof buildBriefing>, id: string) => b.sections.find((s) => s.id === id)!;

describe("Daily briefing aggregation", () => {
  it("always has the same seven lines in the same order", () => {
    const order = ["meetings", "requests", "runs", "bots", "focus", "due", "recipes"];
    expect(buildBriefing(full()).sections.map((s) => s.id)).toEqual(order);
    expect(buildBriefing(null).sections.map((s) => s.id)).toEqual(order);
  });

  it("counts pending requests, riskiest first, and only ever opens them in Requests", () => {
    const s = by(buildBriefing(full()), "requests");
    expect(s).toMatchObject({ state: "attention", attention: 3, badge: "3 waiting" });
    expect(s.headline).toBe("3 requests waiting for your decision · 1 high risk");
    expect(s.items.map((i) => i.id)).toEqual(["b", "c", "a"]);
    for (const i of s.items) {
      expect(i.open).toEqual({ app: "core", view: "requests", params: { request: i.id } });
      expect(JSON.stringify(i)).not.toMatch(/decision|approve|deny/i);
    }
  });

  it("separates runs waiting for the person from runs that are just running", () => {
    const s = by(buildBriefing(full()), "runs");
    expect(s).toMatchObject({ state: "attention", attention: 1, headline: "1 waiting for you · 1 running" });
    expect(s.items.map((i) => [i.id, i.badge])).toEqual([["r1", "Waiting for you"], ["r2", "Running"]]);
    expect(s.items[0].open).toEqual({ app: "dev.mini.agent", view: "run", params: { runId: "r1" } });
    const running = by(buildBriefing({ ...full(), runs: [{ id: "r2", status: "running" }] }), "runs");
    expect(running).toMatchObject({ state: "ok", attention: 0, badge: "1 running" });
    expect(by(buildBriefing({ ...full(), runs: [] }), "runs")).toMatchObject({ state: "idle", headline: "No runs are active" });
  });

  it("lists only the bots that need attention", () => {
    const s = by(buildBriefing(full()), "bots");
    expect(s).toMatchObject({ state: "attention", attention: 1, badge: "1 alert", headline: "1 active · 1 needs attention" });
    expect(s.items.map((i) => i.title)).toEqual(["Triage"]);
    const calm = by(buildBriefing({ ...full(), bots: src({ kind: "list", items: [{ title: "Scout", tint: "ok" }], footer: { text: "1 active bot" } }) }), "bots");
    expect(calm).toMatchObject({ state: "ok", attention: 0, badge: "1 bot", items: [] });
  });

  it("reads the focus session, due tasks and next routines", () => {
    const b = buildBriefing(full());
    expect(by(b, "focus")).toMatchObject({ state: "ok", headline: "Session in progress · 12m left", badge: "In focus" });
    expect(by(buildBriefing({ ...full(), focus: src({ kind: "markdown", markdown: "Focus · Idle" }) }), "focus")).toMatchObject({ state: "idle", badge: "Idle" });
    expect(by(b, "due")).toMatchObject({ state: "attention", attention: 1, badge: "1 overdue", headline: "1 overdue · 2 due" });
    expect(by(b, "recipes")).toMatchObject({ state: "attention", attention: 1, badge: "1 failed" });
    expect(by(b, "recipes").headline).toBe("Next: Morning briefing · 8:00 · 1 routine failed last time");
  });

  it("says how many routines ran by themselves today, when the widget's foot does", () => {
    const say = (text: string) => by(buildBriefing({ ...full(), recipes: src({ kind: "list", items: [{ title: "Morning log", badge: "9:00" }], footer: { text } }) }), "recipes").headline;
    expect(say("5 runs by themselves today")).toBe("Next: Morning log · 9:00 · 5 runs by themselves today");
    expect(say("Open Recipes")).toBe("Next: Morning log · 9:00");
  });

  it("says as many as the app's own card does when only the first rows came along", () => {
    const rows = (n: number, tint?: "danger" | "ok") => Array.from({ length: n }, (_, i): WidgetItem => ({ id: `r${i}`, title: `Row ${i}`, ...(tint ? { tint } : {}) }));
    const line = (id: "due" | "bots" | "recipes", data: WidgetData) => by(buildBriefing({ ...full(), [id]: src(data) }), id);
    expect(line("due", { kind: "list", value: 34, subtitle: "due", items: rows(20) })).toMatchObject({ state: "ok", headline: "34 tasks due soon", badge: "34 due", attention: 0 });
    expect(line("due", { kind: "list", value: 34, subtitle: "due, 26 overdue", items: rows(20, "danger") })).toMatchObject({ state: "attention", badge: "26 overdue", attention: 26 });
    // Two of the four bots are archived: they are no bots that are on.
    expect(line("bots", { kind: "list", value: 2, subtitle: "bots on", items: [...rows(2, "ok"), { title: "Old", badge: "Archived", tint: "accent" }, { title: "Older", badge: "Archived", tint: "accent" }], footer: { text: "Open the Agent" } })).toMatchObject({ state: "ok", headline: "2 bots on", badge: "2 bots on" });
    expect(line("bots", { kind: "list", value: 23, subtitle: "need a look", items: rows(20, "danger"), footer: { text: "Open the Agent" } })).toMatchObject({ state: "attention", headline: "23 need a look", badge: "23 alerts", attention: 23 });
    expect(line("recipes", { kind: "list", value: 12, subtitle: "routines on", items: rows(5), footer: { text: "Open Recipes" } })).toMatchObject({ state: "ok", badge: "12 scheduled" });
  });

  it("does not call a paused routine scheduled, or the next one", () => {
    const recipes = (value: number, subtitle: string, ...items: WidgetItem[]) => by(buildBriefing({ ...full(), recipes: src({ kind: "list", value, subtitle, items, footer: { text: "Open Recipes" } }) }), "recipes");
    const next = { title: "Morning log", time: at(10) }, paused = { title: "Backup", subtitle: "Paused · Daily 9:00" }, broken = { title: "Report", subtitle: "Failed. No network", tint: "danger" as const };
    expect(recipes(1, "routine on", next, paused)).toMatchObject({ state: "ok", headline: "Next: Morning log", badge: "1 scheduled" });
    expect(recipes(0, "routines on", paused)).toMatchObject({ state: "idle", headline: "All routines are paused", badge: "Paused" });
    expect(recipes(1, "needs a look", broken, next)).toMatchObject({ state: "attention", headline: "Next: Morning log · 1 routine failed last time", badge: "1 failed" });
  });

  it("adds up what needs the person into one headline", () => {
    expect(buildBriefing(full())).toMatchObject({ attention: 7, headline: "7 things need you" });
    const one = buildBriefing({ requests: { ok: true, requests: [req("a", "low")] }, runs: [] });
    expect(one).toMatchObject({ attention: 1, headline: "1 thing needs you" });
    const none = buildBriefing({ requests: { ok: true, requests: [] }, runs: [], bots: src({ kind: "empty", empty: { text: "No bots yet." } }), focus: src({ kind: "markdown", markdown: "Focus · Idle" }), due: src({ kind: "empty", empty: { text: "Nothing due in the next 7 days." } }), recipes: src({ kind: "empty", empty: { text: "No routines yet." } }) });
    expect(none).toMatchObject({ attention: 0, headline: "You're all caught up" });
    expect(by(none, "due").headline).toBe("Nothing due in the next 7 days.");
  });
});

describe("Daily briefing degrades gracefully", () => {
  it("says which apps are not installed and points at the Library", () => {
    const b = buildBriefing({ requests: { ok: true, requests: [] }, runs: null, bots: { installed: false }, focus: { installed: false }, due: { installed: false }, recipes: { installed: false }, meetings: { installed: false } });
    expect(b.attention).toBe(0);
    expect(by(b, "meetings").headline).toBe("Schedule is not installed");
    expect(by(b, "runs")).toMatchObject({ state: "missing", headline: "Agent is not installed" });
    expect(by(b, "bots")).toMatchObject({ state: "missing", headline: "Agent is not installed" });
    expect(by(b, "focus").headline).toBe("Focus is not installed");
    expect(by(b, "due").headline).toBe("Board is not installed");
    expect(by(b, "recipes").headline).toBe("Recipes is not installed");
    for (const id of ["meetings", "runs", "bots", "focus", "due", "recipes"]) expect(by(b, id)).toMatchObject({ badge: "Not installed", items: [], open: { app: "core", view: "library" } });
  });

  it("treats entirely absent input as nothing installed, without throwing", () => {
    for (const input of [null, undefined, {}]) {
      const b = buildBriefing(input);
      expect(b.sections.filter((s) => s.state === "missing").map((s) => s.id)).toEqual(["meetings", "runs", "bots", "focus", "due", "recipes"]);
      expect(by(b, "requests")).toMatchObject({ state: "idle", attention: 0 });
    }
  });

  it("keeps one failing source to its own line", () => {
    const b = buildBriefing({ ...full(), due: { installed: true, error: "Board is turned off." }, runsError: "Can't reach Mini right now." });
    expect(by(b, "due")).toMatchObject({ state: "error", headline: "Board is turned off.", badge: "Unavailable", attention: 0 });
    expect(by(b, "runs")).toMatchObject({ state: "error", badge: "Unavailable", attention: 0 });
    expect(by(b, "bots").state).toBe("attention");
  });

  it("does not guess when requests cannot be listed", () => {
    expect(by(buildBriefing({ requests: { ok: false, reason: "forbidden", message: "no" } }), "requests")).toMatchObject({ state: "idle", attention: 0, headline: "Open Requests to see what is waiting" });
    expect(by(buildBriefing({ requests: { ok: false, reason: "error", message: "Host is down" } }), "requests").headline).toBe("Host is down");
  });

  it("shows nothing of a source that is hidden for the audience", () => {
    const b = buildBriefing({ ...full(), due: { ...full().due, hidden: true } });
    expect(by(b, "due")).toMatchObject({ state: "hidden", badge: "Hidden", items: [], attention: 0 });
    expect(JSON.stringify(by(b, "due"))).not.toContain("Ship");
  });

  it("survives malformed widget data", () => {
    const junk = { kind: "list", items: [null, { title: 5 }, { title: "Real" }] } as unknown as WidgetData;
    const b = buildBriefing({ ...full(), runs: [null, { id: 1 }, { id: "ok", status: "waiting" }] as never, due: src(junk), bots: src({ kind: "list" }) });
    expect(by(b, "due").items.map((i) => i.title)).toEqual(["Real"]);
    expect(by(b, "runs").items.map((i) => [i.id, i.title])).toEqual([["ok", "Agent run"]]);
    expect(by(b, "bots").state).toBe("idle");
  });
});

describe("Daily briefing meetings line", () => {
  const line = (meetings: AppSource, now = NOW) => by(buildBriefing({ ...full(), meetings, now }), "meetings");

  it("says the next meeting today in plain words, at the time the clock beside it would say", () => {
    const s = by(buildBriefing(full()), "meetings");
    expect(s).toMatchObject({ state: "ok", headline: `Next: Weekly sync, ${timeOfDay(at(10, 30))}`, badge: "Today", attention: 0, open: SCHEDULE });
    expect(s.items.map((i) => [i.title, i.badge])).toEqual([["Weekly sync", timeOfDay(at(10, 30))], ["Planning", timeOfDay(at(14))]]);
    expect(s.items.every((i) => i.open?.app === "dev.mini.schedule")).toBe(true);
  });

  it("does not add a meeting to what needs you", () => {
    expect(buildBriefing(full())).toMatchObject({ attention: 7, headline: "7 things need you" });
    const calm = buildBriefing({ meetings: full().meetings, now: NOW, requests: { ok: true, requests: [] }, runs: [] });
    expect(calm).toMatchObject({ attention: 0, headline: "You're all caught up" });
  });

  it("says Now when the first meeting has started", () => {
    const s = line(meetingsOf(row("e1", "Weekly sync", at(8, 45)), row("e2", "Planning", at(14))));
    expect(s).toMatchObject({ state: "ok", headline: "Now: Weekly sync", badge: "Today", attention: 0 });
    expect(s.headline).not.toMatch(/\d\d:\d\d/);
  });

  it("still says Now for a meeting that began on an earlier day", () => {
    const overnight = line(meetingsOf(row("e1", "Late release", at(23, 0, 4))), at(0, 30));
    expect(overnight).toMatchObject({ state: "ok", headline: "Now: Late release" });
    const offsite = line(meetingsOf(row("e1", "Offsite", at(9, 0, 3)), row("e2", "Planning", at(14))));
    expect(offsite).toMatchObject({ state: "ok", headline: "Now: Offsite" });
    expect(offsite.items.map((i) => i.title)).toEqual(["Offsite", "Planning"]);
  });

  it("does not call a later-day row today's", () => {
    expect(line(meetingsOf(row("e1", "Offsite prep", at(9, 30, 6)), row("e2", "Planning", at(14)))).headline).toBe(`Next: Planning, ${timeOfDay(at(14))}`);
    const running = line(meetingsOf(row("e1", "Weekly sync", at(8, 30)), row("e2", "Offsite prep", at(9, 30, 6))));
    expect(running.headline).toBe("Now: Weekly sync");
    expect(running.items.map((i) => i.title)).toEqual(["Weekly sync"]);
  });

  it("says no meetings today when the only rows are on later days or the widget is empty", () => {
    for (const meetings of [src({ kind: "empty", empty: { text: "Nothing coming up." } }), meetingsOf(row("e1", "Offsite prep", at(9, 30, 6))), meetingsOf()]) {
      expect(line(meetings)).toMatchObject({ state: "idle", headline: "No meetings today", badge: "None", attention: 0, items: [] });
    }
  });

  it("ignores rows without a usable time and keeps going", () => {
    const s = line(meetingsOf(row("a", "No time", undefined), row("b", "Not a number", NaN), row("c", "A string", "10:30"), row("d", "Weekly sync", at(10, 30))));
    expect(s).toMatchObject({ state: "ok", headline: `Next: Weekly sync, ${timeOfDay(at(10, 30))}` });
    expect(s.items.map((i) => i.title)).toEqual(["Weekly sync"]);
    const junk = { kind: "list", items: [null, { title: 5 }, { title: "Real", time: at(11) }] } as unknown as WidgetData;
    expect(line(src(junk)).items.map((i) => i.title)).toEqual(["Real"]);
  });

  it("names Schedule when it is not installed, off or failing", () => {
    expect(line({ installed: false })).toMatchObject({ state: "missing", headline: "Schedule is not installed", badge: "Not installed", open: { app: "core", view: "library" } });
    const failing = buildBriefing({ ...full(), meetings: { installed: true, error: "Schedule is turned off." } });
    expect(by(failing, "meetings")).toMatchObject({ state: "error", headline: "Schedule is turned off.", badge: "Unavailable", attention: 0 });
    expect(by(failing, "due").state).toBe("attention");
  });

  it("shows no meeting title or time when Schedule is hidden for the audience", () => {
    const s = line({ ...full().meetings, hidden: true });
    expect(s).toMatchObject({ state: "hidden", badge: "Hidden", items: [], attention: 0 });
    expect(JSON.stringify(s)).not.toMatch(/Weekly sync|Planning|10:30/);
  });

  it("does not read old widget data against today's clock", () => {
    const items = [row("e1", "Weekly sync", at(8, 45)), row("e2", "Planning", at(14))];
    const built = (updatedAt: number) => src({ kind: "list", items, updatedAt });
    // Built at 08:50 and read at 11:30: the sync has probably ended, so the line must not claim it is running.
    const stale = line(built(at(8, 50)), at(11, 30));
    expect(stale).toMatchObject({ state: "idle", headline: "Schedule has not refreshed lately", badge: "Idle", attention: 0, items: [] });
    expect(JSON.stringify(stale)).not.toMatch(/Weekly sync|Planning|Now:|Next:/);
    // A few minutes old, a missing stamp and a stamp ahead of the clock all still read normally.
    expect(line(built(at(8, 55)), at(9, 0)).headline).toBe("Now: Weekly sync");
    expect(line(built(at(8, 50)), at(9, 0)).headline).toBe("Now: Weekly sync");
    expect(line(built(at(9, 5)), at(9, 0)).headline).toBe("Now: Weekly sync");
    expect(line(meetingsOf(...items), at(11, 30)).headline).toBe("Now: Weekly sync");
    expect(line(built(NaN), at(11, 30)).headline).toBe("Now: Weekly sync");
  });

  it("never carries the Join action into the briefing", () => {
    const join = { kind: "action", action: "schedule.join", input: { id: "e1" } };
    const s = line(meetingsOf(row("e1", "Weekly sync", at(10, 30), { action: join, subtitle: "Join link: https://example.test/j/1" })));
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).not.toHaveProperty("action");
    expect(JSON.stringify(s)).not.toMatch(/schedule\.join|example\.test/);
  });
});
