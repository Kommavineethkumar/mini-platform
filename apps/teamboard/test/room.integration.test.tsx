// @vitest-environment happy-dom
// Who has room (Labs) with nothing pretended: a real Portal, a real Mini for each person, and Schedule beside the Board. Asha
// sees who is away and busy and what they have on another board, and hands a task on. Vic may only look, and Gia is a guest.
// Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { dayString, type Task } from "../src/core";

const BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule", HOUR = 3_600_000;
/** Today and the days after it, in this computer's own time, as the Board counts them. */
const day = (n: number): string => { const d = new Date(); d.setDate(d.getDate() + n); return dayString(d); };

/** The Board as one person, Who has room open on it: its own copy of every module, over that person's `mini`. */
async function roomOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini }));
  const [{ render, h }, { act }, { Board }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/Board")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Board, { ctx: mini.context as never }), root); });
  const press = async (what: string, find: () => HTMLElement | null | undefined) => { const el = await until(what, find); await act(async () => { el.click(); }); };
  const named = (name: string, of = "button, [role=menuitem]") => () => [...document.querySelectorAll<HTMLElement>(of)].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  await until("the board", () => root.querySelector("[data-task]"));
  await press("More", named("More"));
  await press("Who has room", named("Who has room"));
  const view = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Who has room"]');
  const row = (name: string) => [...(view()?.querySelectorAll<HTMLElement>(".whr-row") ?? [])].find((r) => r.querySelector(".whr-name")?.textContent?.startsWith(name));
  return {
    view, row,
    says: (name: string, words: string) => until(`${name}: “${words}”`, () => row(name)?.textContent?.includes(words)).catch((e) => { throw new Error(`${e.message}\n${view()?.textContent}`); }),
    number: (name: string, words: string) => press(words, () => [...(row(name)?.querySelectorAll<HTMLElement>(".whr-num") ?? [])].find((b) => b.textContent === words)),
    hands: () => [...(view()?.querySelectorAll<HTMLElement>("button") ?? [])].filter((b) => /^Hand “/.test(b.getAttribute("aria-label") ?? "")),
    hand: async (title: string, to: string) => {
      await press(`Hand “${title}”`, () => [...(view()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith(`Hand “${title}” to`)));
      await press(to, () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.querySelector(".t")?.textContent === to));
    },
    /** What is said beside each name in the list a task is handed over from. */
    choices: async (title: string) => {
      const open = () => [...(view()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith(`Hand “${title}” to`));
      await press(title, open);
      await until("the list", () => document.querySelector('[role="option"]'));
      const said = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
      await press(title, open);
      return said;
    },
    end: async () => { await act(async () => { render(null, root); }); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("days away, busy time and other boards stand beside each person, and a task is handed on from there", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cal", { name: "Vic", role: "viewer" }, { name: "Gia", role: "guest" }], apps: [BOARD, SCHEDULE], project: "Launch" });
  const pages: { end: () => Promise<void> }[] = [];
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal");
    const settings = { labsWhoHasRoom: true };
    const [a, b, bs] = await Promise.all([asha.mini(BOARD, settings), ben.mini(BOARD), ben.mini(SCHEDULE)]);
    const post = async (path: string, body: object) => (await a.portal.request<{ task: Task }>(asha.account, "POST", path, body)).task;
    const page = await post(`projects/${t.project}/tasks`, { title: "Release page", assignee: `user:${ben.id}`, due: day(2) });
    await post(`projects/${t.project}/tasks`, { title: "Poster" });
    // The workspace's own board is another board than its project's.
    await post(`workspaces/${t.workspace}/tasks`, { title: "Order paper", assignee: `user:${ben.id}` });

    // Ben shares days away, a meeting with the team, and keeps one thing to himself.
    const at = new Date(); at.setDate(at.getDate() + 1); at.setHours(10, 0, 0, 0);
    const [days, shared, own] = await Promise.all([bs.collab.room("schedule-away"), bs.collab.room("schedule"), bs.collab.room("schedule-private", { scope: "personal" })]);
    await days.update(`trip~${ben.id}`, { from: day(2), to: day(4), name: "Ben", words: "Knee operation", cover: { id: cal.id, name: "Cal" } } as never);
    await shared.update("plan-1", { title: "Pay review for Dov", kind: "meeting", start: +at, end: +at + 2 * HOUR, host: { id: ben.id, name: "Ben" }, attendees: [] } as never);
    await own.update("mine-1", { title: "Interview elsewhere", kind: "event", start: +at + 4 * HOUR, end: +at + 5 * HOUR } as never);

    // Schedule answers from what it keeps on each person's own computer. Until it has been open there, Asha is told that, not that nobody is away.
    const early = await roomOf(a); pages.push(early);
    await until("the way to Schedule", () => early.view()?.textContent?.includes("open this team's Schedule once on this computer"));
    expect(early.row("Ben")?.textContent).not.toContain("Away");
    await early.end(); pages.pop();
    for (const who of [asha, t.of("Vic"), t.of("Gia")]) {
      const s = await who.mini(SCHEDULE), kept = await Promise.all([s.collab.room("schedule-away"), s.collab.room("schedule")]);
      await until(`${who.name}'s Schedule`, () => kept.every((r) => r.entries().length === 1));
    }

    const pa = await roomOf(a); pages.push(pa);
    // No event names Cal, so Schedule gives an id alone and the board knows the name.
    await pa.says("Ben", "Cal covers");
    await pa.says("Ben", "1 on another board");
    expect(pa.row("Ben")?.querySelector('[aria-label*="busy 2 h"]'), pa.row("Ben")?.innerHTML).toBeTruthy();
    for (const kept of ["Knee operation", "Pay review", "Interview"]) expect(document.body.innerHTML).not.toContain(kept);

    // Asha looks at what Ben has, sees he is away when it is due, and gives it to Cal; Cal is told, Ben's list is one shorter.
    await pa.number("Ben", "1 open");
    const choices = await pa.choices("Release page");
    expect(choices.some((c) => c.startsWith("Cal"))).toBe(true);
    expect(choices.some((c) => c.startsWith("Vic") || c.startsWith("Gia"))).toBe(false); // neither may take a task
    await pa.hand("Release page", "Cal");
    await until("Cal to have it", async () => (await b.portal.request<{ task: Task }>(ben.account, "GET", `tasks/${page.id}`)).task.assignee === `user:${cal.id}`);
    await pa.says("Cal", "1 open");
    const c = await cal.mini(BOARD);
    await until("Cal to be told", async () => (await c.portal.request<{ notifications: { taskId?: string }[] }>(cal.account, "GET", `orgs/${t.org}/notifications`)).notifications.some((n) => n.taskId === page.id));
    // Ben shows as away beside his name where the other task is given out.
    expect((await pa.choices("Poster")).find((x) => x.startsWith("Ben"))).toContain("Away");
    await pa.end(); pages.pop();

    // Vic sees the same and can hand nothing over. So does Gia: a guest of this workspace may open its own board too, so it counts for her.
    const pv = await roomOf(await t.of("Vic").mini(BOARD, settings)); pages.push(pv);
    await pv.says("Ben", "Cal covers");
    expect(pv.hands()).toEqual([]);
    await pv.end(); pages.pop();
    const pg = await roomOf(await t.of("Gia").mini(BOARD, settings)); pages.push(pg);
    await pg.says("Cal", "1 open");
    await pg.says("Ben", "1 on another board");
    expect(pg.hands()).toEqual([]);
  } finally { for (const p of pages) await p.end(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 120_000);
