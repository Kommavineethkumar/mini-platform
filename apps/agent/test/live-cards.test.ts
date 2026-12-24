// Labs "Show it live": which widget an answer is about, and what is kept of a card (core/liveCards.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LIVE_CARDS_SETTING, LIVE_PER_CHAT, LIVE_RULES, liveCardsOn, liveWidgetsFor, readLiveCards, withCards, withoutCard, type LiveWidget } from "../src/core/liveCards";
import { convKeys, K } from "../src/core/store";
import type { Run, Step } from "../src/core/types";
import { undoFor } from "../src/ui/liveCardButtons";

const APPS = join(__dirname, "../..");
interface Man { id: string; actions: { id: string; sideEffect: string }[]; widgets: { id: string; action?: string; privacy?: string }[]; settings?: { key: string }[] }
const manifest = (folder: string): Man => JSON.parse(readFileSync(join(APPS, folder, "manifest.json"), "utf8")) as Man;
const FOLDERS = [...new Set(LIVE_RULES.map(([app]) => app.replace("dev.mini.", "")))];
const mans = [...FOLDERS, "vault", "agent"].map(manifest);
const actions = mans.flatMap((m) => m.actions.map((a) => ({ id: a.id, appId: m.id })));
const widgets: LiveWidget[] = mans.flatMap((m) => m.widgets.map((w) => ({ appId: m.id, id: w.id, action: w.action, privacy: w.privacy })));
const step = (action: string, over: Partial<Step> = {}) => ({ id: action, kind: "tool", action, title: "", status: "ok", startedAt: 1, ...over }) as Step;
const run = (steps: Step[], status = "done") => ({ status, steps }) as Pick<Run, "status" | "steps">;
const found = (question: string, ...ids: string[]) => liveWidgetsFor(run(ids.map((id) => step(id))), actions, widgets, question).map((w) => `${w.appId.replace("dev.mini.", "")}/${w.id}`);

describe("the switch", () => {
  it("is a setting of the Agent, off unless it is exactly true", () => {
    expect(manifest("agent").settings?.find((s) => s.key === LIVE_CARDS_SETTING)).toMatchObject({ type: "boolean", default: false });
    expect(liveCardsOn(undefined)).toBe(false);
    expect(liveCardsOn({ labsLiveCards: "true" })).toBe(false);
    expect(liveCardsOn({ labsLiveCards: true })).toBe(true);
  });
});

describe("which widget an answer is about", () => {
  it("names a widget and at least one action that are really there, in every rule", () => {
    for (const [app, on, widget] of LIVE_RULES) {
      const m = mans.find((x) => x.id === app);
      expect(m?.widgets.some((w) => w.id === widget), `${app}/${widget}`).toBe(true);
      expect(m?.actions.some((a) => on.test(a.id.replace(/^[^.]+\./, "").replace(/\.v\d+$/, ""))), `${app} ${on}`).toBe(true);
    }
  });
  it("finds it from the action a step called", () => {
    expect(found("What are my tasks?", "teamboard.tasks.list.v1")).toEqual(["teamboard/my-open"]);
    expect(found("What is due this week?", "teamboard.tasks.list.v1")).toEqual(["teamboard/due-soon"]);
    expect(found("How is my spending?", "spending.month.v1")).toEqual(["spending/month"]);
    expect(found("Add milk to the list", "cookbook.shopping.add.v1")).toEqual(["cookbook/shopping"]);
    expect(found("Which habits are left?", "habits.today.v1")).toEqual(["habits/today"]);
  });
  it("gives an answer about two things two cards, each once, and no more", () => {
    expect(found("What is on today?", "schedule.events.list.v1", "teamboard.tasks.list.v1", "schedule.events.list.v1", "habits.today.v1")).toEqual(["schedule/next", "teamboard/my-open"]);
  });
  it("finds none for one thing read, a step that failed, a run that stopped, an app that is not here", () => {
    expect(found("Read my note", "notes.get.v1", "notes.search.v1")).toEqual([]);
    expect(found("Read this page", "browser.read.v1")).toEqual([]);
    for (const status of ["error", "denied", "waiting"] as const) expect(liveWidgetsFor(run([step("habits.today.v1", { status: status as Step["status"] })]), actions, widgets)).toEqual([]);
    expect(liveWidgetsFor(run([step("habits.today.v1")], "stopped"), actions, widgets)).toEqual([]);
    expect(liveWidgetsFor(run([step("habits.today.v1")]), [], widgets)).toEqual([]);
    expect(liveWidgetsFor(run([step("habits.today.v1")]), actions, [])).toEqual([]);
  });
  it("never offers a secret widget or the Agent's own", () => {
    expect(widgets.find((w) => w.appId === "dev.mini.vault")?.privacy).toBe("secret");
    expect(found("Is my vault locked?", "vault.widget.status.v1")).toEqual([]);
    expect(found("Which bots do I have?", "agent.widget.bots.v1")).toEqual([]);
  });
  it("takes another app's widget only when the step was the widget's own action, whoever has the same first word", () => {
    const other = [{ id: "plants.widget.water.v1", appId: "com.x.plants" }, { id: "habits.today.v1", appId: "com.x.habits" }];
    const own: LiveWidget[] = [{ appId: "com.x.plants", id: "water", action: "plants.widget.water.v1" }, { appId: "com.x.habits", id: "today", action: "habits.widget.x.v1" }];
    expect(liveWidgetsFor(run([step("plants.widget.water.v1")]), other, own)).toEqual([own[0]]);
    expect(liveWidgetsFor(run([step("habits.today.v1")]), other, own)).toEqual([]);
  });
});

describe("what is kept", () => {
  const ref = { run: "r1", app: "dev.mini.habits", widget: "today" };
  it("is which widget and where, and nothing it shows", () => {
    expect(readLiveCards([{ ...ref, data: { items: [{ title: "Private" }] }, title: "Private" }, { run: "r1" }, null, "x"])).toEqual([ref]);
    expect(readLiveCards([{ ...ref, input: { days: 3 } }])).toEqual([{ ...ref, input: { days: 3 } }]);
    expect(readLiveCards({ nope: 1 })).toEqual([]);
  });
  it("is each card once, the newest of too many, and goes with the chat", () => {
    expect(withCards([ref], [ref, { ...ref, run: "r2" }])).toHaveLength(2);
    const many = withCards([], Array.from({ length: LIVE_PER_CHAT + 3 }, (_, i) => ({ ...ref, run: `r${i}` })));
    expect(many).toHaveLength(LIVE_PER_CHAT);
    expect(many[0]?.run).toBe("r3");
    expect(withoutCard([ref, { ...ref, run: "r2" }], ref)).toEqual([{ ...ref, run: "r2" }]);
    expect(convKeys("c1")).toContain(K.liveCards("c1"));
  });
});

describe("taking a press back", () => {
  const acts = [{ id: "a.undo.v1", appId: "a", sideEffect: "local" as const }, { id: "a.send.v1", appId: "a", sideEffect: "external" as const }, { id: "b.undo.v1", appId: "b", sideEffect: "local" as const }];
  const press = { id: "a.tick.v1", undo: { id: "a.undo.v1", input: { n: 1 } } };
  it("goes by what the action answered, held to the same app and never something sent out", () => {
    expect(undoFor({ undo: { action: "a.undo.v1", input: { n: 2 } } }, press, "a", acts)).toEqual({ id: "a.undo.v1", input: { n: 2 } });
    // Another app's, or something sent out: not that one, so the button's own.
    expect(undoFor({ undo: { action: "b.undo.v1" } }, press, "a", acts)).toEqual(press.undo);
    expect(undoFor({ undo: { action: "a.send.v1" } }, { id: "a.tick.v1" }, "a", acts)).toBeUndefined();
    // The button's own may be the action that was pressed, on a board shared with a team too.
    expect(undoFor({}, { id: "a.send.v1", undo: { id: "a.send.v1" } }, "a", acts)).toEqual({ id: "a.send.v1" });
    expect(undoFor({}, { id: "a.tick.v1", undo: { id: "b.undo.v1" } }, "a", acts)).toBeUndefined();
    expect(undoFor({}, press, "a", acts)).toEqual(press.undo);
    expect(undoFor({ undo: null }, press, "a", acts)).toBeUndefined();
  });
});
