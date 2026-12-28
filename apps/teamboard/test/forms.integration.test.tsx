// @vitest-environment happy-dom
// Request forms with several people at once, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { BoardData, Task } from "../src/core";
import type { FormEntry } from "../src/forms";
import { team, until } from "../../../tools/e2e/two-people";

const BOARD = "dev.mini.teamboard", ID = "form.design-1", off = !process.env.MINI_E2E_BINARY;
document.hasFocus = () => true;
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });
type Team = Awaited<ReturnType<typeof team>>;
type Someone = ReturnType<Team["of"]>;

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  const toasts: string[] = [], problems: string[] = [], hear = new Set<(c: unknown) => void>();
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? () => {} : k === "toast" ? (x: string) => { toasts.push(x); } : k === "toastError" ? (x: string) => { problems.push(x); } : Reflect.get(t, k) });
  const on = (name: string, cb: (c: unknown) => void) => { if (name !== "command") return mini.on(name as never, cb as never); hear.add(cb); return () => { hear.delete(cb); }; };
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : k === "on" ? on : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini: seen }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  let there = true;
  const close = async () => { if (!there) return; there = false; await act(async () => { render(null, root); }); root.remove(); };
  leave.push(close);
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  // A menu is drawn beside the page, not in it.
  const button = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]"), ...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (name(b) === want || (b.matches(".rf-list button, [role=menuitem]") && name(b).startsWith(want))) && !b.disabled).at(-1);
  const say = (e: Error) => { throw new Error(`${e.message}\n${root.textContent}`); };
  const field = (label: string) => { const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label)); return (l?.htmlFor ? document.getElementById(l.htmlFor) : l?.querySelector("input")) as HTMLInputElement | null; };
  const page = {
    root, toasts, problems, close, button, field,
    press: async (want: string) => { const b = await until(want, () => button(want)).catch(say); await act(async () => { b?.click(); }); },
    write: async (label: string, text: string) => { const el = await until(label, () => field(label)).catch(say); if (el) await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(say),
    undo: async () => { await act(async () => { for (const cb of [...hear]) cb({ name: "toast.action", args: { action: "Undo" } }); }); },
    /** Request forms in the More menu. The menu puts it under "Set up this board" once it knows what this person may do, so that can come while it is open. */
    menu: async () => {
      await page.press("More");
      await until("Request forms", async () => {
        const group = page.button("Set up this board");
        if (!page.button("Request forms") && group?.getAttribute("aria-expanded") === "false") await act(async () => { group.click(); });
        return page.button("Request forms");
      }).catch(say);
      await page.press("Request forms");
    },
    forms: async () => { await page.menu(); await until("the forms", () => root.querySelector('[role="dialog"]')).catch(say); },
  };
  return page;
}

const design = (by: Someone, o: Partial<FormEntry> = {}): FormEntry => ({
  v: 1, name: "Design request", asks: [{ id: "q1", kind: "line", label: "What do you need?", need: true }, { id: "q2", kind: "line", label: "Where will it be used?" }], by: { id: by.id, name: by.name }, at: 5, ...o,
});
const formsOf = (m: Mini) => m.collab.room<FormEntry>("board.forms");
const tasksOf = async (t: Team, m: Mini, who: Someone) => (await m.portal.request<BoardData>(who.account, "GET", `projects/${t.project}/board`)).tasks;
/** The people, the page each has open, and a form that Asha made. */
async function start(people: Parameters<typeof team>[0]["people"], o: Partial<FormEntry> = {}) {
  const t = await team({ people, apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const asha = t.of("Asha"), a = await asha.mini(BOARD), room = await formsOf(a);
  await room.update(ID, design(asha, o));
  return { t, asha, a, room };
}

it.skipIf(off)("what somebody writes in a form stays while the form, a role or a name around it changes", async () => {
  const { t, asha, room } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD), pb = await pageOf(b);
  await pb.forms();
  await pb.press("Design request");
  await pb.write("What do you need?", "A poster");
  await pb.write("Where will it be used?", "At the fair in May");
  const kept = () => [pb.field("What do you need?")?.value, pb.field("Where will it be used?")?.value];

  await room.update(ID, design(asha, { about: "For anything that needs a designer.", at: 6 }));
  await pb.says("This form was changed while it was open.");
  expect(kept()).toEqual(["A poster", "At the fair in May"]);

  // The project gets another name, and Ben another role: Mini tells his open Board.
  await t.admin("PATCH", `/projects/${t.project}`, { name: "Spring launch" });
  await t.admin("POST", `/projects/${t.project}/members`, { userId: ben.id, role: "manager" });
  await ben.rescope(b);
  await new Promise((r) => setTimeout(r, 500));
  expect(kept()).toEqual(["A poster", "At the fair in May"]);

  await room.update(ID, design(asha, { shut: true, at: 7 }));
  await pb.says("This form takes no requests for now.");
  await room.remove(ID);
  await pb.says("Somebody removed this form while it was open.");
  expect(kept()).toEqual(["A poster", "At the fair in May"]);
  expect(await tasksOf(t, b, ben)).toEqual([]);
}, 90_000);

it.skipIf(off)("an answer does not turn up under another question", async () => {
  const { t, a } = await start(["Asha", "Ben"]);
  const pb = await pageOf(await t.of("Ben").mini(BOARD));
  await pb.forms();
  await pb.press("Design request");
  await pb.write("What do you need?", "A poster");
  await pb.write("Where will it be used?", "At the fair in May");
  const pa = await pageOf(a);
  await pa.forms();
  await pa.press("More for Design request");
  await pa.press("Change this form");
  await pa.press("Remove question 2");
  await pa.press("Add a question");
  await pa.write("Question 2", "Who pays for it?");
  await pa.press("Save changes");
  await pb.says("Who pays for it?");
  expect(pb.field("What do you need?")?.value).toBe("A poster");
  expect(pb.field("Who pays for it?")?.value).toBe("");
}, 90_000);

it.skipIf(off)("two people change one form: the first save stays, and neither loses what they wrote", async () => {
  const { t, a, room } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD), pb = await pageOf(b), pa = await pageOf(a);
  const edit = async (p: typeof pa) => { await p.forms(); await p.press("More for Design request"); await p.press("Change this form"); };
  await edit(pb);
  await pb.write("What it is for", "Ben's words");

  // Asha stops the form while Ben writes: his words are no change of hers.
  await pa.forms();
  await pa.press("More for Design request");
  await pa.press("Stop taking requests");
  await until("the form is shut", () => room.get(ID)?.value.shut);
  await pb.press("Save changes");
  await until("Ben's words and Asha's stop", () => { const f = room.get(ID)?.value; return f?.about === "Ben's words" && f.shut === true; }).catch((e: Error) => { throw new Error(`${e.message} ${pb.problems.join()}`); });

  // A change of the words themselves is not written over, and Ben's stay on his screen, whatever his role becomes.
  await pb.press("More for Design request");
  await pb.press("Change this form");
  await pb.write("What it is for", "Ben's second");
  await pa.press("More for Design request");
  await pa.press("Change this form");
  await pa.write("What it is for", "Asha's words");
  await pa.press("Save changes");
  await until("Asha's words", () => room.get(ID)?.value.about === "Asha's words");
  await pb.press("Save changes");
  await until("the reason", () => pb.problems.some((x) => x.includes("Somebody changed this form meanwhile")));
  expect(pb.field("What it is for")?.value).toBe("Ben's second");
  await t.admin("PATCH", `/projects/${t.project}`, { name: "Spring launch" });
  await ben.rescope(b);
  await new Promise((r) => setTimeout(r, 500));
  expect(pb.field("What it is for")?.value).toBe("Ben's second");
  await t.admin("POST", `/projects/${t.project}/members`, { userId: ben.id, role: "viewer" });
  await t.admin("POST", `/workspaces/${t.workspace}/members`, { userId: ben.id, role: "viewer" });
  await ben.rescope(b);
  await until("Ben only looks", () => { const s = b.collab.scope(); return s.role === "viewer"; });
  // The room is read again first, so the reason may take a second press.
  await until("the reason", async () => { await pb.press("Save changes"); await new Promise((r) => setTimeout(r, 300)); return pb.problems.some((x) => x.includes("You can only view this board now")); }).catch((e: Error) => { throw new Error(`${e.message}\n${pb.problems.join("\n")}`); });
  expect(pb.field("What it is for")?.value).toBe("Ben's second");
  expect(room.get(ID)?.value.about).toBe("Asha's words");
}, 90_000);

it.skipIf(off)("Undo brings a removed form back after its window is closed, and never over a teammate's change", async () => {
  const { t, a, room } = await start(["Asha", "Ben"]);
  const pa = await pageOf(a), other = await formsOf(await t.of("Ben").mini(BOARD));
  await pa.forms();
  await pa.press("More for Design request");
  await pa.press("Remove for everyone");
  await until("it is gone for Ben", () => !other.get(ID));
  await pa.press("Close");
  await pa.undo();
  await until("it is back for Ben", () => other.get(ID));

  await pa.forms();
  await pa.press("More for Design request");
  await pa.press("Stop taking requests");
  const shut = await until("it is shut for Ben", () => { const e = other.get(ID); return e?.value.shut && e; });
  await other.update(ID, { ...shut.value, about: "Ben's words", at: shut.value.at + 1 }, { ifSeq: shut.seq });
  await until("Ben's words", () => room.get(ID)?.value.about === "Ben's words");
  await pa.undo();
  await until("the reason", () => pa.problems.length);
  expect(room.get(ID)?.value).toMatchObject({ about: "Ben's words", shut: true });
}, 90_000);

it.skipIf(off)("a request written offline is sent once, when the person is back", async () => {
  const { t } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD), pb = await pageOf(b);
  await pb.forms();
  await pb.press("Design request");
  await pb.write("What do you need?", "A poster");
  await ben.offline();
  await pb.press("Send request");
  await until("“waits here”", () => pb.root.textContent?.includes("Your request waits here"), 40_000).catch((e: Error) => { throw new Error(`${e.message}\n${pb.root.textContent}`); });
  await ben.online();
  await until("“on the board”", () => pb.root.textContent?.includes("Your request is on the board"), 60_000).catch((e: Error) => { throw new Error(`${e.message}\n${pb.root.textContent}`); });
  expect((await tasksOf(t, b, ben)).map((x) => x.title)).toEqual(["A poster"]);
  await pb.press("Ask for something else");
  await pb.says("Your requests");
}, 120_000);

it.skipIf(off)("a request that waited while the board was closed is this person's request all the same, for everybody", async () => {
  const { t, a } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD), pb = await pageOf(b);
  await pb.forms();
  await pb.press("Design request");
  await pb.write("What do you need?", "A poster");
  await ben.offline();
  await pb.press("Send request");
  await until("“waits here”", () => pb.root.textContent?.includes("Your request waits here"), 40_000).catch((e: Error) => { throw new Error(`${e.message}\n${pb.root.textContent}`); });
  await pb.close();
  await ben.online();
  const again = await pageOf(b);
  await until("the task", async () => (await tasksOf(t, a, t.of("Asha"))).length, 60_000).catch((e: Error) => { throw new Error(`${e.message}\n${again.root.textContent}`); });
  const [task] = await tasksOf(t, b, ben), asks = await a.collab.room<{ person: string; form: { name: string } }>("board.requests"), follows = await a.collab.room("board.follows");
  await until("whose request it is", () => asks.entries().some((e) => e.id.includes(task?.id ?? "?") && e.value.person === ben.id && e.value.form.name === "Design request"), 30_000);
  await until("that Ben follows it", () => follows.entries().some((e) => e.id.includes(task?.id ?? "?") && e.id.includes(ben.id)), 30_000);
  expect(await tasksOf(t, b, ben)).toHaveLength(1);
}, 150_000);

it.skipIf(off)("another team's form that was shut or changed meanwhile is not sent to as it was", async () => {
  const { t, asha, a, room } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), other = (await t.admin("POST", `/workspaces/${t.workspace}/projects`, { name: "Website" })).project.id as string;
  await t.admin("POST", `/projects/${other}/members`, { userId: ben.id, role: "member" });
  // Ben's own Board is on Website; the form is on Launch, where Asha is.
  await ben.call("POST", `/accounts/${ben.account}/refresh`, {});
  const b = await ben.mini(BOARD);
  const context = { ...b.context, project: other };
  const pb = await pageOf(new Proxy(b, { get: (m, k) => k === "context" ? context : k === "collab" ? undefined : Reflect.get(m, k) }) as Mini);
  await pb.menu();
  await pb.press("Ask another team");
  await pb.press("Design request");
  await pb.write("What do you need?", "A poster");

  await room.update(ID, design(asha, { asks: [{ id: "q1", kind: "line", label: "What do you need?", need: true }, { id: "q9", kind: "line", label: "Who pays for it?", need: true }], at: 6 }));
  await pb.press("Send request");
  await pb.says("Who pays for it?");
  expect(pb.field("What do you need?")?.value).toBe("A poster");
  expect(await tasksOf(t, a, asha)).toEqual([]);
  await pb.write("Who pays for it?", "We do");
  await room.update(ID, design(asha, { shut: true, at: 7 }));
  await pb.press("Send request");
  await pb.says("This form takes no requests for now.");
  expect(pb.field("What do you need?")?.value).toBe("A poster");
  expect(await tasksOf(t, a, asha)).toEqual([]);
}, 90_000);

it.skipIf(off)("a request that was deleted and brought back is still its asker's", async () => {
  const { t, asha, a } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD);
  const { task } = await b.portal.request<{ task: Task }>(ben.account, "POST", `projects/${t.project}/tasks`, { title: "A poster" });
  const asks = await b.collab.room("board.requests");
  await asks.update(`r:${task.id}`, { t: "request", v: 1, task: task.id, person: ben.id, form: { id: ID, name: "Design request" }, at: Date.now() - 2 * 86_400_000 });
  await b.portal.request(ben.account, "POST", `projects/${t.project}/tasks`, { title: "Another" });
  const { reviewedDeletion } = await b.portal.request<{ reviewedDeletion: string }>(ben.account, "GET", `tasks/${task.id}/deletion-review`);
  await b.portal.request(ben.account, "POST", `tasks/${task.id}/deletion-review`, { reviewedDeletion });
  // Asha's Board tidies up what deleted tasks leave behind a few seconds after it opens.
  const pa = await pageOf(a);
  await pa.says("Another");
  await new Promise((r) => setTimeout(r, 5000));
  await a.portal.request(asha.account, "POST", `tasks/${task.id}/restore`, {});
  await until("it is back", async () => (await tasksOf(t, b, ben)).some((x) => x.id === task.id));
  expect(asks.get(`r:${task.id}`)).toBeTruthy();
}, 90_000);

it.skipIf(off)("two windows and a teammate ask at the same moment, and each request is there once with who asked", async () => {
  const { t, asha, a } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), pages = [await pageOf(await ben.mini(BOARD)), await pageOf(await ben.mini(BOARD)), await pageOf(a)];
  for (const [i, p] of pages.entries()) { await p.forms(); await p.press("Design request"); await p.write("What do you need?", `Poster ${i}`); }
  await Promise.all(pages.map((p) => p.press("Send request")));
  await Promise.all(pages.map((p) => p.says("Your request is on the board")));
  const made = await tasksOf(t, a, asha);
  expect(made.map((x) => x.title).sort()).toEqual(["Poster 0", "Poster 1", "Poster 2"]);
  const asks = await a.collab.room<{ person: string }>("board.requests");
  await until("who asked for each", () => asks.entries().length === 3);
  expect(made.map((x) => [x.title, asks.get(`r:${x.id}`)?.value.person]).sort()).toEqual([["Poster 0", ben.id], ["Poster 1", ben.id], ["Poster 2", asha.id]]);
}, 90_000);

it.skipIf(off)("a viewer and a guest read a form, and neither can send, change or remove it", async () => {
  const { t, asha, a, room } = await start(["Asha", { name: "Vic", role: "viewer" }, { name: "Gus", role: "guest" }]);
  for (const name of ["Vic", "Gus"]) {
    const who = t.of(name), m = await who.mini(BOARD), p = await pageOf(m);
    await p.forms();
    expect(p.button("New form")).toBeUndefined();
    expect(p.button("More for Design request")).toBeUndefined();
    await p.press("Design request");
    await p.says("You can view this board but not add to it");
    expect(p.button("Send request")).toBeUndefined();
    const ops = `orgs/${t.org}/collab/project/${t.project}/${BOARD}/board.forms/ops`;
    await expect(m.portal.request(who.account, "POST", ops, { ops: [{ op: "del", id: ID }] })).rejects.toBeTruthy();
    await expect(m.portal.request(who.account, "POST", `projects/${t.project}/tasks`, { title: "A poster" })).rejects.toBeTruthy();
    await p.close();
  }
  expect(room.get(ID)?.value.name).toBe("Design request");
  expect(await tasksOf(t, a, asha)).toEqual([]);
}, 90_000);

it.skipIf(off)("a form saved just as the network goes is not called saved, and what was written stays to save again", async () => {
  const { t, asha, a, room } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD), pb = await pageOf(b), about = () => room.get(ID)?.value.about;
  await pb.forms();
  await pb.press("More for Design request");
  await pb.press("Change this form");
  await pb.write("What it is for", "Ben's words");
  await ben.offline();
  await pb.press("Save changes");
  await until("an answer", () => pb.toasts.length + pb.problems.length, 40_000);
  expect(pb.toasts).toEqual([]);
  expect(pb.field("What it is for")?.value).toBe("Ben's words");
  await ben.online();
  await until("Ben is back", async () => tasksOf(t, b, ben).then(() => true), 40_000);
  await new Promise((r) => setTimeout(r, 1500));
  expect(about()).toBeUndefined(); // nothing goes out later by itself
  await until("it is saved", async () => { if (pb.button("Save changes")) await pb.press("Save changes"); await new Promise((r) => setTimeout(r, 300)); return about() === "Ben's words"; }).catch((e: Error) => { throw new Error(`${e.message}\n${pb.problems.join("\n")}`); });
  expect(await tasksOf(t, a, asha)).toEqual([]);

  // The same for one that is removed.
  await until("the list", () => pb.button("More for Design request"));
  await ben.offline();
  const said = pb.toasts.length;
  pb.problems.length = 0;
  await pb.press("More for Design request");
  await pb.press("Remove for everyone");
  await until("the reason", () => pb.problems.length || pb.toasts.length > said, 40_000);
  expect(pb.toasts.length).toBe(said);
  await ben.online();
  await new Promise((r) => setTimeout(r, 3000));
  expect(about()).toBe("Ben's words");
}, 120_000);

it.skipIf(off)("a request that is turned down: whoever asked is told why, sees it with their requests, and has it back after Undo", async () => {
  const { t, a } = await start([{ name: "Asha", role: "admin" }, "Ben", "Cy"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD), pb = await pageOf(b), pa = await pageOf(a);
  await pb.forms();
  await pb.press("Design request");
  await pb.write("What do you need?", "A poster");
  await pb.press("Send request");
  await pb.says("Your request is on the board");
  const task = await until("the task", async () => (await tasksOf(t, b, ben))[0]);

  // A task goes off a shared board by whoever made it or who can manage the workspace, so nobody else is offered it.
  const pc = await pageOf(await t.of("Cy").mini(BOARD)), cardOf = (p: typeof pa) => until("the card", () => p.root.querySelector<HTMLElement>(`[data-task="${task?.id}"]`));
  (await cardOf(pc))?.click();
  await pc.says("Status");
  expect([pc.button("Turn down"), pc.button("Delete")]).toEqual([undefined, undefined]);
  await pc.close();

  (await cardOf(pa))?.click();
  await pa.press("Turn down");
  await pa.write("Why?", "The print team does these.");
  await pa.press("Turn down");
  await pa.says("Turned down, Ben is told");
  await until("it is off the board", async () => (await tasksOf(t, b, ben)).length === 0);
  await pb.press("Ask for something else");
  await pb.says("Not taken on");
  await pb.says("Asha: “The print team does these.”");
  const told = async () => { const out: string[] = []; for (const c of await b.messages.conversations()) out.push(...(await b.messages.open(c.id).history()).map((m) => m.body)); return out.join("\n"); };
  await until("Ben is told", async () => (await told()).includes("Not taken on: “The print team does these.”"));

  await pa.press("Undo Z");
  await until("it is on the board again", async () => (await tasksOf(t, b, ben)).some((x) => x.id === task?.id));
  await until("nobody reads that it was turned down", () => !pb.root.textContent?.includes("Not taken on"));
  await until("Ben hears that it is back", async () => (await told()).includes("It is back on the board."));
}, 90_000);

it.skipIf(off)("what came in: two people take one request at once, one has it, everyone sees who, and whoever asked is told", async () => {
  const { t, a } = await start(["Asha", "Ben", "Cy"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD), pb = await pageOf(b);
  await pb.forms();
  await pb.press("Design request");
  await pb.write("What do you need?", "A poster");
  await pb.press("Send request");
  await pb.says("Your request is on the board");
  const pa = await pageOf(a), pc = await pageOf(await t.of("Cy").mini(BOARD));
  for (const p of [pa, pc]) { await p.press("What came in: 1 request nobody has picked up. It has waited less than an hour."); await p.says("1 request nobody has picked up."); await p.says("Design request, asked by Ben"); }
  await Promise.all([pa, pc].map((p) => p.press("Take it: “A poster”")));
  const task = await until("somebody has it", async () => (await tasksOf(t, b, ben)).find((x) => x.assignee));
  const [has, not, name] = task?.assigneeLabel === "Asha" ? [pa, pc, "Asha"] : [pc, pa, "Cy"];
  await has.says("With you");
  await not.says(`With ${name}`);
  await until("the first is told it worked, the other that it did not", () => has.toasts.includes("“A poster” is with you now") && not.problems.length > 0);
  expect([has.problems, not.toasts]).toEqual([[], []]);
  expect(not.problems).toEqual([`${name} was first: “A poster” is with them now.`]);
  await new Promise((r) => setTimeout(r, 1000));
  expect((await tasksOf(t, b, ben)).map((x) => x.assigneeLabel)).toEqual([name]);
  const told = async () => { const out: string[] = []; for (const c of await b.messages.conversations()) out.push(...(await b.messages.open(c.id).history()).map((m) => m.body)); return out.join("\n"); };
  await until("Ben is told", async () => (await told()).includes(`Now with ${name}.`));
  await until("nothing waits on Ben's board", () => !pb.button("What came in: 1 request nobody has picked up. It has waited less than an hour."));
}, 90_000);
