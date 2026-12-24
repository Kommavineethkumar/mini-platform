// @vitest-environment happy-dom
// Asha hands Ben several tasks before some time off, each with their own Mini and one Portal between them.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import type { Comment, MyTask } from "../src/core";

const BOARD = "dev.mini.teamboard";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** My tasks as one person sees it, over their real `mini`. */
async function mineOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (importOriginal) => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { MyTasks }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/MyTasks")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(MyTasks, { ctx: mini.context as never }), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  // A menu is drawn beside the page, not in it.
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]"), ...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name && !b.disabled).at(-1);
  return {
    root,
    press: async (name: string) => { const b = await until(name, () => button(name)); await act(async () => { b.click(); }); },
    choose: async (name: string) => { const o = await until(name, () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((x) => x.textContent === name)); await act(async () => { o.click(); }); },
    all: async () => { const b = await until("Give all to", () => root.querySelector<HTMLButtonElement>(".hm-form .mini-listbox")); await act(async () => { b.click(); }); },
    know: async (words: string) => { const el = await until("the shared line", () => root.querySelector<HTMLTextAreaElement>(".hm-form textarea")); await act(async () => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); },
    unfold: async () => { const d = await until("Handed to others", () => root.querySelector<HTMLDetailsElement>("details.handed")); await act(async () => { d.open = true; d.dispatchEvent(new Event("toggle")); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("several tasks go over in one press, are answered in one press, and come back", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD)]);
    const call = <T,>(m: Mini, who: typeof asha, method: "GET" | "POST" | "PATCH", path: string, body?: unknown) => m.portal.request<T>(who.account, method, path, body);
    const board = await call<{ board: { columns: { id: string }[] } }>(a, asha, "GET", `projects/${t.project}/board`);
    const make = async (title: string) => (await call<{ task: { id: string } }>(a, asha, "POST", `projects/${t.project}/tasks`, { title, assignee: `user:${asha.id}`, column: board.board.columns[1]?.id })).task.id;
    const page = await make("Release page"), poster = await make("Poster"), plan = await make("Plan");
    const comments = async (id: string) => (await call<{ comments: Comment[] }>(a, asha, "GET", `tasks/${id}/comments`)).comments.map((c) => c.body);
    const holder = async (id: string) => (await call<{ task: MyTask }>(a, asha, "GET", `tasks/${id}`)).task.assignee;

    const pa = await mineOf(a);
    await pa.press("More");
    await pa.press("Hand over my work");
    await pa.all();
    const offered = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    expect(offered).toContain("Ben");
    expect(offered).not.toContain("Vic"); // a viewer cannot take a task
    await pa.choose("Ben");
    await pa.know("Away until 5 January");
    await pa.says("Ben will be told about 3 tasks.");
    // Ben takes one of them before Asha presses.
    await call(b, ben, "PATCH", `tasks/${plan}`, { assignee: `user:${ben.id}` });
    await pa.press("Hand over 3 tasks");
    await pa.says("2 tasks handed over. 1 task was not changed.");
    expect(await comments(page)).toEqual([`Handed over to @{${ben.id}}.\nGood to know: Away until 5 January`]);
    expect(await comments(plan)).toEqual([]);
    await pa.press("Done");

    const pb = await mineOf(b);
    await pb.says("Asha handed you 2 tasks");
    await pb.says("Away until 5 January");
    // One comes back before it was answered; the other is answered, then asked for.
    await pa.unfold();
    await pa.press("Take it back: Poster");
    await pa.press("Take it back");
    await until("Poster is Asha's", async () => (await holder(poster)) === `user:${asha.id}` && (await comments(poster)).length === 2);
    expect((await comments(poster)).at(-1)).toBe(`Taking this back. @{${ben.id}}`);
    await call(b, ben, "POST", `tasks/${page}/comments`, { body: `I have this. @{${asha.id}}` });
    await pa.press("Refresh my tasks");
    await pa.press("Ask for it back: Release page");
    await pa.press("Ask Ben");
    await pa.says("You asked Ben for it back");
    expect(await holder(page)).toBe(`user:${ben.id}`);
    expect((await call<{ notifications: { kind: string; taskId?: string; body: string }[] }>(b, ben, "GET", `orgs/${t.org}/notifications`)).notifications.some((n) => n.taskId === page && n.body === `Can I have this back? @{${ben.id}}`)).toBe(true);

    await call(a, asha, "PATCH", `tasks/${poster}`, { assignee: `user:${ben.id}` });
    await call(a, asha, "POST", `tasks/${poster}/comments`, { body: `Handed over to @{${ben.id}}.` });
    const extra = await make("Extra");
    await call(a, asha, "PATCH", `tasks/${extra}`, { assignee: `user:${ben.id}` });
    await call(a, asha, "POST", `tasks/${extra}/comments`, { body: `Handed over to @{${ben.id}}.` });
    await until("the group is Poster and Extra", () => { const g = pb.root.querySelector(".hm-card")?.textContent ?? ""; return g.includes("Extra") && g.includes("Poster") && !g.includes("Release page"); });
    await pb.press("I have both of these");
    await until("both are answered", async () => (await comments(poster)).at(-1) === `I have this. @{${asha.id}}` && (await comments(extra)).at(-1) === `I have this. @{${asha.id}}`);

    // Back at work: Asha sees what came of the two that went in that press, and asks for the one Ben has.
    await pa.press("More");
    await pa.press("Back to work");
    await pa.says("You handed over 2 tasks today.");
    await pa.says("You asked Ben for it back");
    const tick = await until("the box of Poster", () => [...pa.root.querySelectorAll("label.mini-check")].find((l) => l.textContent?.startsWith("Poster"))?.querySelector("input"));
    tick.click();
    await pa.press("Ask for 1 task");
    await pa.says("You asked for 1 task.");
    expect((await comments(poster)).at(-1)).toBe(`Can I have this back? @{${ben.id}}`);
    expect(await holder(poster)).toBe(`user:${ben.id}`);
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("one person with two windows hands the same tasks to two people at once: one gets each, with the only note", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cy"], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cy = t.of("Cy"), a = await asha.mini(BOARD), other = await asha.mini(BOARD);
    const ask = <T,>(method: "GET" | "POST", path: string, body?: unknown) => a.portal.request<T>(asha.account, method, path, body);
    const { board } = await ask<{ board: { columns: { id: string }[] } }>("GET", `projects/${t.project}/board`);
    const make = async (title: string) => (await ask<{ task: { id: string } }>("POST", `projects/${t.project}/tasks`, { title, assignee: `user:${asha.id}`, column: board.columns[1]?.id })).task.id;
    const ids = [await make("Poster"), await make("Leaflet")];
    const pages = [await mineOf(a), await mineOf(other)];
    for (const [i, p] of pages.entries()) {
      await p.press("More");
      await p.press("Hand over my work");
      await p.all();
      await p.choose(i ? "Cy" : "Ben");
      await p.says(`${i ? "Cy" : "Ben"} will be told about 2 tasks.`);
    }
    await Promise.all(pages.map((p) => p.press("Hand over 2 tasks")));
    await until("both windows to be done", () => pages.every((p) => p.root.querySelectorAll('.hm-state[data-at="done"], .hm-state[data-at="kept"]').length === 2)).catch((e) => { throw new Error(`${e.message}\n${pages.map((p) => p.root.textContent).join("\n")}`); });
    for (const id of ids) {
      const { assignee } = (await ask<{ task: MyTask }>("GET", `tasks/${id}`)).task, to = assignee === `user:${ben.id}` ? ben : cy;
      expect(assignee).toBe(`user:${to.id}`);
      expect((await ask<{ comments: Comment[] }>("GET", `tasks/${id}/comments`)).comments.map((c) => c.body)).toEqual([`Handed over to @{${to.id}}.`]);
    }
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);
