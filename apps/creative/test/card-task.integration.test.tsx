// @vitest-environment happy-dom
// Two people, each with their own Mini, the real Board app and one Portal between them (tools/e2e/two-people.ts): Asha makes a task
// from a card, Ben sees where it stands, the Board keeps the way back to that very card, and Ben's card says Done once it is.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.creative", BOARD = "dev.mini.teamboard";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The session's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function sessionOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { Session }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/Session")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Session, { opening: { session: "offsite", title: "Offsite", kind: "brainstorm" }, onBack: () => {} }), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const card = (id: string) => root.querySelector<HTMLElement>(`[data-card="${id}"]`);
  return {
    chip: (id: string) => card(id)?.querySelector(".card-task")?.textContent ?? null,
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
