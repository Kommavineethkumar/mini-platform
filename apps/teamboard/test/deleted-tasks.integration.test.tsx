// @vitest-environment happy-dom
// Asha deletes a task that Ben wrote on, and Ben brings it back for both: each with their own Mini and one Portal between them (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { BoardData, Comment, Task } from "../src/core";

const BOARD = "dev.mini.teamboard";

it.skipIf(!process.env.MINI_E2E_BINARY)("a teammate brings back a deleted task with what was said on it, and a viewer cannot", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [BOARD], project: "Launch" });
  const root = document.createElement("div");
  document.body.append(root);
  let close = async () => {};
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD), vic.mini(BOARD)]);
    vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini: b }));
    const [{ render, h }, { act }, { boardApi }, { DeletedTasks }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/portal"), import("../src/DeletedTasks")]);
    const pa = boardApi({ request: (m, path, body) => a.portal.request((a.context as { account: string }).account, m, path, body) }, a.context as never), pb = boardApi({ request: (m, path, body) => b.portal.request((b.context as { account: string }).account, m, path, body) }, b.context as never), pv = boardApi({ request: (m, path, body) => v.portal.request((v.context as { account: string }).account, m, path, body) }, v.context as never);
    const board = (): Promise<BoardData> => pa.board() as Promise<BoardData>;
    const add = (title: string) => a.portal.request<{ task: Task }>(asha.account, "POST", `projects/${t.project}/tasks`, { title, notes: `About ${title}` }).then((r) => r.task);
    const first = await add("Release page"), second = await add("Press kit");
    await b.portal.request(ben.account, "POST", `tasks/${first.id}/comments`, { body: "The copy is in the shared folder." });
    const order = (await board()).tasks.map((x) => x.id);
    let heard = 0;
    a.on("portal.event", () => { heard++; });

    await pa.deleteReviewedTask(first.id, (await pa.previewDeletion(first.id)).reviewedDeletion);
    await until("Ben's board without it", async () => (await pb.board()).tasks.length === 1);
    expect((await pb.board()).can).toMatchObject({ restore: true });
    expect((await pv.board()).can?.restore).toBeFalsy();
    await expect(pv.goneTasks()).rejects.toMatchObject({ code: "forbidden" });
    await expect(pv.bringBackTask(first.id)).rejects.toBeTruthy();

    const back = vi.fn();
    await act(async () => { render(h(DeletedTasks, { api: pb, meId: ben.id, there: () => false, onBack: back, onClose() {} }), root); });
    close = async () => { await act(async () => { render(null, root); }); };
    const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === name);
    const press = await until("Bring back", () => button("Bring back Release page"));
    expect(document.body.textContent).toMatch(/Release page.*Deleted by Asha.*In To do · 1 comment/);
    expect(button("Delete Release page for good")).toBeUndefined(); // Asha made it, and Ben is no admin
    const before = heard;
    await act(async () => { press.click(); });
    await until("back", () => back.mock.calls.length);

    await until("Asha hears of it", () => heard > before);
    const now = await board();
    expect(now.tasks.map((x) => x.id)).toEqual(order);
    expect(now.tasks.find((x) => x.id === first.id)).toMatchObject({ title: "Release page", notes: "About Release page", commentCount: 1, createdBy: { id: asha.id } });
    const said = (await a.portal.request<{ comments: (Comment & { author?: { id: string } })[] }>(asha.account, "GET", `tasks/${first.id}/comments`)).comments;
    expect(said.map((c) => c.body)).toEqual(["The copy is in the shared folder."]);
    expect(JSON.stringify(said)).toContain(ben.id);
    expect(await pa.goneTasks()).toEqual([]);

    // Asha ends one for good; then nobody has it.
    await pa.deleteReviewedTask(second.id, (await pa.previewDeletion(second.id)).reviewedDeletion);
    await expect(pb.forgetTask(second.id)).rejects.toMatchObject({ code: "forbidden" });
    await pa.forgetTask(second.id);
    expect(await pb.goneTasks()).toEqual([]);
    await expect(pb.bringBackTask(second.id)).rejects.toBeTruthy();
  } finally { await close(); root.remove(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 90_000);
