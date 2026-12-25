// @vitest-environment happy-dom
// "Remember where things went" (labs.wentto): ids only, on this device, for the item's own app, and nothing while it should not.
import type { IntentHandler } from "@mini/types";
import { beforeEach, describe, expect, it } from "vitest";
import { presenting } from "./audience";
import { labWentTo } from "./labSignals";
import { eventTaps } from "./store";
import { MOST, madeKind, recordWent, wentFrom, wireWentTo } from "./wentTo";

const NOTES = "dev.mini.notes", KEY = "mini.wentTo.v1";
const board: IntentHandler = { id: "dev.mini.teamboard/teamboard.task.create.v1", appId: "dev.mini.teamboard", appName: "Board", title: "Add as tasks", intent: "share.text", kind: "action", action: "teamboard.task.create.v1", icon: "" };
const schedule: IntentHandler = { id: "dev.mini.schedule/view:main", appId: "dev.mini.schedule", appName: "Schedule", title: "Add to Schedule", intent: "share.text", kind: "view", view: "main", icon: "" };
const back = (id: string) => ({ view: "main", params: { noteId: id } });
const send = (id: string, handler: IntentHandler, more: Partial<Parameters<typeof recordWent>[0]> = {}, at?: number) =>
  recordWent({ from: NOTES, ws: "w1", intent: "share.text", data: { title: "Secret plan", text: "Call Rosa at 09:12", back: back(id) }, handler, ...more }, at);
const task = { open: { view: "main", params: { task: "t1" } } };
const stored = () => localStorage.getItem(KEY) ?? "";
wireWentTo(() => true);

beforeEach(() => { localStorage.clear(); presenting.value = false; labWentTo.value = true; });

describe("remembering", () => {
  it("knows what was made from an item and what opens it, the latest first", () => {
    send("n1", board, task, 1); send("n1", schedule, {}, 2); send("n2", schedule, {}, 3);
    expect(wentFrom(NOTES, "w1", ["n1"], false)).toMatchObject([{ to: "dev.mini.schedule" }, { to: "dev.mini.teamboard", kind: "task", view: "main", params: { task: "t1" } }]);
    for (const k of ["kind", "view", "params"]) expect(wentFrom(NOTES, "w1", ["n1"], false)[0]).not.toHaveProperty(k);
  });

  it("puts what was sent last first, also when both went in the same moment", () => {
    send("n1", board, task, 5); send("n1", schedule, {}, 5);
    expect(wentFrom(NOTES, "w1", ["n1"], false).map((w) => w.to)).toEqual(["dev.mini.schedule", "dev.mini.teamboard"]);
  });

  it("never keeps a title, a text or an id that could be read", () => {
    send("My notes/Secret plan.md", board, { open: { view: "main", params: { path: "My notes/Rosa.md" } } });
    expect(stored()).toContain("dev.mini.teamboard");
    expect(stored()).not.toMatch(/Secret|Rosa|09:12|plan|\.md/);
    // What was made cannot be opened by plain ids, so only its app is.
    expect(wentFrom(NOTES, "w1", ["My notes/Secret plan.md"], false)[0]).not.toHaveProperty("params");
  });

  it("says once that it went to the same app again, and keeps each thing that was made", () => {
    send("n1", schedule, {}, 1); send("n1", schedule, {}, 2);
    send("n1", board, task, 3); send("n1", board, { open: { view: "main", params: { task: "t2" } } }, 4);
    expect(wentFrom(NOTES, "w1", ["n1"], false).map((w) => w.at)).toEqual([4, 3, 2]);
  });

  it("is capped, and damaged storage is nothing remembered", () => {
    for (let i = 0; i < MOST + 5; i++) send(`n${i}`, schedule, {}, i + 1);
    expect(JSON.parse(stored())).toHaveLength(MOST);
    localStorage.setItem(KEY, JSON.stringify([{ from: NOTES }, 4, { from: NOTES, ids: ["a"], ws: "w1", to: "x", at: 1, params: { a: "two words" } }]));
    expect(wentFrom(NOTES, "w1", ["n1"], true)).toEqual([]);
    localStorage.setItem(KEY, "{oops");
    expect(send("n1", schedule)).toBe(true);
  });
});

describe("refused", () => {
  it("another app's items, another workspace's, and an item that was not named", () => {
    send("n1", board, task);
    expect(wentFrom("acme.other", "w1", ["n1"], false)).toEqual([]);
    expect(wentFrom(NOTES, "w2", ["n1"], false)).toEqual([]);
    expect(wentFrom(NOTES, "w1", ["n1", "n2"], false)).toEqual([]);
    expect(wentFrom(NOTES, "w1", [], false)).toEqual([]);
  });

  it("what the person sent from the launcher is not told to the app it is in", () => {
    send("n1", board, { ...task, own: true });
    expect(wentFrom(NOTES, "w1", ["n1"], false)).toEqual([]);
    expect(wentFrom(NOTES, "w1", ["n1"], true)).toHaveLength(1);
  });

  it("with the lab off nothing is kept, and turning it off forgets what was", () => {
    send("n1", board, task);
    labWentTo.value = false;
    expect(stored()).toBe("");
    expect(send("n1", board, task)).toBe(false);
    expect(stored()).toBe("");
  });

  it("while presenting nothing is kept or told", () => {
    send("n1", board, task);
    presenting.value = true;
    expect(send("n2", board, task)).toBe(false);
    expect(wentFrom(NOTES, "w1", ["n1"], true)).toEqual([]);
    presenting.value = false;
    expect(wentFrom(NOTES, "w1", ["n1"], true)).toHaveLength(1);
    expect(wentFrom(NOTES, "w1", ["n2"], true)).toEqual([]);
  });

  it("an app that is uninstalled takes its own along; one that is only switched off does not", () => {
    send("n1", board, task); send("n1", schedule);
    const say = (change: string) => { for (const tap of eventTaps) tap({ type: "apps.changed", appId: "dev.mini.teamboard", change } as never); };
    say("disabled");
    expect(wentFrom(NOTES, "w1", ["n1"], true)).toHaveLength(2);
    say("uninstalled");
    expect(wentFrom(NOTES, "w1", ["n1"], true).map((w) => w.to)).toEqual(["dev.mini.schedule"]);
  });

  it("a send with no way back, with no workspace, or to itself", () => {
    expect(send("n1", board, { data: { text: "x" } })).toBe(false);
    expect(send("n1", board, { ws: undefined })).toBe(false);
    expect(send("n1", { ...board, appId: NOTES })).toBe(false);
  });
});

it("says what was made only when it is sure", () => {
  expect(madeKind("create.event", { kind: "action" })).toBe("event");
  expect(madeKind("share.url", { kind: "action", action: "teamboard.task.create.v1" })).toBe("task");
  expect(madeKind("share.text", { kind: "action", action: "acme.thing.do.v1" })).toBeNull();
  expect(madeKind("create.event", { kind: "view" })).toBeNull();
});
