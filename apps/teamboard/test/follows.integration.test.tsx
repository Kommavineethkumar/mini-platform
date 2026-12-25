// @vitest-environment happy-dom
// Following a task with several people at once, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { Task } from "../src/core";
import { followKey, followOf } from "../src/follows";
import { team, until } from "../../../tools/e2e/two-people";

const BOARD = "dev.mini.teamboard", off = !process.env.MINI_E2E_BINARY;
document.hasFocus = () => true;
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });
type Someone = ReturnType<Awaited<ReturnType<typeof team>>["of"]>;

/** The Board as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  const toasts: string[] = [];
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? () => {} : k === "toast" || k === "toastError" ? (x: string) => { toasts.push(x); } : Reflect.get(t, k) });
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini: seen }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const say = (e: Error) => { throw new Error(`${e.message}\n${toasts.join("\n")}\n${root.textContent}`); };
  const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
  const button = (want: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === want && !b.disabled).at(-1);
  return {
    root, toasts, card, button,
    open: async (id: string) => { const c = await until("the card", () => card(id)).catch(say); await act(async () => { c?.click(); }); await until("the task", () => root.querySelector(".sheet-sub")).catch(say); },
    press: async (want: string) => { const b = await until(want, () => button(want)).catch(say); await act(async () => { b?.click(); }); },
    move: async (id: string) => { const c = await until("the card", () => card(id)).catch(say); await act(async () => { c?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true })); }); },
    write: async (label: string, text: string) => { const el = await until(label, () => root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)).catch(say); await act(async () => { if (el) { el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); } }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(say),
  };
}

async function start(people: Parameters<typeof team>[0]["people"]) {
  const t = await team({ people, apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const asha = t.of("Asha"), a = await asha.mini(BOARD);
  const { task } = await a.portal.request<{ task: Task }>(asha.account, "POST", `projects/${t.project}/tasks`, { title: "Poster" });
  const now = async () => (await a.portal.request<{ task: Task }>(asha.account, "GET", `tasks/${task.id}`)).task;
  /** What somebody's inbox holds, the oldest first, without the link. */
  const inbox = async (m: Mini, who: Someone) => (await m.portal.request<{ notifications: { body: string }[] }>(who.account, "GET", `orgs/${t.org}/notifications`)).notifications.map((n) => n.body.split("\n")[0] ?? "").reverse();
  const follow = async (m: Mini, who: Someone) => { const room = await m.collab.room("board.follows"); await room.update(followKey(task.id, who.id), followOf(task.id, who.id, Date.now())); room.close(); };
  return { t, asha, a, task, now, inbox, follow };
}
const quietFor = (ms: number) => new Promise((r) => setTimeout(r, ms));

it.skipIf(off)("each follower is told once of what happens, and whoever is told by the Portal itself is not told twice", async () => {
  const { t, asha, a, task, now, inbox, follow } = await start(["Asha", "Ben", "Cy", { name: "Vic", role: "viewer" }]);
  const ben = t.of("Ben"), cy = t.of("Cy"), vic = t.of("Vic");
  const [b, c, v] = await Promise.all([ben.mini(BOARD), cy.mini(BOARD), vic.mini(BOARD)]);
  const pa = await pageOf(a), pb = await pageOf(b), pv = await pageOf(v);
  await Promise.all([pa.open(task.id), pb.open(task.id), pv.open(task.id)]);
  await pb.press("Follow this task"); await pa.press("Follow this task");
  await follow(c, cy);
  await pa.says("You, Ben and Cy follow this");
  await pv.says("Ben, Asha and Cy follow this");
  expect(pv.button("Follow this task")).toBeUndefined();

  await pa.move(task.id);
  await until("the move", async () => (await now()).column !== task.column);
  await until("both to be told", async () => (await inbox(b, ben)).length && (await inbox(c, cy)).length);
  await pa.write("Write a comment", `Ready for @{${ben.id}}`);
  await pa.press("Post comment");
  await until("both to be told of the comment", async () => (await inbox(b, ben)).length > 1 && (await inbox(c, cy)).length > 1);
  await quietFor(1500);
  const names = `For those who follow this task: @{user:${ben.id}} @{user:${cy.id}}`;
  expect(await inbox(c, cy)).toEqual([`Moved from To do to Doing. ${names}`, `@{user:${cy.id}}: New comment: “Ready for Ben”`]);
  // The Portal tells Ben of a comment that names him.
  expect(await inbox(b, ben)).toEqual([`Moved from To do to Doing. ${names}`, `Ready for @{${ben.id}}`]);
  expect([await inbox(a, asha), await inbox(v, vic)]).toEqual([[], []]);
}, 90_000);

it.skipIf(off)("a follower is told of what two people do to one task in the same moment, each once", async () => {
  const { t, a, task, now, inbox, follow } = await start(["Asha", "Ben", "Cy"]);
  const ben = t.of("Ben"), cy = t.of("Cy"), [b, c] = await Promise.all([ben.mini(BOARD), cy.mini(BOARD)]);
  await follow(c, cy);
  const pa = await pageOf(a), pb = await pageOf(b);
  await Promise.all([pa.open(task.id), pb.open(task.id)]);
  await pa.says("Cy follows this"); await pb.says("Cy follows this");
  await pb.write("Write a comment", "Pictures are in");
  await Promise.all([pa.move(task.id), pb.press("Post comment")]);
  await until("both messages", async () => (await inbox(c, cy)).length > 1);
  await quietFor(1500);
  expect((await inbox(c, cy)).sort()).toEqual([`@{user:${cy.id}}: Moved from To do to Doing.`, `@{user:${cy.id}}: New comment: “Pictures are in”`]);
  expect((await now()).column).not.toBe(task.column);
}, 90_000);

it.skipIf(off)("a move made offline tells the followers once, when it is saved", async () => {
  const { t, asha, a, task, now, inbox, follow } = await start(["Asha", "Ben"]);
  const ben = t.of("Ben"), b = await ben.mini(BOARD);
  await follow(b, ben);
  const pa = await pageOf(a);
  await pa.open(task.id); await pa.says("Ben follows this");
  await asha.offline();
  await quietFor(1500);
  await pa.move(task.id);
  await pa.says("Doing · Launch");
  await quietFor(1000);
  expect(await inbox(b, ben)).toEqual([]);
  await asha.online();
  await until("the move", async () => (await now()).column !== task.column, 40000);
  await until("Ben to be told", async () => (await inbox(b, ben)).length, 20000);
  await quietFor(1500);
  expect(await inbox(b, ben)).toEqual([`@{user:${ben.id}}: Moved from To do to Doing.`]);
}, 120_000);
