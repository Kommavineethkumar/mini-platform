// @vitest-environment happy-dom
// "Ben finished this" for whoever gave the task: looks good, or what is missing; and the answer, for whoever did the work.
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { finishedBody, handoverBody, looksGoodBody, notYetBody } from "@mini/briefs/handover";
import { forgetAnswers } from "@mini/briefs/answer-store";

const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: {
  on: () => () => {}, onActive: () => () => {}, visible: true, portal: { request: vi.fn() },
  context: { account: "acct", org: "acct/org_1", workspace: "acct/w1" }, ui: { toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
} }));
import { TaskSheet } from "../src/TaskSheet";
import type { BoardData, Comment, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";

const person = (id: string, name: string) => ({ id, name, email: `${id}@x.test`, role: "member" });
const asha = person("a", "Asha"), ben = person("b", "Ben"), cy = person("c", "Cy"), people = [asha, ben, cy];

/** A Portal for one task that Asha gave Ben: it refuses a stale column or holder, as crates/mini-portal does. */
function portal() {
  let clock = 10;
  const w = {
    me: asha, comments: [] as Comment[], writes: [] as unknown[][],
    task: { id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release page", notes: "", column: "done", order: 0, assignee: "user:b", assigneeLabel: "Ben", assignedBy: "user:a",
      due: null, labels: [], fields: {}, createdBy: { id: "a", name: "Asha" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 } as Task,
    /** Replaces the answer to the next matching write. */
    next: {} as { PATCH?: () => unknown; POST?: () => unknown },
    say(who: typeof asha, body: string) { const c: Comment = { id: `c${++clock}`, taskId: "t1", author: { id: who.id, name: who.name }, via: null, body, createdAt: clock }; w.comments.push(c); return c; },
    set(change: Partial<Task>) { w.task = { ...w.task, ...change, updatedAt: ++clock }; },
    async request(method: string, path: string, body?: Record<string, unknown>): Promise<unknown> {
      if (path.endsWith("/bots/members")) return { bots: [] };
      if (method === "GET") return path.endsWith("/comments") ? { comments: [...w.comments] } : path === "/tasks/t1" ? { task: { ...w.task }, comments: [...w.comments] } : {};
      w.writes.push([method, body?.column ?? body?.body]);
      const other = w.next[method as "PATCH" | "POST"];
      delete w.next[method as "PATCH" | "POST"];
      if (other) return other();
      if (method === "POST") return { comment: w.say(w.me, String(body?.body)) };
      const base = body?.base as Task;
      for (const field of ["column", "assignee"] as const) if (base[field] !== w.task[field]) throw new MiniApiError("conflict", `A teammate changed ${field}.`, 409, { reason: "field_conflict", field, current: w.task[field] });
      w.set({ column: String(body?.column) });
      return { task: { ...w.task } };
    },
  };
  return w;
}
type World = ReturnType<typeof portal>;
const root = document.createElement("div");
const settle = () => new Promise<void>((r) => { setTimeout(r); });
/** Redraws the sheet with the task as the board has it now. */
let sync: () => void;
async function open(w: World, me = asha, can: Partial<BoardData["can"]> = {}) {
  w.me = me;
  const api = boardApi({ request: w.request as unknown as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
  function Host() {
    const [task, setTask] = useState(w.task);
    sync = () => setTask(w.task);
    const data = { board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Studio" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] },
      tasks: [task], people, can: { write: true, delete: false, columns: false, ...can } } as unknown as BoardData;
    return <TaskSheet task={task} data={data} meId={me.id} api={api} today="2026-12-24" agents={[]} onClose={() => {}} onSaved={setTask} onCommented={() => {}} onDeleted={() => {}} />;
  }
  await act(async () => { render(<Host />, root); });
  await act(settle);
}
beforeEach(() => { document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); sdk.toast.mockReset(); sdk.toastError.mockReset(); forgetAnswers(); });

const find = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === want).at(-1);
const press = async (want: string, times = 1) => { const b = find(want); if (!b) throw new Error(`no ${want}\n${root.textContent}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); await settle(); await settle(); await settle(); }); };
const box = () => root.querySelector<HTMLTextAreaElement>(".ho textarea");
const type = (value: string) => act(async () => { const el = box(); if (!el) throw new Error("no box"); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const card = () => root.querySelector(".ho")?.textContent ?? "";
const finished = () => { const w = portal(); w.say(asha, handoverBody("b", { next: "Pick two images" })); w.say(ben, finishedBody(["a"], "Two images are in.\nBoth are cropped.")); return w; };

describe("whoever gave the task", () => {
  it("sees who finished it and what was done, says that it looks good, and that is one comment for two presses", async () => {
    const w = finished();
    await open(w);
    expect(card()).toContain("Ben finished this");
    expect(card()).toContain("Two images are in.\nBoth are cropped.");
    expect(card()).toContain("Ben will be told your answer.");
    expect(root.textContent?.match(/Both are cropped/g)).toHaveLength(2); // the card, and the comment itself: no second box
    await press("Looks good", 2);
    expect(w.writes).toEqual([["POST", looksGoodBody("b")]]);
    expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Told Ben that it looks good");
    expect(card()).toBe("You said that it looks good");
    expect(find("Looks good")).toBeUndefined();
  });

  it("says what is missing: the task leaves Done first, stays with Ben, and then Ben is told", async () => {
    const w = finished();
    await open(w);
    await press("Not finished yet…");
    expect(document.activeElement).toBe(box());
    expect(card()).toContain("The task goes back to Ben, who will be told what is missing.");
    expect(find("Not finished yet")?.disabled).toBe(true);
    await type("The caption");
    await press("Not finished yet", 2);
    expect(w.writes).toEqual([["PATCH", "doing"], ["POST", notYetBody("b", "The caption")]]);
    expect(w.task).toMatchObject({ column: "doing", assignee: "user:b", assignedBy: "user:a" });
    expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Told Ben what is missing");
    expect(card()).toBe("You said what is missing: The caption");
    expect(root.querySelector<HTMLSelectElement>("#ts-col")?.value).toBe("doing");
  });

  it("closes only the box with Escape, and keeps the words", async () => {
    const w = finished();
    await open(w);
    await press("Not finished yet…");
    await type("The cap");
    await act(async () => { box()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await settle(); });
    expect(box()).toBeNull();
    expect(find("Looks good")).toBeDefined();
    await press("Not finished yet…");
    expect(box()?.value).toBe("The cap");
    expect(w.writes).toEqual([]);
  });

  it("never claims that Ben was told when the words did not go, and sends those alone after", async () => {
    const w = finished();
    w.next.POST = () => { throw new MiniApiError("invalid_input", "The portal is busy.", 400); };
    await open(w);
    await press("Not finished yet…");
    await type("The caption");
    await press("Not finished yet");
    expect(card()).toContain("The task is open again and still with Ben, but Ben was not told yet.");
    expect(card()).toContain("The caption");
    expect(sdk.toast).not.toHaveBeenCalled();
    await press("Tell Ben again");
    expect(w.writes.map(([m]) => m)).toEqual(["PATCH", "POST", "POST"]);
    expect(card()).toBe("You said what is missing: The caption");
  });

  it("says that it was opened again meanwhile, and does nothing", async () => {
    const w = finished();
    await open(w);
    w.set({ column: "todo" });
    await press("Looks good");
    expect(w.writes).toEqual([]);
    expect(card()).toContain("This task was opened again since, so nothing was sent.");
    await press("Dismiss");
    expect(root.querySelector(".ho-card")).toBeNull();
  });

  it("keeps what was typed when somebody else gets the task at the same moment", async () => {
    const w = finished();
    await open(w);
    await press("Not finished yet…");
    await type("The caption");
    w.next.PATCH = () => { w.set({ assignee: "user:c" as Task["assignee"], assigneeLabel: "Cy" }); throw new MiniApiError("conflict", "A teammate changed assignee.", 409, { reason: "field_conflict", field: "assignee", current: "user:c" }); };
    await press("Not finished yet");
    expect(w.writes).toEqual([["PATCH", "doing"]]);
    expect(card()).toContain("Cy has this task now, so nothing was sent.");
    expect(card()).toContain("What you wrote The caption");
  });

  it("is asked nothing without a finished note, on an open task, or where they may only read", async () => {
    const plain = portal();
    await open(plain);
    expect(root.querySelector(".ho")).toBeNull();
    act(() => render(null, root));
    const again = finished();
    again.set({ column: "doing" });
    await open(again);
    expect(find("Looks good")).toBeUndefined();
    act(() => render(null, root));
    await open(finished(), asha, { write: false });
    expect(find("Looks good")).toBeUndefined();
    expect(find("Not finished yet…")).toBeUndefined();
    expect(root.querySelector(".done-note")?.textContent).toContain("Two images are in.");
  });
});

describe("whoever did the work, and the others", () => {
  it("reads that it looks good, first", async () => {
    const w = finished();
    w.say(asha, looksGoodBody("b"));
    await open(w, ben);
    expect(root.querySelector(".sheet-body .ho")?.textContent).toBe("Asha says it looks good");
    expect(find("Looks good")).toBeUndefined();
  });
  it("reads what is missing in place of the hand-over card, until it is finished again", async () => {
    const w = finished();
    w.say(asha, notYetBody("b", "The caption\nand its link"));
    w.set({ column: "doing" });
    await open(w, ben);
    expect(card()).toContain("Asha says this is not finished yet");
    expect(card()).toContain("The caption\nand its link");
    expect(root.textContent).not.toContain("Asha handed you this");
    await act(async () => { root.querySelector<HTMLButtonElement>(".ho button")?.click(); await settle(); });
    await vi.waitFor(() => expect((document.activeElement as HTMLElement | null)?.id).toBe("ts-comment"));
    w.set({ column: "done" });
    await act(async () => { sync(); await settle(); });
    expect(root.textContent).not.toContain("Asha says this is not finished yet");
  });
  it("is told by the giver only: anybody else is offered nothing", async () => {
    await open(finished(), cy);
    expect(find("Looks good")).toBeUndefined();
    act(() => render(null, root));
    await open(finished(), ben);
    expect(find("Looks good")).toBeUndefined();
  });
});
