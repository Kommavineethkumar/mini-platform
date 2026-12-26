// @vitest-environment happy-dom
// Two people, each with their own Mini, the real Board app and one Portal between them (tools/e2e/two-people.ts): Asha makes a task
// from a card, Ben sees where it stands, the Board keeps the way back to that very card, and Ben's card says Done once it is. Then
// the next session of its kind: what is done on the Board stays behind, and the rest comes once with its task, whoever presses.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import type { Opening, SessionInfo } from "../src/model";

const APP = "dev.mini.creative", BOARD = "dev.mini.teamboard";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The session's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function sessionOf(mini: Mini, opening: Opening = { session: "offsite", title: "Offsite", kind: "brainstorm" }, sessions: { id: string; value: SessionInfo }[] = []) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { Session }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/Session")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Session, { opening, sessions, onBack: () => {} }), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const card = (id: string) => root.querySelector<HTMLElement>(`[data-card="${id}"]`);
  return {
    root, chip: (id: string) => card(id)?.querySelector(".card-task")?.textContent ?? null,
    act: async (run: () => void) => { await act(async () => run()); },
    key: async (id: string, key: string) => { const c = await until("the card", () => card(id)); await act(async () => { c.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); }); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a card becomes one task on the team's Board, everyone sees where it stands, and the task knows its card", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    const by = a.collab.scope().self ?? { id: "", name: "" }, at = Date.now() - 60_000;
    await (await a.collab.room("sessions")).update("offsite", { title: "Offsite", kind: "brainstorm", by, at });
    await (await a.collab.room("s.offsite")).update("c1", { t: "card", text: "Book the boat", lane: "decided", by, at });
    const [pa, pb] = [await sessionOf(a), await sessionOf(b)];
    const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((x) => x.textContent?.trim() === name);

    // T makes one as soon as the Board has been heard of.
    await until("the dialog", async () => { if (!button("Create task")) await pa.key("c1", "t"); return button("Create task"); });
    await until("Ben in the list of people", () => [...document.querySelectorAll('[role="dialog"] option')].some((x) => x.textContent === "Ben"));
    await pa.act(() => { const who = document.querySelector<HTMLSelectElement>('[role="dialog"] select'); if (who) { who.value = ben.id; who.dispatchEvent(new Event("change", { bubbles: true })); } });
    await pa.act(() => button("Create task")?.click());
    await until("the chip on Asha's card", () => pa.chip("c1")?.startsWith("Ben · "));
    await until("the chip on Ben's card", () => pb.chip("c1")?.startsWith("Ben · "));

    // One task, with the way back to this card and not to the session as a whole.
    const { tasks, board } = await ben.action("teamboard.tasks.list.v1", {});
    expect(tasks.map((x: { title: string }) => x.title)).toEqual(["Book the boat"]);
    const back = { session: "offsite", title: "Offsite", kind: "brainstorm" };
    expect(await ben.action("teamboard.work.tasks.v1", { from: "creative", back: { ...back, card: "c1" } })).toMatchObject({ total: 1, tasks: [{ id: tasks[0].id, assignee: "Ben" }] });
    expect(await ben.action("teamboard.work.tasks.v1", { from: "creative", back })).toMatchObject({ total: 0 });

    // Done on the Board: the card says so once the person comes back to it.
    await ben.action("teamboard.task.update.v1", { id: tasks[0].id, column: board.columns.at(-1).id });
    await new Promise((r) => setTimeout(r, 3100));
    await pb.act(() => { window.dispatchEvent(new Event("focus")); });
    await until("Done on Ben's card", () => pb.chip("c1") === "Done");
  } finally { await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("the next session brings what is still open with its task, once for both, and Undo takes cards and links off", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), [a, b] = await Promise.all([asha.mini(APP), t.of("Ben").mini(APP)]);
    const by = a.collab.scope().self ?? { id: "", name: "" }, then = Date.now() - 7 * 86_400_000, day = { title: "Weekly", kind: "meeting" as const, by };
    const sessions = [{ id: "old", value: { ...day, at: then, starts: then, ends: then + 1000 } }, { id: "new", value: { ...day, at: Date.now() } }];
    const list = await a.collab.room("sessions"), old = await a.collab.room("s.old"), fresh = await a.collab.room("s.new");
    for (const s of sessions) await list.update(s.id, s.value);
    const { board } = await asha.action("teamboard.tasks.list.v1", {});
    for (const [id, column] of [["c1", board.columns[0].id], ["c2", board.columns.at(-1).id], ["c3", ""]] as const) {
      await old.update(id, { t: "card", text: `Action ${id}`, lane: "actions", by, at: then });
      if (!column) continue;
      const { task } = await asha.action("teamboard.task.create.v1", { title: `Action ${id}`, column });
      await old.update(`task:${id}`, { t: "task", card: id, title: `Action ${id}`, by, at: then, state: "made", task: task.id });
    }
    const opening: Opening = { session: "new", title: "Weekly", kind: "meeting" };
    const [pa, pb] = [await sessionOf(a, opening, sessions), await sessionOf(b, opening, sessions)];
    const button = (p: typeof pa, name: string) => [...p.root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === name);
    for (const p of [pa, pb]) await until("the line", () => p.root.querySelector(".last-time")?.textContent?.includes("2 actions still open, 1 done on the Board"));
    await pa.act(() => { button(pa, "Bring them in")?.click(); button(pb, "Bring them in")?.click(); });
    const cards = (p: typeof pa) => [...p.root.querySelectorAll(".card[data-card]")].map((c) => [c.querySelector(".card-text")?.textContent, !!c.querySelector(".card-task")]);
    for (const p of [pa, pb]) await until("both actions, one with its task", () => JSON.stringify(cards(p)) === JSON.stringify([["Action c1", true], ["Action c3", false]]));
    expect(fresh.entries().map((e) => (e.value as { t: string }).t).sort()).toEqual(["card", "card", "last", "task"]);
    expect((await asha.action("teamboard.tasks.list.v1", {})).tasks).toHaveLength(2);
    // One of the two brought them, and that one can take them back, links and all.
    const p = await until("Undo", () => [pa, pb].find((x) => button(x, "Undo")));
    await p.act(() => button(p, "Undo")?.click());
    await until("an empty session", () => fresh.entries().length === 0);
  } finally { await t.end(); }
}, 60_000);
