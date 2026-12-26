// @vitest-environment happy-dom
// Handing a task over with a note, the receiver's answer, replies that reach the person, and "@" in the comment box.
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { askBackBody, giveBackBody, handoverBody, takeBody } from "@mini/briefs/handover";

const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: {
  on: () => () => {}, onActive: () => () => {}, visible: true, portal: { request: vi.fn() },
  context: { account: "acct", org: "acct/org_1", workspace: "acct/w1" }, ui: { toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
} }));
import { TaskSheet } from "../src/TaskSheet";
import type { BoardData, Comment, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}\n${document.body.textContent}`); return v; };
const person = (id: string, name: string) => ({ id, name, email: `${id}@x.test`, role: "member" });
const asha = person("a", "Asha"), ben = person("b", "Ben"), cy = person("c", "Cy");
const people = [asha, ben, cy];
const base: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release page", notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "a", name: "Asha" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, assignedBy: null,
};
const heldBy = (who: typeof asha, by: typeof asha): Partial<Task> => ({ assignee: `user:${who.id}` as Task["assignee"], assigneeLabel: who.name, assignedBy: `user:${by.id}` as Task["assignedBy"] });

/** A Portal for one task: it assigns, refuses a stale assignment and keeps comments, as crates/mini-portal does. */
function portal(start: Partial<Task>, rows: [typeof asha, string][] = []) {
  let clock = 10;
  const p = {
    me: asha, task: { ...base, ...start } as Task, comments: [] as Comment[], calls: [] as [string, string, Record<string, unknown> | undefined][],
    /** Replaces the answer to the next matching call. */
    next: {} as { patch?: () => Promise<unknown>; post?: () => Promise<unknown> },
    say(who: typeof asha, body: string, parentId?: string) {
      const c: Comment = { id: `c${++clock}`, taskId: "t1", author: { id: who.id, name: who.name }, via: null, body, createdAt: clock, thread: { parentId: parentId ?? null, reactions: [] } };
      p.comments.push(c);
      return c;
    },
    writes: () => p.calls.filter(([m]) => m !== "GET").map(([m, path, body]) => [m, path, body?.body ?? body?.assignee]),
  };
  for (const [who, body] of rows) p.say(who, body);
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    p.calls.push([method, path, body]);
    if (path.endsWith("/bots/members")) return { bots: [] };
    if (method === "GET" && path.endsWith("/comments")) return { comments: [...p.comments] };
    if (method === "POST" && path.endsWith("/comments")) {
      const other = p.next.post;
      delete p.next.post;
      if (other) return other();
      return { comment: p.say(p.me, String(body?.body), body?.parentId as string | undefined) };
    }
    if (method === "PATCH") {
      const other = p.next.patch;
      delete p.next.patch;
      if (other) return other();
      const was = (body?.base as Task | undefined)?.assignee ?? null;
      if (body?.assignee !== undefined && was !== p.task.assignee && body.assignee !== p.task.assignee)
        throw new MiniApiError("conflict", "A teammate changed assignee.", 409, { reason: "field_conflict", field: "assignee", current: p.task.assignee });
      const { base: _, assignee, ...rest } = body ?? {};
      const who = people.find((x) => `user:${x.id}` === assignee);
      p.task = { ...p.task, ...rest, ...(who ? heldBy(who, p.me) : {}), updatedAt: ++clock } as Task;
      return { task: p.task };
    }
    return {};
  });
  return { ...p, p, request };
}
const root = document.createElement("div");
let closed = 0;
async function open(world: ReturnType<typeof portal>, me = asha, can: Partial<BoardData["can"]> = {}, personal = false) {
  world.p.me = me;
  const api = boardApi({ request: world.request as unknown as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
  function Host() {
    const [task, setTask] = useState(world.p.task);
    const data: BoardData = { board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Studio" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], ...(personal ? { personal } : {}) },
      tasks: [task], people, can: { write: true, delete: false, columns: false, ...can } };
    return <TaskSheet task={task} data={data} meId={me.id} api={api} today="2026-12-24" agents={[]} onClose={() => { closed++; }} onSaved={setTask}
      onCommented={() => {}} onDeleted={() => {}} />;
  }
  await act(async () => { render(<Host />, root); });
  await act(settle);
}
beforeEach(() => { document.body.append(root); closed = 0; });
afterEach(() => { act(() => render(null, root)); root.remove(); sdk.toast.mockReset(); sdk.toastError.mockReset(); vi.useRealTimers(); });

const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const find = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => name(b) === want).at(-1);
/** What a press starts is several reads and writes, one after the other. */
const settle = () => new Promise<void>((r) => { setTimeout(r); });
const press = (want: string) => act(async () => { must(find(want), `button ${want}`).click(); await settle(); });
const field = (label: string) => must([...document.querySelectorAll("label")].find((l) => l.textContent === label), label);
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const write = (label: string, value: string) => type(must(document.getElementById(must(field(label).getAttribute("for"))) as HTMLTextAreaElement | null), value);
const choose = async (who: string) => {
  await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>(".ho-form .mini-listbox")][0]).click(); });
  await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent === who), who).click(); });
};
const box = () => must(root.querySelector<HTMLInputElement>('[aria-label="Write a comment"]'));
const key = (k: string, init: KeyboardEventInit = {}) => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); await settle(); });
const text = () => document.body.textContent ?? "";
const NOTE = handoverBody("b", { stands: "Copy is done", next: "Pick two images" });
const fill = async () => { await press("Hand over with a note"); await choose("Ben"); await write("Where it stands (optional)", "Copy is done"); await write("What is next (optional)", "Pick two images"); };

describe("handing a task over", () => {
  it("gives the task first, then posts the note, and says who will be told before the press", async () => {
    const w = portal(heldBy(asha, asha));
    await open(w);
    await fill();
    expect(text()).toContain("Ben will be told.");
    const go = must(find("Hand over"));
    await act(async () => { go.click(); go.click(); await settle(); });
    expect(w.p.writes()).toEqual([["PATCH", "/tasks/t1", "user:b"], ["POST", "/tasks/t1/comments", NOTE]]);
    expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Handed over to Ben");
    expect(text()).toContain("Ben has not answered yet");
    expect(text()).not.toMatch(/usr_|@\{/);
    expect(closed).toBe(0);
  });

  it("keeps unsaved edits in the sheet, says so, and sends none of them", async () => {
    const w = portal(heldBy(asha, asha));
    await open(w);
    const title = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Task title"]'));
    await type(title, "Release page, second draft");
    await fill();
    expect(text()).toContain("Your other changes to this task are not saved.");
    await press("Hand over");
    const patch = must(w.p.calls.find(([m]) => m === "PATCH"))[2];
    expect(Object.keys(must(patch)).sort()).toEqual(["assignee", "base"]);
    expect(w.p.task.title).toBe("Release page");
    expect(title.value).toBe("Release page, second draft");
    await press("Save");
    const saved = must(w.p.calls.filter(([m]) => m === "PATCH").at(-1))[2];
    expect(saved).toMatchObject({ title: "Release page, second draft" });
    expect(saved).not.toHaveProperty("assignee");
    expect(w.p.task).toMatchObject({ title: "Release page, second draft", assignee: "user:b" });
  });

  it("offers the person already picked in the assignee list, and leaves out the holder and the reader", async () => {
    const w = portal(heldBy(cy, asha));
    await open(w);
    await act(async () => { must(root.querySelector<HTMLButtonElement>('.kv .mini-listbox')).click(); });
    await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent === "Ben")).click(); });
    await press("Hand over with a note");
    expect(document.querySelector(".ho-form .mini-listbox")?.textContent).toBe("Ben");
    await act(async () => { must(document.querySelector<HTMLButtonElement>(".ho-form .mini-listbox")).click(); });
    expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Ben"]);
  });

  it("never says the note went when it did not, keeps it, and sends it again once", async () => {
    const w = portal(heldBy(asha, asha));
    w.p.next.post = () => Promise.reject(new Error("The portal could not be reached."));
    await open(w);
    await fill();
    await press("Hand over");
    expect(w.p.task.assignee).toBe("user:b");
    expect(sdk.toast).not.toHaveBeenCalled();
    expect(text()).toContain("Ben has this task now, but your note was not sent.");
    expect(text()).toContain("Where it stands: Copy is done");
    // Leaving asks first: the note is still only here.
    await press("Close");
    expect(closed).toBe(0);
    expect(text()).toContain("Discard your changes?");
    await press("Keep editing");
    const again = must(find("Send the note again"));
    await act(async () => { again.click(); again.click(); await settle(); });
    expect(w.p.comments.map((c) => c.body)).toEqual([NOTE]);
    expect(text()).not.toContain("was not sent");
    expect(text()).toContain("Ben has not answered yet");
  });

  it("does not post twice when the first note arrived and only its answer was lost", async () => {
    const w = portal(heldBy(asha, asha));
    w.p.next.post = async () => { w.p.say(asha, NOTE); throw new Error("Timed out"); };
    await open(w);
    await fill();
    await press("Hand over");
    await press("Send the note again");
    expect(w.p.comments).toHaveLength(1);
    expect(text()).not.toContain("was not sent");
  });

  it("does not take a task a teammate just gave to somebody else, and keeps the words", async () => {
    const w = portal(heldBy(asha, asha));
    await open(w);
    await fill();
    w.p.task = { ...w.p.task, ...heldBy(cy, ben) } as Task;
    await press("Hand over");
    expect(w.p.comments).toEqual([]);
    expect(w.p.task.assignee).toBe("user:c");
    expect(text()).toContain("Cy has this task now. Somebody changed it while you were writing.");
    expect((document.getElementById(must(field("Where it stands (optional)").getAttribute("for"))) as HTMLTextAreaElement).value).toBe("Copy is done");
    await press("Hand over"); // now knowing that it is Cy's
    expect(w.p.task.assignee).toBe("user:b");
    expect(w.p.comments.map((c) => c.body)).toEqual([NOTE]);
  });

  it("asks before a written note is thrown away", async () => {
    const w = portal(heldBy(asha, asha));
    await open(w);
    await fill();
    await press("Cancel");
    expect(text()).toContain("Discard your note?");
    await press("Keep writing");
    await press("Cancel");
    await press("Discard");
    expect(document.querySelector(".ho-form")).toBeNull();
    expect(w.p.writes()).toEqual([]);
  });

  it("is not offered to a viewer, on a finished task or on a personal board", async () => {
    await open(portal(heldBy(asha, asha)), asha, { write: false });
    expect(find("Hand over with a note")).toBeUndefined();
    act(() => render(null, root));
    await open(portal({ ...heldBy(ben, asha), column: "done" }));
    expect(find("Hand over with a note")).toBeUndefined();
    expect(text()).not.toContain("not answered");
    act(() => render(null, root));
    await open(portal(heldBy(asha, asha)), asha, {}, true);
    expect(find("Hand over with a note")).toBeUndefined();
    expect(box().getAttribute("role")).toBeNull();
  });
});

describe("the person who gets it", () => {
  const given = () => portal(heldBy(ben, asha), [[asha, NOTE]]);
  it("reads both lines and answers with one press", async () => {
    const w = given();
    await open(w, ben);
    const card = must(root.querySelector(".ho-card"));
    expect(card.textContent).toContain("Asha handed you this");
    expect(card.textContent).toContain("Copy is done");
    expect(card.textContent).toContain("Pick two images");
    expect(card.textContent).toContain("Asha will be told your answer.");
    const have = must(find("I have this"));
    // Save is the window's one primary button; the answer comes first in its card instead.
    expect([...document.querySelectorAll(".btn.primary")].map((b) => b.textContent)).toEqual(["Save"]);
    expect([...card.querySelectorAll(".ho-acts button")].map((b) => b.textContent)).toEqual(["I have this", "Ask", "Give back"]);
    await act(async () => { have.click(); have.click(); await settle(); });
    expect(w.p.writes()).toEqual([["POST", "/tasks/t1/comments", takeBody("a")]]);
    expect(root.querySelector(".ho-card")).toBeNull();
    expect(root.querySelector(".ho-line")?.textContent).toBe("You have this");
  });
  it("keeps the card when the answer does not go through", async () => {
    const w = given();
    w.p.next.post = () => Promise.reject(new Error("The portal could not be reached."));
    await open(w, ben);
    await press("I have this");
    expect(root.querySelector(".ho-card")?.textContent).toContain("The portal could not be reached.");
    await press("I have this");
    expect(root.querySelector(".ho-line")?.textContent).toBe("You have this");
  });
  it("gives it back with a reason, which the giver then reads", async () => {
    const w = given();
    await open(w, ben);
    await press("Give back");
    expect(text()).toContain("Asha will be told.");
    await write("Why (optional)", "Away until Monday");
    await press("Give back");
    expect(w.p.writes()).toEqual([["PATCH", "/tasks/t1", "user:a"], ["POST", "/tasks/t1/comments", giveBackBody("a", "Away until Monday")]]);
    expect(root.querySelector(".ho-line")?.textContent).toBe("You gave this back: Away until Monday");
    act(() => render(null, root));
    await open(w, asha);
    expect(root.querySelector(".ho-line")?.textContent).toBe("Came back from Ben: Away until Monday");
    expect(root.querySelector(".ho-card")).toBeNull();
  });
  it("is asked for it back, and either gives it back or says that they still have it", async () => {
    const asked = () => { const w = portal(heldBy(ben, asha)); w.p.say(asha, handoverBody("b", { know: "Away until 5 January" })); w.p.say(ben, takeBody("a")); w.p.say(asha, askBackBody("b")); return w; };
    const w = asked();
    await open(w);
    expect(text()).toContain("You asked Ben for it back");
    act(() => render(null, root));
    await open(w, ben);
    expect(text()).toContain("Asha asked for this back");
    await press("I still have this");
    expect(w.p.comments.at(-1)?.body).toBe(takeBody("a"));
    expect(text()).toContain("You have this");
    act(() => render(null, root));
    const back = asked();
    await open(back, ben);
    await press("Give back"); await press("Give back");
    expect(back.p.task.assignee).toBe("user:a");
    expect(back.p.comments.at(-1)?.body).toBe(giveBackBody("a"));
    act(() => render(null, root));
    await open(asked(), ben, { write: false });
    expect(find("Give back")).toBeUndefined();
  });

  it("does not give back a task that is no longer theirs", async () => {
    const w = given();
    await open(w, ben);
    await press("Give back");
    w.p.task = { ...w.p.task, ...heldBy(cy, asha) } as Task;
    await press("Give back");
    expect(text()).toContain("Cy has this task now, so there is nothing to give back.");
    expect(must(find("Give back")).disabled).toBe(true);
    expect(w.p.task.assignee).toBe("user:c");
    expect(w.p.comments).toHaveLength(1);
  });
  it("asks the giver in a reply to the hand-over", async () => {
    const w = given();
    await open(w, ben);
    await press("Ask");
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
    expect(document.activeElement).toBe(box());
    expect(root.querySelector("#ts-told")?.textContent).toBe("Asha will be told.");
    await type(box(), "Which folder?");
    await key("Enter");
    expect(w.p.comments.at(-1)).toMatchObject({ body: "Which folder? @{a}", thread: { parentId: w.p.comments[0]?.id } });
  });
  it("can say so for a task that was only assigned, with no lines to answer", async () => {
    const w = portal(heldBy(ben, asha));
    await open(w, ben);
    expect(root.querySelector(".ho-card")?.textContent).toContain("Asha handed you this");
    expect(find("Ask")).toBeUndefined();
    expect(find("Give back")).toBeUndefined();
    await press("I have this");
    expect(w.p.comments.map((c) => c.body)).toEqual([takeBody("a")]);
  });
  it("shows everybody else one quiet line, and a viewer who holds it no buttons", async () => {
    const w = given();
    await open(w, cy);
    expect(root.querySelector(".ho-card")).toBeNull();
    expect(root.querySelector(".ho-line")?.textContent).toBe("Ben has not answered yet");
    act(() => render(null, root));
    await open(w, ben, { write: false });
    expect(root.querySelector(".ho-card")?.textContent).toContain("Pick two images");
    expect(root.querySelectorAll(".ho-card button")).toHaveLength(0);
  });
});

describe("a reply reaches the person it answers", () => {
  const talk = () => portal({}, [[ben, "Is the copy final?"], [asha, "Nearly"]]);
  const reply = (n: number) => act(async () => { must([...root.querySelectorAll<HTMLButtonElement>(".cm button")].filter((b) => b.textContent === "Reply")[n]).click(); });
  it("says so before the press and names them in what is sent", async () => {
    const w = talk();
    await open(w);
    await reply(0);
    expect(root.querySelector("#ts-told")?.textContent).toBe("Ben will be told.");
    await type(box(), "Yes, it is");
    await press("Post comment");
    expect(w.p.comments.at(-1)?.body).toBe("Yes, it is @{b}");
    expect(root.querySelector("#ts-told")?.textContent).toBe("");
  });
  it("leaves them out with one press, and starts again with the next reply", async () => {
    const w = talk();
    await open(w);
    await reply(0);
    await press("Do not tell Ben");
    expect(root.querySelector("#ts-told")?.textContent).toBe("Ben will not be told.");
    await type(box(), "Never mind");
    await press("Post comment");
    expect(w.p.comments.at(-1)?.body).toBe("Never mind");
    await reply(0);
    expect(root.querySelector("#ts-told")?.textContent).toBe("Ben will be told.");
  });
  it("tells nobody about an answer to oneself", async () => {
    const w = talk();
    await open(w);
    await reply(1);
    expect(root.querySelector("#ts-told")?.textContent).toBe("");
    await type(box(), "Done now");
    await press("Post comment");
    expect(w.p.comments.at(-1)?.body).toBe("Done now");
  });
  it("keeps the words and who they name when the send fails", async () => {
    const w = talk();
    w.p.next.post = () => Promise.reject(new Error("Not now"));
    await open(w);
    await type(box(), "@C");
    await key("Enter");
    await press("Post comment");
    expect(box().value).toBe("@Cy ");
    expect(root.querySelector("#ts-told")?.textContent).toBe("Cy will be told.");
    await press("Post comment");
    expect(w.p.comments.at(-1)?.body).toBe("@{c}");
  });
});

describe("typing @ in the comment box", () => {
  const options = () => [...root.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  it("offers teammates, moves with the arrows, and Enter puts one in without sending", async () => {
    const w = portal({});
    await open(w);
    await type(box(), "Ask @");
    expect(options()).toEqual(["Ben", "Cy"]);
    expect(box().getAttribute("aria-expanded")).toBe("true");
    const active = () => document.getElementById(must(box().getAttribute("aria-activedescendant")));
    expect(active()?.textContent).toBe("Ben");
    await key("ArrowDown");
    expect(active()?.textContent).toBe("Cy");
    expect(active()?.getAttribute("aria-selected")).toBe("true");
    await key("Enter");
    expect(box().value).toBe("Ask @Cy ");
    expect(options()).toEqual([]);
    expect(w.p.writes()).toEqual([]);
    await key("Enter");
    expect(w.p.comments.at(-1)?.body).toBe("Ask @{c}");
  });
  it("closes with Escape and leaves the sheet and the words alone", async () => {
    await open(portal({}));
    await type(box(), "@b");
    await key("Escape");
    expect(options()).toEqual([]);
    expect(closed).toBe(0);
    expect(text()).not.toContain("Discard your changes?");
    await type(box(), "@be");
    expect(options()).toEqual([]);
    await type(box(), "@be and @");
    expect(options()).toEqual(["Ben", "Cy"]);
  });
  it("does nothing while letters are still being composed", async () => {
    const w = portal({});
    await open(w);
    await act(async () => { box().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await type(box(), "@b");
    expect(options()).toEqual([]);
    await key("Enter", { isComposing: true });
    expect(box().value).toBe("@b");
    await act(async () => { box().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
    expect(options()).toEqual(["Ben"]);
    expect(w.p.writes()).toEqual([]);
  });
});
