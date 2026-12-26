// The request forms for the agent, the CLI and Mini's launcher (formActions.ts), against the fake portal.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { FOLLOW_ROOM } from "../src/follows";
import { FORMS_ROOM, REQUESTS_ROOM, entriesOf, formOfKey, refusalKey, refusalOf, type FormEntry } from "../src/forms";
import worker, { capClient } from "../src/worker";
import { ME, PRIYA, fakePortal } from "./fake-portal";

const list = worker["teamboard.forms.list.v1"], send = worker["teamboard.request.send.v1"], launch = worker["teamboard.launcher.forms.v1"];
const DESIGN: FormEntry = {
  v: 1, name: "Design request", about: "For anything that needs a designer.", by: { id: PRIYA.id, name: PRIYA.name }, give: { id: PRIYA.id, name: PRIYA.name }, column: { id: "doing", name: "Doing" }, label: "Design", at: 1,
  asks: [{ id: "q1", kind: "line", label: "What do you need?", need: true }, { id: "q2", kind: "choice", label: "How big is it?", need: true, choices: ["Small", "Large"] }, { id: "q3", kind: "due", label: "When do you need it?" }, { id: "q4", kind: "yes", label: "Customers will see it" }],
};
type P = ReturnType<typeof fakePortal>; type C = ReturnType<P["ctxFor"]>;
const room = (name: string, project = "prj_1") => `/orgs/org_1/collab/project/${project}/dev.mini.teamboard/${name}`;
const add = (ctx: C, id: string, value: unknown, project?: string) => capClient(ctx).request("POST", `${room(FORMS_ROOM, project)}/ops`, { ops: [{ op: "set", id, value, ifSeq: 0 }] });
const read = async (ctx: C, name: string) => entriesOf(await capClient(ctx).request("GET", room(name)));
async function setUp(o?: Parameters<typeof fakePortal>[0]) {
  const p = fakePortal(o), ctx = p.ctxFor();
  await add(ctx, "form.design-1", DESIGN);
  await add(ctx, "form.closed-1", { ...DESIGN, name: "Old one", shut: true });
  p.calls.length = 0;
  return { p, ctx };
}

describe("teamboard.forms.list.v1", () => {
  it("says what each form asks, where it goes and who will see the answers", async () => {
    const { ctx } = await setUp(), r = await list({}, ctx);
    expect(r.forms.map((f) => [f.name, f.closed])).toEqual([["Design request", undefined], ["Old one", true]]);
    expect(r.forms[0]).toMatchObject({ id: "form.design-1", goesTo: "Doing", givenTo: PRIYA.name });
    expect(r.forms[0]?.questions[1]).toEqual({ id: "q2", question: "How big is it?", kind: "Pick from a list", needed: true, choices: ["Small", "Large"] });
    expect(r.forms[0]?.seenBy).toContain("Everyone who can open the Mini 1.4 board will see your answers");
    expect([r.mine, r.canSend]).toEqual([[], true]);
  });

  it("refuses a project of another workspace before it reads any form there, and a personal board", async () => {
    const { p, ctx } = await setUp({ elsewhere: ["prj_9"] });
    await expect(list({ project: "prj_9" }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    await expect(send({ project: "prj_9", form: "Design request", answers: {} }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    expect(p.calls.filter((c) => c.path.includes("collab"))).toEqual([]);
    await expect(list({}, p.ctxFor({ kind: "user" }, { workspace: "local:ws_1" } as never))).rejects.toThrow(/personal/);
  });
});

describe("teamboard.request.send.v1", () => {
  it("makes the task, says who asked and has them follow it", async () => {
    const { p, ctx } = await setUp();
    const r = await send({ form: "design request", answers: { "What do you need?": "A banner", q2: "small", "when do you need it?": "2099-01-02", q4: true } }, ctx);
    expect(r).toMatchObject({ follows: true, listed: true, task: { title: "A banner", columnId: "doing", assignee: PRIYA.name, due: "2099-01-02", labels: ["Design"] } });
    expect(r.seenBy).toContain("the Mini 1.4 board");
    expect(p.tasks[0]?.notes).toContain("How big is it?\nSmall");
    expect(p.tasks[0]?.notes).toContain("Customers will see it\nYes");
    expect(await read(ctx, REQUESTS_ROOM)).toMatchObject([{ id: `r:${r.task.id}`, by: ME.id, value: { person: ME.id, form: { id: "form.design-1", name: "Design request" } } }]);
    expect(await read(ctx, FOLLOW_ROOM)).toMatchObject([{ id: `f:${r.task.id}:${ME.id}` }]);
    expect((await list({}, ctx)).mine).toMatchObject([{ task: r.task.id, title: "A banner", form: "Design request", column: "Doing", done: false }]);
    // The team did not take it on: the task is gone, and the reason is there.
    p.tasks.splice(0);
    await capClient(ctx).request("POST", `${room(REQUESTS_ROOM)}/ops`, { ops: [{ op: "set", id: refusalKey(r.task.id), value: refusalOf({ id: r.task.id, title: "A banner" }, "No budget.", ME, Date.now()), ifSeq: 0 }] });
    expect((await list({}, ctx)).mine).toMatchObject([{ task: r.task.id, title: "A banner", column: "Not taken on", done: false, turnedDown: { by: ME.name, why: "No budget." } }]);
  });

  it("says which app or agent sent it", async () => {
    const { p } = await setUp();
    await send({ form: "form.design-1", answers: { q1: "A banner", q2: "Large" } }, p.ctxFor({ kind: "agent", runId: "run_1", appId: "dev.mini.agent" }));
    expect(p.tasks[0]?.via).toBe("Mini agent");
  });

  it("makes nothing when an answer is missing, is none of the choices or is to no question of the form", async () => {
    const { p, ctx } = await setUp(), form = "form.design-1";
    await expect(send({ form, answers: { q2: "Small" } }, ctx)).rejects.toThrow(/“What do you need\?” \(q1\): This one needs an answer\./);
    await expect(send({ form, answers: { q1: "A", q2: "Medium" } }, ctx)).rejects.toThrow(/takes one of: Small, Large/);
    await expect(send({ form, answers: { q1: "A", q2: "Small", q3: "soon" } }, ctx)).rejects.toThrow(/takes a day like/);
    await expect(send({ form, answers: { q1: "A", q2: "Small", q3: "2020-01-01" } }, ctx)).rejects.toThrow(/This day has passed/);
    await expect(send({ form, answers: { q1: "A", q2: "Small", q4: "maybe" } }, ctx)).rejects.toThrow(/takes yes or no/);
    await expect(send({ form, answers: { q1: "A", q2: "Small", colour: "blue" } }, ctx)).rejects.toThrow(/no question “colour”.*What do you need\? \(q1\)/);
    await expect(send({ form: "Print", answers: {} }, ctx)).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("Design request") });
    await expect(send({ form: "Old one", answers: {} }, ctx)).rejects.toThrow(/takes no requests for now/);
    expect(p.tasks).toEqual([]);
  });

  it("tells somebody who may only view the board that they can't send", async () => {
    const p = fakePortal({ canWrite: false }), ctx = p.ctxFor();
    await expect(send({ form: "form.design-1", answers: {} }, ctx)).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("Ask for access") });
    expect(p.calls.every((c) => c.method === "GET")).toBe(true);
    expect((await list({}, ctx)).canSend).toBe(false);
  });
});

describe("Make a request in the launcher", () => {
  const items = (a: unknown) => { expect(checkLauncherScreen(a)).toBeNull(); return (a as { items: LauncherItem[] }).items; };
  it("lists the open forms, and picking one opens it on the board", async () => {
    expect(launcherCommandsOf(manifest).find((c) => c.id === "request")).toMatchObject({ mode: "screen", action: "teamboard.launcher.forms.v1" });
    const { ctx } = await setUp(), rows = items(await launch({}, ctx)), open = rows[0]?.actions?.[0];
    expect(rows.map((r) => r.title)).toEqual(["Design request"]);
    expect(open).toMatchObject({ do: "open", params: { requestForm: "form.design-1" } });
    expect(open && launcherActionAllowed(manifest, open)).toBe(true);
  });
  it("says so when there is none, and on a personal board", async () => {
    const p = fakePortal();
    expect(await launch({}, p.ctxFor())).toMatchObject({ items: [], empty: { title: "No request forms here" } });
    const mine = await launch({}, p.ctxFor({ kind: "user" }, { workspace: "local:ws_1" } as never));
    expect(checkLauncherScreen(mine)).toBeNull();
    expect(mine).toMatchObject({ empty: { title: "This is a personal board" } });
  });
});

it("reads a form's id from a link, and nothing else", () => {
  expect(formOfKey("form.design-1")).toBe("form.design-1");
  for (const key of ["task:t1", "form.", "form.UPPER-1", "form.design-1 x", "view.abcdef"]) expect(formOfKey(key)).toBeUndefined();
});
