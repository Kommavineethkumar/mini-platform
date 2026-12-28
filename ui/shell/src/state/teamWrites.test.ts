// @vitest-environment happy-dom
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { isForTheClock } from "./backstage";
import { appCollabMode, setAppCollabMode } from "./collabScope";
import { contexts } from "./store";
import { goalsNow } from "./startGoals";
import { mayMake, mayRun, mayWriteInFront, newLabel, runnable } from "./teamWrites";

const APPS = join(__dirname, "../../../../apps");
const manifests = readdirSync(APPS).flatMap((d) => { try { return [JSON.parse(readFileSync(join(APPS, d, "manifest.json"), "utf8")) as { actions?: { id: string; sideEffect?: string }[] }]; } catch { return []; } });
const every = manifests.flatMap((m) => m.actions ?? []), all = every.filter((a) => !isForTheClock(a.id));

type Roles = { org?: string; ws?: string; prj?: string };
const at = (roles: Roles, project = false, own = false) => {
  contexts.value = {
    local: [{ id: "home", name: "Home" }],
    accounts: [{ id: "acc", portalUrl: "https://portal.example", user: { id: "u1", email: "asha@example.com", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: roles.org ?? "member", workspaces: [{ id: "ws", name: "Studio", ...(roles.ws ? { role: roles.ws } : {}), projects: [{ id: "prj", name: "Launch", ...(roles.prj ? { role: roles.prj } : {}) }] }] }] }],
    active: own ? { workspace: "home" } : { account: "acc", org: "org", workspace: "ws", ...(project ? { project: "prj" } : {}) },
  } as unknown as ContextsTree;
};
const left = () => runnable(all).map((a) => a.id);
const gone = () => all.map((a) => a.id).filter((id) => !mayRun({ id }));

afterEach(() => { contexts.value = null; appCollabMode.value = {}; });

const TASK = "teamboard.task.create.v1", SEND = "platform.team.message.send.v1", STATUS = "platform.team.status.set.v1", CHECKIN = "checkin.post.v1", ASK = "platform.team.question.ask.v1";

describe("what a person may run here", () => {
  it("leaves out a collection run that only Mini's schedule may start, in every place, and keeps the person's own", () => {
    const check = () => { const ids = runnable(every).map((a) => a.id); expect(ids).not.toContain("testing.watch.run.v1"); expect(ids).toContain("testing.run.v1"); };
    expect(every.map((a) => a.id)).toContain("testing.watch.run.v1");
    check(); at({ ws: "member" }); check(); at({ org: "guest" }, false, true); check();
  });
  it("is everything for a member, in a workspace of their own, and before a place is known", () => {
    expect(runnable(all)).toBe(all);
    // What is only kept in a workspace of their own is refused to everybody in a team's.
    const own = ["canvas.notes.add.v1", "checkin.goal.say.v1", "checkin.highlight.set.v1", "creative.card.change.v1", "creative.card.edit.v1", "creative.cards.add.v1", "creative.idea.add.v1", "creative.session.start.v1", "teamboard.import.v1"];
    at({ ws: "member" }); expect(gone().sort()).toEqual(own);
    at({ ws: "member", prj: "member" }, true); expect(gone().sort()).toEqual(own);
    at({ org: "guest" }, false, true); expect(runnable(all)).toBe(all);
  });
  it("leaves out every team write for a guest, and keeps what is read and what is their own", () => {
    at({ org: "guest" });
    const ids = left();
    for (const id of [TASK, "teamboard.task.update.v1", "teamboard.task.comment.v1", "teamboard.request.send.v1", "teamboard.launcher.forms.v1", SEND, STATUS, ASK]) expect(ids).not.toContain(id);
    for (const id of ["notes.create.v1", "notes.todo.add.v1", "schedule.event.create.v1", "teamboard.tasks.list.v1", "platform.team.items.v1", "platform.team.search.v1", CHECKIN]) expect(ids).toContain(id);
    // Nothing that only reads is ever left out, but for the forms to pick one from: picking one is the start of a request.
    expect(all.filter((a) => a.sideEffect === "none" && !ids.includes(a.id)).map((a) => a.id)).toEqual(["teamboard.launcher.forms.v1"]);
    // A new way to write to the team needs a place in one of the lists.
    expect(all.filter((a) => a.id.startsWith("platform.team.") && a.sideEffect !== "none").map((a) => a.id).filter((id) => ids.includes(id))).toEqual([]);
  });
  it("leaves out what an app writes in a list the team shares, and an organisation page for a guest", () => {
    const shared = every.filter((a) => /\.team\./.test(a.id) && a.sideEffect === "external" && !/^(platform|browser\.team\.watch)\./.test(a.id)).map((a) => a.id);
    expect(shared).toContain("chores.team.add.v1");
    const write = [...shared, "browser.page.teamAdd.v1", "browser.site.teamNote.v1", "schedule.meeting.point.add.v1", "capital.promote.teamboard.v1"];
    at({ ws: "viewer" });
    expect(write.filter((id) => mayRun({ id }))).toEqual([]);
    expect(mayRun({ id: "portal.page.publish.v1" })).toBe(true);
    for (const id of ["chores.add.v1", "sharedcosts.cost.add.v1", "chores.team.v1"]) expect(mayRun({ id })).toBe(true);
    at({ org: "guest" });
    expect(write.filter((id) => mayRun({ id }))).toEqual([]);
    expect(mayRun({ id: "portal.page.publish.v1" })).toBe(false);
  });
  it("starts no project board for somebody who may only look", () => {
    at({ ws: "viewer" }); expect(mayWriteInFront()).toBe(false);
    expect(goalsNow().map((g) => g.id)).not.toContain("project");
    at({ ws: "member" }); expect(mayWriteInFront()).toBe(true);
  });
  it("lets a viewer still write to a teammate", () => {
    at({ ws: "viewer" });
    expect(mayRun({ id: SEND })).toBe(true);
    for (const id of [TASK, STATUS, ASK]) expect(mayRun({ id })).toBe(false);
  });
  it("goes by the project for what is the project's, and by its workspace for a status", () => {
    at({ ws: "member", prj: "viewer" }, true);
    for (const id of [TASK, CHECKIN, ASK]) expect(mayRun({ id })).toBe(false);
    expect(mayRun({ id: STATUS })).toBe(true);
  });
  it("begins a note or a task only where the person may write, and in a personal copy", () => {
    const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard";
    for (const roles of [{ org: "guest" }, { ws: "viewer" }]) {
      at(roles);
      expect([NOTES, BOARD].map(mayMake)).toEqual([false, false]);
      expect(mayRun({ id: "notes.new.v1" })).toBe(false);
      // A canvas board is the person's own until they share it.
      expect(mayMake("dev.mini.canvas")).toBe(true);
      expect(mayMake("dev.mini.creative")).toBe(false);
      setAppCollabMode(NOTES, "personal");
      expect([NOTES, BOARD].map(mayMake)).toEqual([true, false]);
      expect(mayRun({ id: "notes.new.v1" })).toBe(true);
      setAppCollabMode(NOTES, "team");
    }
    at({ ws: "member" });
    expect([NOTES, BOARD].map(mayMake)).toEqual([true, true]);
  });
  it("gives an app's New a name only where it can be used", () => {
    const board = { id: "dev.mini.teamboard", manifest: JSON.parse(readFileSync(join(APPS, "teamboard/manifest.json"), "utf8")) };
    at({ ws: "member" }); expect(newLabel(board)).toBe("New task");
    at({ ws: "viewer" }); expect(newLabel(board)).toBeNull();
    expect(newLabel({ id: "dev.test.plain", manifest: {} })).toBeNull();
  });
  it("names only actions that there are", () => {
    at({ org: "guest", prj: "viewer" }, true);
    expect(gone().length).toBeGreaterThan(20);
    for (const id of [TASK, SEND, STATUS, CHECKIN, ASK]) expect(gone()).toContain(id);
  });
});
