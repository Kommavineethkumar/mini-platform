import { describe, expect, it } from "vitest";
import { BUILTIN, type Recipe } from "../src/core";
import { type Listed, leavesBehind, needsModel, openAppsOf } from "../src/needs";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const by = (id: string): Recipe => { const r = BUILTIN.find((x) => x.id === id); if (!r) throw new Error(id); return r; };

it("needs a model only for a part the agent does, and says nothing it does not know", () => {
  expect(needsModel(by("plan-tomorrow"), false)).toBe(false);
  expect(needsModel(by("summarise-page"), false)).toBe(true);
  for (const r of BUILTIN) for (const m of [null, true]) expect(needsModel(r, m)).toBe(false);
});

const reads = (appId: string, ...ids: string[]): Listed[] => ids.map((id) => ({ id, appId, sideEffect: "none", handler: "worker" }));
const LIST: Listed[] = [
  ...reads("dev.mini.schedule", "schedule.events.list.v1"), ...reads("dev.mini.notes", "notes.todos.dated.v1"),
  { id: "browser.open.v1", appId: "dev.mini.browser", sideEffect: "local", handler: "ui" }, { id: "platform.notify.v1", appId: "dev.mini.platform", sideEffect: "local", handler: "worker" },
  ...reads("dev.mini.browser", "browser.read.v1"), ...reads("dev.mini.terminal", "terminal.sessions.v1"),
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local", handler: "worker" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete a note", sideEffect: "destructive", handler: "worker" },
  { id: "terminal.output.v1", appId: "dev.mini.terminal", sideEffect: "none", handler: "ui" },
  { id: "browser.navigate.v1", appId: "dev.mini.browser", title: "Open a page", sideEffect: "local", handler: "ui" },
  { id: "browser.page.compare.v1", appId: "dev.mini.browser", sideEffect: "local", handler: "ui" },
  { id: "mail.send.v1", appId: "x.mail", appName: "Mail", title: "Send a mail", sideEffect: "external", handler: "worker" },
];

describe("what it leaves behind", () => {
  it("says it from the steps, and from what the agent may do", () => {
    expect(leavesBehind(by("plan-tomorrow"), LIST)).toBe("A new note in Notes.");
    expect(leavesBehind(by("summarise-page"), LIST)).toBe("A new note in Notes. You see the answer in the Agent.");
    expect(leavesBehind(by("open-my-pages"), LIST)).toBe("New tabs in the Browser.");
    expect(leavesBehind(by("explain-terminal-error"), LIST)).toBe("Only an answer in the Agent. Nothing else is changed.");
    expect(leavesBehind(by("watch-page"), LIST)).toBe("The page's words, kept in the Browser to compare next time.");
    expect(leavesBehind({ steps: [{ action: "mail.send.v1" }], prompt: "", actions: ["mail.*"], mode: "full" }, LIST)).toBe("What “Send a mail” changes in Mail.");
    expect(leavesBehind(by("plan-tomorrow"), [])).toBe("");
    // Notes isn't here: no claim that nothing is changed.
    const noNotes = LIST.filter((a) => a.appId !== "dev.mini.notes");
    expect(noNotes.length).toBeLessThan(LIST.length);
    expect(leavesBehind(by("plan-tomorrow"), noNotes)).toBe("");
    expect(leavesBehind(by("summarise-page"), noNotes)).toBe("");
  });
  it("knows which app must be open for a step to be answered", () => {
    expect(openAppsOf(by("watch-page"), LIST)).toEqual(["dev.mini.browser"]);
    expect(openAppsOf(by("plan-tomorrow"), LIST)).toEqual([]);
  });
});

describe("the recipes for the days to come", () => {
  it.each(["plan-tomorrow", "week-ahead"])("%s reads the two lists and writes one note", async (id) => {
    const made: string[] = [];
    const { ctx } = fakeCtx({
      actions: [
        { id: "schedule.events.list.v1", appId: "dev.mini.schedule", sideEffect: "none" }, { id: "notes.todos.dated.v1", appId: "dev.mini.notes", sideEffect: "none" },
        { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
      ],
      invoke: async (action: string, input: { from: string; to: string; text: string }) => {
        if (action === "schedule.events.list.v1") { expect(input.from).toMatch(/^\d{4}-\d\d-\d\d$/); return { events: [{ title: "Call Asha", start: `${input.to}T09:00`, end: `${input.to}T09:30` }] }; }
        if (action === "notes.todos.dated.v1") { expect(input.from < input.to).toBe(true); return { todos: [{ text: "Send the invoice", due: input.to, note: "Client" }], more: false }; }
        made.push(input.text); return { id: "n1" };
      },
    } as never);
    const run = await worker["recipes.run.v1"]({ id, tzOffsetMinutes: 0 }, ctx);
    expect(run.status).toBe("ok"); // Without the Board, too.
    expect(made).toHaveLength(1);
    expect(made[0]).toContain("Call Asha");
    expect(made[0]).toContain("Send the invoice (in Client)");
    expect(made[0]).not.toContain("{{");
  });
});
