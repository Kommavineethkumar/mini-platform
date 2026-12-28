// A team updates one by one: the Board of today and the one from before, side by side, and what waited in the older one when its
// Mini was updated. A real Portal, and a real Mini for each: docs/dev/TESTING.md, "Old and new Minis together".
import { expect, it } from "vitest";
import type { Task } from "../src/core";
import { after, pageOf, usePages } from "../../../tools/e2e/page-of";
import { hasOlder, team, until } from "../../../tools/e2e/two-people";

const BOARD = "dev.mini.teamboard", WAIT = 40_000;
usePages();

/** The Board on its page, with what a person does to a task there. */
async function boardOf(who: Awaited<ReturnType<Awaited<ReturnType<typeof team>>["join"]>>) {
  const p = await pageOf(who.version, "teamboard", await who.mini(BOARD)), card = (id: string) => p.sees("the card", () => p.el.querySelector<HTMLElement>(`[data-task="${id}"]`));
  return {
    ...p,
    open: async (id: string) => { const c = await card(id); await p.act(async () => { c.click(); }); await p.sees("the task", () => p.el.querySelector(".sheet-sub")); },
    move: async (id: string) => { const c = await card(id); await p.act(async () => { c.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true })); }); },
  };
}

it.skipIf(!hasOlder)("what waits in an older Board is sent by the Mini it was updated to, before anybody opens the Board again", async () => {
  const t = await team({ people: [{ name: "Asha" }, { name: "Ben", mini: "older" }], apps: [BOARD], project: "Launch" });
  after(() => t.end());
  const asha = t.of("Asha"), ben = t.of("Ben"), a = await asha.mini(BOARD);
  const { task } = await a.portal.request<{ task: Task }>(asha.account, "POST", `projects/${t.project}/tasks`, { title: "Poster" });
  const now = async () => (await a.portal.request<{ task: Task }>(asha.account, "GET", `tasks/${task.id}`)).task;
  const said = async () => (await a.portal.request<{ comments: { body: string }[] }>(asha.account, "GET", `tasks/${task.id}/comments`)).comments.map((c) => c.body);
  const pa = await boardOf(asha), pb = await boardOf(ben);
  await pb.open(task.id);
  await ben.offline();
  await new Promise((r) => setTimeout(r, 1500));
  await pb.move(task.id);
  await pb.says("Doing · Launch");
  await pb.write("Write a comment", "Written on the train");
  await pb.press("Post comment");
  await pb.says("Written on the train");
  // Asha changes something else of it meanwhile.
  await a.portal.request(asha.account, "PATCH", `tasks/${task.id}`, { title: "Big poster" });
  await pb.close();
  await ben.update();
  expect([(await now()).column, await said()]).toEqual([task.column, []]);
  await ben.online();
  await until("what waited to be sent", async () => (await ben.action("teamboard.waiting.send.v1").catch(() => null))?.left === 0 && (await said()).length, WAIT);
  expect(await said()).toEqual(["Written on the train"]);
  expect(await now()).toMatchObject({ title: "Big poster" });
  expect((await now()).column).not.toBe(task.column);
  await pa.says("Big poster");
  // His Board has nothing left to send, and does not send it twice.
  const again = await boardOf(ben);
  await again.says("Big poster");
  await new Promise((r) => setTimeout(r, 2000));
  expect([await said(), again.toasts]).toEqual([["Written on the train"], []]);
}, 180_000);
