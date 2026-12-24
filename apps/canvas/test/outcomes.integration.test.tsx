// @vitest-environment happy-dom
// What came of a board, with real people: one Portal, a Mini host for each, and the Canvas's own page as each of them. A task Asha makes
// from a sticky keeps its way back to it, Ben finishes it and answers, the list says so to all three, and Asha shares it in the chat.
// Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { openCanvasChannel } from "../src/chat";
import { team, until } from "../../../tools/e2e/two-people";

const CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard";
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 800 : 0; } });
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 600 : 0; } });
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

async function page(m: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: m }));
  const [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  await until("the board", () => root.querySelector("canvas:not([hidden])"));
  // Menus and dialogs may be drawn outside the app: one page is open at a time.
  const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.textContent?.trim().startsWith(name) || b.getAttribute("aria-label")?.startsWith(name)) && !(b as HTMLButtonElement).disabled);
  const list = () => root.querySelector(".outcomes")?.textContent ?? "";
  return {
    list, button,
    press: async (name: string) => { (await until(name, () => button(name))).click(); },
    async outcomes() { await until("something to list", () => { if (!document.querySelector("[role=menu]")) button("More")?.click(); return button("What came of this board"); }); button("What came of this board")?.click(); await until("the count", () => root.querySelector(".oc-count")); return list(); },
    leave() { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("the list is the same for everyone, a viewer only reads it, and sharing puts it in the chat once", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [CANVAS, BOARD], project: "Launch" });
  let open: { leave(): void } | null = null;
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), a = await asha.mini(CANVAS), b = await ben.mini(CANVAS), v = await t.of("Vic").mini(CANVAS);
    const shapes = await a.collab.room("canvas");
    await shapes.update("seed:1", { kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 400, h: 300, rot: 0, fill: "none", stroke: "neutral", text: "Pricing" });
    const { task } = await a.call<{ task: { id: string } }>("teamboard.task.create.v1", { title: "Set the price", assignee: "Ben", work: { from: "canvas", title: "From the canvas Launch", back: { go: "seed:1" } } });
    const links = await a.collab.room("canvas-tasks");
    await links.update("canvas:seed:1", { kind: "task", shape: "seed:1", title: "Set the price", name: "Asha", state: "made", task: task.id });
    const comments = await a.collab.room("canvas-feedback");
    await comments.update("t:aaaaaaaaaaaaaaaa", { kind: "thread", frame: "seed:1", author: { id: asha.id, name: "Asha" }, text: "@Ben is 14 right?", created: 1, resolved: null,
      ask: { to: { id: ben.id, name: "Ben" }, by: { id: asha.id, name: "Asha" }, at: 1, note: "note-0001" } });
    // The way back is on the task for everybody.
    expect(await b.call("teamboard.work.tasks.v1", { from: "canvas", back: { go: "seed:1" } })).toMatchObject({ total: 1, tasks: [{ id: task.id }] });

    const pv = await page(v); open = pv;
    expect(await pv.outcomes()).toContain("1 task, not done yet. 1 question waits for Ben.");
    expect(pv.button("Copy as text")).toBeDefined();
    expect(pv.button("Share with")).toBeUndefined();
    pv.leave();

    await ben.call("PATCH", `/portal/${ben.account}/tasks/${task.id}`, { column: "done" });
    const pa = await page(a); open = pa;
    expect(await pa.outcomes()).toContain("The one task is done. 1 question waits for Ben.");
    await pa.press("Share with the project…");
    await until("the words", () => document.querySelector<HTMLTextAreaElement>(".oc-share textarea")?.value.includes("- Set the price. Done, Ben."));
    const share = await until("Share", () => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button, .mini-dialog button")].find((x) => x.textContent === "Share"));
    share.click(); share.click();
    await until("that it is shared", () => pa.list().includes("Shared in this canvas’s chat."));
    const chat = await openCanvasChannel(b.messages, { kind: "project", workspaceId: t.workspace, projectId: t.project }, "canvas");
    if (!chat?.conversation) throw new Error("no chat");
    const said = await b.messages.open(chat.conversation.id).history();
    expect(said.map((m) => m.body.split("\n")[0])).toEqual(["What came of the canvas Launch"]);
  } finally {
    open?.leave();
    await t.end();
  }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a voted idea becomes one task and goes to the one who was picked; one that somebody took meanwhile stays with them", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [CANVAS, BOARD], project: "Launch" });
  let open: { leave(): void } | null = null;
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), a = await asha.mini(CANVAS), who = { id: asha.id, name: "Asha" }, s = "aaaaaaaaaaaa";
    const free = (await a.call<{ task: { id: string } }>("teamboard.task.create.v1", { title: "Invite the press" })).task.id;
    await (await a.collab.room("canvas-tasks")).update("canvas:seed:1", { kind: "task", shape: "seed:1", title: "Invite the press", name: "Asha", state: "made", task: free });
    await (await a.collab.room("canvas-workshop")).update(`w:${asha.id}`, { kind: "workshop", id: s, title: "Pick one", facilitator: who, stage: "published", opened: { collect: 1, published: 1 }, voters: 1,
      results: [{ idea: `i:${s}:bbbbbbbbbbb1`, text: "Lower the price", author: who, votes: 2 }, { idea: `i:${s}:bbbbbbbbbbb2`, text: "Yearly discount", author: who, votes: 1 }],
      decision: { idea: `i:${s}:bbbbbbbbbbb1`, title: "Go to 10", rationale: "", review: null, followUps: [{ title: "x", assignee: who, due: null }] }, publication: { state: "published", by: who, at: 1, decisionTask: { id: "d", title: "Go to 10" }, tasks: [] } });
    const tasks = async () => ((await asha.call("GET", `/portal/${asha.account}/projects/${t.project}/board`)) as { tasks: { id: string; title: string; assignee: string | null }[] }).tasks;
    const dialog = () => document.querySelector("[role=dialog]"), press = async (el: () => HTMLElement | null | undefined) => (await until("a button", el)).click();
    const pick = async (title: string) => {
      await press(() => document.querySelector<HTMLElement>(`[aria-label="Give “${title}” to someone"]`));
      const list = await until("Ben in the list", () => { const l = dialog()?.querySelector("select"); return l && [...l.options].some((o) => o.value === ben.id) ? l : null; });
      list.value = ben.id; list.dispatchEvent(new Event("change", { bubbles: true }));
      return () => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Give it to Ben");
    };

    const pa = await page(a); open = pa;
    await pa.outcomes();
    (await until("the idea", () => document.querySelector<HTMLInputElement>(".outcomes input[type=checkbox]"))).click();
    await press(() => pa.button("Make 1 task"));
    const give = await pick("Yearly discount");
    await press(give);
    await until("Ben has it", async () => (await tasks()).some((x) => x.title === "Yearly discount" && x.assignee === `user:${ben.id}`));
    expect((await tasks()).filter((x) => x.title === "Yearly discount")).toHaveLength(1);
    await until("the dialog is closed", () => !dialog());
    // What the dialog promised: Ben is told.
    await until("Ben is told", async () => JSON.stringify(await ben.call("GET", `/portal/${ben.account}/orgs/${ben.context.org}/notifications`)).includes("Yearly discount"));

    const late = await pick("Invite the press");
    await until("the button", late);
    await asha.call("PATCH", `/portal/${asha.account}/tasks/${free}`, { assignee: `user:${asha.id}` });
    late()?.click();
    await until("who has it", () => dialog()?.textContent?.includes("Asha has this task now, so nothing was changed."));
    expect((await tasks()).find((x) => x.id === free)?.assignee).toBe(`user:${asha.id}`);
  } finally {
    open?.leave();
    await t.end();
  }
}, 120_000);
