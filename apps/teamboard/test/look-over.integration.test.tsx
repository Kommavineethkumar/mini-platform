// @vitest-environment happy-dom
// Asha looks over what Ben finished, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { finishedBody, looksGoodBody, notYetBody } from "@mini/briefs/handover";
import { team, until } from "../../../tools/e2e/two-people";
import type { BoardData, Comment, Task } from "../src/core";

const BOARD = "dev.mini.teamboard";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The task sheet as one person sees it, over their real `mini`; the board under it is read again whenever tasks change. */
async function sheetOf(mini: Mini, meId: string, taskId: string) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (importOriginal) => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, hooks, { TaskSheet }, { apiFor }, { onTaskChanges }] = await Promise.all([import("preact"), import("preact/test-utils"),
    import("preact/hooks"), import("../src/TaskSheet"), import("../src/api"), import("../src/taskRefresh")]);
  const api = apiFor(mini.context as { account: string; org: string; workspace: string; project: string });
  function Host() {
    const [data, setData] = hooks.useState<BoardData>();
    hooks.useEffect(() => { const load = () => void api.board().then(setData); load(); return onTaskChanges(load); }, []);
    const task = data?.tasks.find((t: Task) => t.id === taskId);
    return data && task ? h(TaskSheet, { task, data, meId, api, today: "2026-12-24", agents: [], onClose() {}, onCommented() {}, onDeleted() {},
      onSaved: (t: Task) => setData((d) => d && { ...d, tasks: d.tasks.map((x) => x.id === t.id ? t : x) }) }) : null;
  }
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Host, {}), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name && !b.disabled);
  return {
    root, button,
    press: async (name: string) => { const b = await until(name, () => button(name)); await act(async () => { b.click(); }); },
    write: async (value: string) => { const el = await until("the box", () => root.querySelector<HTMLTextAreaElement>(".ho textarea")); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("what is missing sends the task back to the one who has it, the next note is accepted, and each is told", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD), vic.mini(BOARD)]);
    const call = <T,>(m: Mini, who: typeof asha, method: "GET" | "POST" | "PATCH", path: string, body?: unknown) => m.portal.request<T>(who.account, method, path, body);
    const { board } = await call<BoardData>(a, asha, "GET", `projects/${t.project}/board`), done = board.columns.at(-1)?.id;
    const { task } = await call<{ task: Task }>(a, asha, "POST", `projects/${t.project}/tasks`, { title: "Release page", assignee: `user:${ben.id}`, column: board.columns[1]?.id });
    const now = async () => (await call<{ task: Task; comments: Comment[] }>(a, asha, "GET", `tasks/${task.id}`));
    const inbox = async () => (await call<{ notifications: { kind: string; taskId?: string; body: string }[] }>(b, ben, "GET", `orgs/${t.org}/notifications`)).notifications.filter((n) => n.kind === "task" && n.taskId === task.id).map((n) => n.body);
    const finish = async (what: string) => {
      await call(b, ben, "PATCH", `tasks/${task.id}`, { column: done });
      await call(b, ben, "POST", `tasks/${task.id}/comments`, { body: finishedBody([asha.id], what) });
    };
    await finish("Two images are in.");
    const pa = await sheetOf(a, asha.id, task.id), pb = await sheetOf(b, ben.id, task.id), pv = await sheetOf(v, vic.id, task.id);
    await pa.says("Ben finished this");
    await pv.says("Two images are in.");
    expect(pv.button("Looks good")).toBeUndefined();
    expect(pb.button("Looks good")).toBeUndefined();
    await pa.press("Not finished yet…");
    await pa.write("The caption");
    await pa.press("Not finished yet");
    await pb.says("Asha says this is not finished yet");
    const back = await now();
    expect(back.task).toMatchObject({ assignee: `user:${ben.id}`, assignedBy: `user:${asha.id}` });
    expect(back.task.column).not.toBe(done);
    expect(await inbox()).toEqual([notYetBody(ben.id, "The caption")]);

    await finish("With a caption.");
    await until("the new note", () => pa.root.querySelector(".ho-card")?.textContent?.includes("With a caption."));
    await pa.press("Looks good");
    await pb.says("Asha says it looks good");
    expect((await now()).task.column).toBe(done);
    expect(await inbox()).toContain(looksGoodBody(ben.id));

    // Finished once more, and taken back by Ben at the same moment: Asha is told that, and Ben hears nothing.
    await finish("Again.");
    await until("the third note", () => pa.root.querySelector(".ho-card")?.textContent?.includes("Again."));
    const said = (await now()).comments.length;
    const press = pa.press("Looks good"); // read after Ben's move or before it: either way nothing untrue is written
    await call(b, ben, "PATCH", `tasks/${task.id}`, { column: board.columns[0]?.id });
    await press;
    await until("an answer", async () => pa.root.textContent?.includes("This task was opened again since") || (await now()).comments.length === said + 1);
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);
