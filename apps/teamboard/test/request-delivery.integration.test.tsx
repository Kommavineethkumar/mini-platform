// @vitest-environment happy-dom
// A request from the form to its answer, with several people at once, each with their own Mini and one Portal between them:
// tools/e2e/two-people.ts. Asha asks, Ben makes it and links it, Asha says whether it is what was needed, and Cy and Vic look on.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { ASKED_WORDS, finishedBody } from "@mini/briefs/handover";
import type { BoardData, Comment, Task } from "../src/core";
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
  const problems: string[] = [];
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? () => {} : k === "toastError" ? (x: string) => { problems.push(x); } : Reflect.get(t, k) });
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini: seen }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  let there = true;
  const close = async () => { if (!there) return; there = false; await act(async () => { render(null, root); }); root.remove(); };
  leave.push(close);
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]"), ...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (name(b) === want || (b.matches(".rf-list button, [role=menuitem], .work-row") && name(b).startsWith(want))) && !b.disabled).at(-1);
  const why = (e: Error) => { throw new Error(`${e.message}\n${root.textContent}\n${problems.join("\n")}`); };
  const type = async (what: string, find: () => HTMLInputElement | HTMLTextAreaElement | null | undefined, text: string) => {
    const el = await until(what, find).catch(why);
    await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const card = (title: string) => [...root.querySelectorAll<HTMLElement>("[data-task]")].find((c) => c.querySelector(".t-title")?.textContent === title);
  const page = {
    root, problems, close, button, card, type,
    press: async (want: string) => { const b = await until(want, () => button(want)).catch(why); await act(async () => { b.click(); }); },
    write: (label: string, text: string) => type(label, () => { const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label)); return (l?.htmlFor ? document.getElementById(l.htmlFor) : l?.querySelector("input,textarea")) as HTMLInputElement | null; }, text),
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text), 30_000).catch(why),
    open: async (title: string) => { const c = await until(title, () => card(title)).catch(why); await act(async () => { c.click(); }); await until("the sheet", () => root.querySelector("#ts-col")).catch(why); },
    key: async (title: string, key: string) => { const c = await until(title, () => card(title)).catch(why); await act(async () => { c.focus(); c.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true })); }); },
    forms: async () => { await page.press("More"); await page.press("Request forms"); await until("the forms", () => root.querySelector('[role="dialog"]')).catch(why); },
  };
  return page;
}
type Page = Awaited<ReturnType<typeof pageOf>>;

const form = (by: Someone): FormEntry => ({ v: 1, name: "Design request", asks: [{ id: "q1", kind: "line", label: "What do you need?", need: true }], by: { id: by.id, name: by.name }, at: 5 });
const read = (m: Mini, who: Someone, id: string) => m.portal.request<{ task: Task; comments: Comment[] }>(who.account, "GET", `tasks/${id}`);
const saidOn = async (m: Mini, who: Someone, id: string) => (await read(m, who, id)).comments.map((c) => c.body);
/** What this person was told in the channels the Board keeps. */
const toldIn = async (m: Mini): Promise<string[]> => { const out: string[] = []; for (const c of await m.messages.conversations()) out.push(...(await m.messages.open(c.id).history()).map((x) => x.body)); return out; };
/** Moves the card to the last column, one step at a time, as the keyboard does. */
async function finish(p: Page, m: Mini, who: Someone, project: string | undefined, task: Task) {
  const { columns } = (await m.portal.request<BoardData>(who.account, "GET", `projects/${project}/board`)).board;
  for (let i = columns.findIndex((c) => c.id === task.column) + 1; i < columns.length; i++) {
    await p.key(task.title, "ArrowRight");
    await until(`column ${i}`, async () => (await read(m, who, task.id)).task.column === columns[i]?.id);
    await new Promise((r) => setTimeout(r, 200));
  }
}

it.skipIf(off)("a request is taken, made in another app, sent back once, and then it is what was needed: for everybody, and each is told once", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cy", { name: "Vic", role: "viewer" }], apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const [asha, ben, cy, vic] = ["Asha", "Ben", "Cy", "Vic"].map((n) => t.of(n)) as [Someone, Someone, Someone, Someone];
  const [a, b, c, v] = await Promise.all([asha, ben, cy, vic].map((p) => p.mini(BOARD))) as [Mini, Mini, Mini, Mini];
  await (await a.collab.room<FormEntry>("board.forms")).update(ID, form(ben));

  const pa = await pageOf(a);
  await pa.forms();
  await pa.press("Design request");
  await pa.write("What do you need?", "Fair poster");
  await pa.press("Send request");
  await pa.says("Your request is on the board");
  await pa.press("Ask for something else");
  await pa.says("Nobody has it");

  // Ben takes it, and links the page it was made on.
  const pb = await pageOf(b);
  await pb.press("What came in: 1 request nobody has picked up. It has waited less than an hour.");
  await pb.press("Take it: “Fair poster”");
  await pb.says("With you");
  await pb.press("Close");
  await pa.says("Ben has it");
  const task = (await b.portal.request<BoardData>(ben.account, "GET", `projects/${t.project}/board`)).tasks[0] as Task;
  await pb.open("Fair poster");
  await pb.press("Link something…");
  await pb.type("the finder", () => pb.root.querySelector<HTMLInputElement>('[aria-label^="Find a note"]'), "https://example.com/fair-poster");
  await until("the page", () => pb.root.querySelector(".work-row"));
  await pb.press("example.com");
  await until("it is linked", async () => (await b.collab.room("board.work")).entries().length === 1);
  for (let i = 0; i < 2; i++) await pb.press("Close");
  await until("what was made, with her requests", () => pa.root.querySelector(".rf-made")?.textContent?.includes("example.com"));
  await until("Asha is told of it", async () => (await toldIn(a)).filter((x) => x.includes("Linked “")).length === 1);

  // Done, with the page in the message.
  const last = (await b.portal.request<BoardData>(ben.account, "GET", `projects/${t.project}/board`)).board.columns.at(-1)?.id;
  await finish(pb, b, ben, t.project, task);
  await until("the offer", () => pb.root.querySelector(".done-tell")?.textContent?.includes("Asha"));
  await pb.type("what was done", () => pb.root.querySelector<HTMLInputElement>(".done-tell input"), "Two sizes.");
  await pb.press("Tell them");
  await pb.says("Told Asha");
  expect((await saidOn(b, ben, task.id)).at(-1)).toMatch(new RegExp(`^Finished\\. @\\{${asha.id}\\}\\nTwo sizes\\.\\nLinked: .*example\\.com`));
  await pa.says(ASKED_WORDS);
  await until("the question in her inbox", async () => (await toldIn(a)).filter((x) => x.includes(ASKED_WORDS)).length === 1);

  // Only the asker is asked. Cy sees that it is finished, and Vic, who only looks, is offered nothing.
  const pc = await pageOf(c), pv = await pageOf(v);
  for (const p of [pc, pv, pb]) {
    await p.open("Fair poster");
    await p.says("Two sizes.");
    expect([p.button("This is it"), p.button("Not quite…"), p.button("Looks good")]).toEqual([undefined, undefined, undefined]);
  }

  await pa.press("Not quite…");
  await pa.write("What is missing?", "The date is missing.");
  await pa.press("Send it back");
  await until("it is open again and still with Ben", async () => { const x = (await read(b, ben, task.id)).task; return x.column !== last && x.assigneeLabel === "Ben"; });
  await pb.says("Asha says this is not quite it yet");
  await pb.says("The date is missing.");
  await pc.says("Asha said what is missing: The date is missing.");
  await until("the row says so", () => !pa.button("This is it") && pa.root.querySelector(".rf-req")?.textContent?.includes("You said what is missing"));

  // Ben adds it, and this time says nothing more: the question comes all the same.
  await pb.press("Close");
  const open = (await read(b, ben, task.id)).task;
  await finish(pb, b, ben, t.project, open);
  await pa.says(ASKED_WORDS);
  await pa.press("This is it");
  await pa.says("You said that this is it");
  for (const p of [pc, pv]) await p.says("Asha asked for this and says this is it");
  await pb.open("Fair poster");
  await pb.says("Asha asked for this and says this is it");
  const all = await saidOn(b, ben, task.id);
  expect(all.filter((x) => x.startsWith("Not finished yet.")).length).toBe(1);
  expect(all.filter((x) => x.startsWith("Looks good.")).length).toBe(1);
  expect([pa.problems, pb.problems]).toEqual([[], []]);
}, 180_000);

it.skipIf(off)("whoever handed it on is not asked as well: the asker's answer settles it, also from another team", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cy"], apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const asha = t.of("Asha"), ben = t.of("Ben"), cy = t.of("Cy");
  const other = (await t.admin("POST", `/workspaces/${t.workspace}/projects`, { name: "Website" })).project.id as string;
  await t.admin("POST", `/projects/${other}/members`, { userId: asha.id, role: "member" });
  await asha.call("POST", `/accounts/${asha.account}/refresh`, {});
  const [a, b, c] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD), cy.mini(BOARD)]);
  await (await b.collab.room<FormEntry>("board.forms")).update(ID, form(ben));

  // Asha's own Board is Website; what she asks for goes to Launch.
  const context = { ...a.context, project: other };
  const hers = new Proxy(a, { get: (m, k) => k === "context" ? context : k === "collab" ? undefined : Reflect.get(m, k) }) as Mini;
  let pa = await pageOf(hers);
  await pa.press("More");
  await pa.press("Request forms");
  await pa.press("Ask another team");
  await pa.press("Design request");
  await pa.write("What do you need?", "Site banner");
  await pa.press("Send request");
  const task = await until("the task", async () => (await b.portal.request<BoardData>(ben.account, "GET", `projects/${t.project}/board`)).tasks[0]);

  // Cy hands it to Ben, who finishes it.
  await c.portal.request(cy.account, "PATCH", `tasks/${task.id}`, { assignee: `user:${ben.id}` });
  await c.portal.request(cy.account, "POST", `tasks/${task.id}/comments`, { body: `@{${ben.id}} Please take this one.` });
  const done = (await b.portal.request<BoardData>(ben.account, "GET", `projects/${t.project}/board`)).board.columns.at(-1)?.id;
  await b.portal.request(ben.account, "PATCH", `tasks/${task.id}`, { column: done });
  await b.portal.request(ben.account, "POST", `tasks/${task.id}/comments`, { body: finishedBody([cy.id, asha.id], "It is live.") });

  await pa.close();
  pa = await pageOf(hers);
  await pa.press("More");
  await pa.press("Request forms");
  await pa.press("Ask another team");
  await pa.says("Your requests to other teams");
  await pa.says(ASKED_WORDS);
  await pa.press("This is it");
  await pa.says("You said that this is it");
  expect((await saidOn(b, ben, task.id)).filter((x) => x.startsWith("Looks good."))).toEqual([`Looks good. @{${ben.id}}`]);

  const pc = await pageOf(c);
  await pc.open("Site banner");
  await pc.says("Asha asked for this and says this is it");
  expect([pc.button("Looks good"), pc.button("Not finished yet…")]).toEqual([undefined, undefined]);
}, 150_000);

it.skipIf(off)("a guest who only reads the board and the asker who may no longer write are offered no answer", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Gus", role: "guest" }], apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const asha = t.of("Asha"), ben = t.of("Ben"), gus = t.of("Gus");
  const [a, b, g] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD), gus.mini(BOARD)]);
  const columns = (await b.portal.request<BoardData>(ben.account, "GET", `projects/${t.project}/board`)).board.columns;
  const { task } = await a.portal.request<{ task: Task }>(asha.account, "POST", `projects/${t.project}/tasks`, { title: "Fair poster", assignee: `user:${ben.id}` });
  await (await a.collab.room("board.requests")).update(`r:${task.id}`, { t: "request", v: 1, task: task.id, person: asha.id, form: { id: ID, name: "Design request" }, at: Date.now() });
  await b.portal.request(ben.account, "PATCH", `tasks/${task.id}`, { column: columns.at(-1)?.id });
  await b.portal.request(ben.account, "POST", `tasks/${task.id}/comments`, { body: finishedBody([asha.id], "Two sizes.") });
  await t.admin("POST", `/projects/${t.project}/members`, { userId: asha.id, role: "viewer" });
  await t.admin("POST", `/workspaces/${t.workspace}/members`, { userId: asha.id, role: "viewer" });
  await asha.rescope(a);
  for (const m of [a, g]) {
    const p = await pageOf(m);
    await p.open("Fair poster");
    await p.says("Two sizes.");
    expect([p.button("This is it"), p.button("Not quite…")]).toEqual([undefined, undefined]);
    await p.close();
  }
}, 90_000);
