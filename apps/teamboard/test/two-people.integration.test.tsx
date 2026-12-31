// @vitest-environment happy-dom
// Asha hands Ben a task with a note, and both change the board's settings at once, each with their own Mini and one Portal between them:
// tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import type { BoardData, Comment, Task } from "../src/core";

const BOARD = "dev.mini.teamboard";
type Json = { id: string; title: string; assignee: string | null };
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The task sheet as one person sees it, over their real `mini`; the board under it is read again whenever tasks change. */
async function sheetOf(mini: Mini, meId: string, taskId: string, onClose: () => void = () => {}) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (importOriginal) => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, hooks, { TaskSheet }, { apiFor }, { onTaskChanges }] = await Promise.all([import("preact"), import("preact/test-utils"),
    import("preact/hooks"), import("../src/TaskSheet"), import("../src/api"), import("../src/taskRefresh")]);
  const ctx = mini.context as { account: string; org: string; workspace: string; project: string };
  const api = apiFor(ctx);
  function Host() {
    const [data, setData] = hooks.useState<BoardData>();
    hooks.useEffect(() => { const load = () => void api.board().then(setData); load(); return onTaskChanges(load); }, []);
    const task = data?.tasks.find((t: Task) => t.id === taskId);
    return data && task ? h(TaskSheet, { task, data, meId, api, today: "2026-12-24", agents: [], onClose, onCommented() {}, onDeleted() {},
      onSaved: (t: Task) => setData((d) => d && { ...d, tasks: d.tasks.map((x) => x.id === t.id ? t : x) }) }) : null;
  }
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Host, {}), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name && !b.disabled).at(-1);
  return {
    root,
    press: async (name: string) => { const b = await until(name, () => button(name)); await act(async () => { b.click(); }); },
    write: async (label: string, value: string) => {
      const el = await until(label, () => { const id = [...root.querySelectorAll("label")].find((l) => l.textContent === label)?.getAttribute("for"); return id ? document.getElementById(id) as HTMLTextAreaElement | null : null; });
      await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
    },
    choose: async (name: string) => { const o = await until(name, () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((x) => x.textContent === name)); await act(async () => { o.click(); }); },
    openList: async () => { await act(async () => { root.querySelector<HTMLButtonElement>(".ho-form .mini-listbox")?.click(); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a hand-over, its answer and a give-back reach the other person, and a viewer only reads", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD), vic.mini(BOARD)]);
    const call = <T,>(m: Mini, who: typeof asha, method: "GET" | "POST" | "PATCH", path: string, body?: unknown) => m.portal.request<T>(who.account, method, path, body);
    const { task } = await call<{ task: Json }>(a, asha, "POST", `projects/${t.project}/tasks`, { title: "Release page", assignee: `user:${asha.id}` });
    const comments = async () => (await call<{ comments: Comment[] }>(a, asha, "GET", `tasks/${task.id}/comments`)).comments;
    const inbox = async (m: Mini, who: typeof asha) => (await call<{ notifications: { kind: string; taskId?: string; body: string }[] }>(m, who, "GET", `orgs/${t.org}/notifications`)).notifications.filter((n) => n.kind === "task" && n.taskId === task.id).map((n) => n.body);

    const pa = await sheetOf(a, asha.id, task.id), pb = await sheetOf(b, ben.id, task.id), pv = await sheetOf(v, vic.id, task.id);
    await pa.press("Hand over with a note");
    await pa.openList();
    await pa.choose("Ben");
    await pa.write("Where it stands (optional)", "Copy is done");
    await pa.write("What is next (optional)", "Pick two images");
    await pa.press("Hand over");
    await pa.says("Ben has not answered yet");
    await pb.says("Asha handed you this");
    await pb.says("Pick two images");
    await pv.says("Ben has not answered yet");
    expect(pv.root.querySelector(".ho button")).toBeNull();
    expect(await inbox(b, ben)).toEqual([`Handed over to @{${ben.id}}.\nWhere it stands: Copy is done\nWhat is next: Pick two images`]);

    await pb.press("I have this");
    await pa.says("Ben has this");
    expect(await inbox(a, asha)).toEqual([`I have this. @{${asha.id}}`]);

    // Asha takes it back and hands it over again without a line: Ben is asked again, and gives it back.
    await call(a, asha, "PATCH", `tasks/${task.id}`, { assignee: `user:${asha.id}` });
    await call(a, asha, "POST", `tasks/${task.id}/comments`, { body: `Handed over to @{${ben.id}}.` });
    await call(a, asha, "PATCH", `tasks/${task.id}`, { assignee: `user:${ben.id}` });
    await pb.press("Give back");
    await pb.write("Why (optional)", "Away until Monday");
    await pb.press("Give back");
    await pa.says("Came back from Ben: Away until Monday");
    expect((await comments()).at(-1)?.body).toBe(`Giving this back. @{${asha.id}}\nAway until Monday`);
    const board = await call<BoardData>(a, asha, "GET", `projects/${t.project}/board`);
    expect(board.tasks[0]).toMatchObject({ assignee: `user:${asha.id}`, assignedBy: `user:${ben.id}` });
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);

/** Board settings as one person opened them, over their real `mini`. */
async function settingsOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (importOriginal) => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { BoardSettings }, { apiFor }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/BoardSettings"), import("../src/api")]);
  const api = apiFor(mini.context as { account: string; org: string; workspace: string; project: string });
  const data = await api.board(), closed = vi.fn(), root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(BoardSettings, { api, data, today: "2026-12-25", onClose: closed, onSaved() {} }), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const names = () => [...root.querySelectorAll<HTMLInputElement>(".bs-in")];
  return {
    root, closed, names: () => names().map((i) => i.value),
    rename: (at: number, to: string) => act(async () => { const i = names().at(at); if (!i) throw new Error(`No column ${at}`); i.value = to; i.dispatchEvent(new Event("input", { bubbles: true })); }),
    save: async () => { const b = await until("Save", () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith("Save") && x.classList.contains("primary") && !x.disabled)); await act(async () => { b.click(); }); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("two managers who change the columns at once do not undo each other unseen", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, { name: "Ben", role: "admin" }], apps: [BOARD], project: "Launch" });
  try {
    const [a, b] = await Promise.all([t.of("Asha").mini(BOARD), t.of("Ben").mini(BOARD)]);
    const pa = await settingsOf(a), pb = await settingsOf(b);
    await pa.rename(0, "Ideas");
    await pa.save();
    await until("Asha's settings to close", () => pa.closed.mock.calls.length);

    await pb.rename(-1, "Shipped");
    await pb.save();
    await until("Ben to be told", () => pb.root.textContent?.includes("Columns changed since you opened settings. Now: Ideas"));
    expect(pb.closed).not.toHaveBeenCalled();
    expect(pb.names().at(-1)).toBe("Shipped");
    const columns = async () => (await a.portal.request<{ board: { columns: { name: string }[] } }>(t.of("Asha").account, "GET", `projects/${t.project}/board`)).board.columns.map((c) => c.name);
    expect((await columns()).includes("Shipped")).toBe(false);

    await pb.save();
    await until("Ben's settings to close", () => pb.closed.mock.calls.length);
    expect((await columns()).at(-1)).toBe("Shipped");

    // Nobody else changed anything since: one press is enough.
    const again = await settingsOf(a);
    await again.rename(0, "Backlog");
    await again.save();
    await until("the next change to be saved", () => again.closed.mock.calls.length);
    expect((await columns())[0]).toBe("Backlog");
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an open task shows what a teammate changed in it, and labels that both add at once are both there", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD)]);
    const { task } = await a.portal.request<{ task: Json }>(asha.account, "POST", `projects/${t.project}/tasks`, { title: "Release page", labels: ["Docs", "Old"] });
    const pb = await sheetOf(b, ben.id, task.id);
    const labels = () => pb.root.querySelector<HTMLInputElement>("#ts-labels");
    await until("the labels", () => labels()?.value === "Docs, Old");
    const patch = (body: unknown) => a.portal.request<{ task: Task }>(asha.account, "PATCH", `tasks/${task.id}`, body);
    await patch({ assignee: `user:${asha.id}`, risk: "medium", labels: ["Docs", "Old", "Web"] });
    await until("Asha's labels in Ben's open task", () => labels()?.value === "Docs, Old, Web");
    expect(pb.root.querySelector<HTMLSelectElement>("#ts-risk")?.value).toBe("medium");
    await pb.says("Asha");

    // Ben writes his own label; Asha adds one and takes one off before he saves.
    await pb.write("Labels", "Docs, Old, Web, Mine");
    await patch({ labels: ["Docs", "Web", "Asap"] });
    await pb.press("Save");
    const now = async () => (await b.portal.request<BoardData>(ben.account, "GET", `projects/${t.project}/board`)).tasks[0] as Task;
    await until("both labels", async () => (await now()).labels.includes("Mine"));
    expect((await now()).labels).toEqual(["Docs", "Web", "Asap", "Mine"]);
    expect(await now()).toMatchObject({ assignee: `user:${asha.id}`, risk: "medium" });
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("notes that two people write in different places at the same moment are both saved, and the sheet does not say otherwise", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD)]);
    const { task } = await a.portal.request<{ task: Json }>(asha.account, "POST", `projects/${t.project}/tasks`, { title: "Release page", notes: "Copy\nPictures\nLinks" });
    const closed = vi.fn(), pb = await sheetOf(b, ben.id, task.id, closed);
    const box = await until("the notes", () => pb.root.querySelector<HTMLTextAreaElement>("#ts-notes"));
    await pb.write("Notes", "Copy is done\nPictures\nLinks");
    // Asha's words are saved, and Ben presses Save before his open task shows them.
    await a.portal.request(asha.account, "PATCH", `tasks/${task.id}`, { notes: "Copy\nPictures\nLinks to the shop", base: { notes: "Copy\nPictures\nLinks" } });
    expect(box.value).toBe("Copy is done\nPictures\nLinks");
    await pb.press("Save");
    await until("the sheet to close", () => closed.mock.calls.length || /could not confirm/.test(pb.root.textContent ?? ""));
    expect(pb.root.textContent).not.toContain("could not confirm");
    expect(closed).toHaveBeenCalledOnce();
    expect((await b.portal.request<BoardData>(ben.account, "GET", `projects/${t.project}/board`)).tasks[0]?.notes).toBe("Copy is done\nPictures\nLinks to the shop");
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);
