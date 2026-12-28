// @vitest-environment happy-dom
// After a task is moved to Done, or to Review, on a team board: who is offered to be told, what is sent, and when the offer goes away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Comment, Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), fresh: vi.fn(), toastError: vi.fn(), poll: (() => {}) as () => void, kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); },
    compareExchange: async (k: string, _was: unknown, next: unknown) => { h.kv.set(k, structuredClone(next)); return true; } },
  call: async () => ({}), ui: { toast() {}, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: h.fresh,
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: ({ onChange }: { onChange: () => void }) => { h.poll = onChange; return true; } }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

import { Board } from "../src/Board";
import { FinishedBar, useFinishedOffer } from "../src/FinishedOffer";

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}`); return v; };
const person = (id: string, name: string) => ({ id, name, email: `${name.toLowerCase()}@x.test`, role: "member" });
const people = [person("u-asha", "Asha"), person("u-ben", "Ben"), person("u-cy", "Cy")];
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "doing", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "u-me", name: "Me" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const by = (id: string) => ({ createdBy: { id, name: id } });
const waits = (id: string, who: string, on: string) => task(id, { column: "todo", assignee: `user:${who}` as Task["assignee"], assigneeLabel: who, blockedBy: [{ id: on, title: on }], blocked: true });

let withReview: boolean, review: object | null, tasks: Task[], posted: Comment[], write: boolean, onPost: ((body: string) => Promise<unknown> | undefined) | undefined, clock: number;
const root = document.createElement("div");
document.body.append(root);
beforeEach(() => {
  withReview = false; review = null; tasks = []; posted = []; write = true; onPost = undefined; clock = 10;
  h.request.mockImplementation(async (_account: string, method: string, path: string, body?: { column?: string; index?: number; body?: string }) => {
    const id = decodeURIComponent(/tasks\/([^/]+)/.exec(path)?.[1] ?? "");
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, fields: [], reviewWorkflow: review,
      columns: ["To do", "Doing", ...(withReview ? ["Review"] : []), "Done"].map((name) => ({ id: name.toLowerCase().replace(" ", ""), name })) }, tasks: structuredClone(tasks), people: [person("u-me", "Me"), ...people], can: { write, columns: true } };
    if (method === "GET" && path === "me") return { user: { id: "u-me", name: "Me" } };
    if (method === "GET" && id && !path.endsWith("/comments")) return { task: must(tasks.find((x) => x.id === id)), reviewedRevision: "a".repeat(64), completionReviewedRevision: "a".repeat(64), completionAuthority: { canComplete: true, workflowRevision: "r1" }, comments: [] };
    if (method === "GET") return { milestones: [], notifications: [], members: [], decisions: [], references: [], bots: [], tasks: [] };
    if (method === "POST" && path.endsWith("/comments")) {
      const answer = await onPost?.(must(body?.body));
      const c: Comment = { id: `c${posted.length + 1}`, taskId: id, author: { id: "u-me", name: "Me" }, via: null, body: must(body?.body), createdAt: Date.now() };
      if (answer !== "refused") posted.push(c);
      if (answer === "lost") throw Object.assign(new Error("gone"), { code: "timeout" });
      return { comment: c };
    }
    const t = must(tasks.find((x) => x.id === id), path);
    const next = { ...t, ...(body?.column ? { column: body.column } : {}), updatedAt: ++clock };
    tasks = tasks.map((x) => (x === t ? next : x));
    return { task: next };
  });
  h.fresh.mockImplementation(async () => ({ comments: structuredClone(posted) }));
});
afterEach(async () => { await act(() => render(null, root)); vi.useRealTimers(); h.request.mockReset(); h.fresh.mockReset(); h.toastError.mockReset(); h.kv.clear(); });

const pause = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function mount(rows: Task[], ctx: object = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }) {
  tasks = rows;
  await act(async () => render(<Board ctx={ctx as never} />, root));
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]").length).toBeGreaterThan(0));
  await pause();
}
const card = (id: string) => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`), id);
const move = async (id: string, k = "ArrowRight") => {
  card(id).focus();
  await act(async () => { card(id).dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey: true, bubbles: true, cancelable: true })); });
  await pause();
};
const bar = () => root.querySelector<HTMLElement>(".done-tell");
const box = () => must(bar()?.querySelector("input"), "the box");
const button = (label: string, at: ParentNode = root) => [...at.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = async (label: string) => { await act(async () => must(button(label), label).click()); await pause(); };
const type = async (value: string) => { await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
const refresh = async () => { await act(async () => h.poll()); await pause(); };

it("offers to tell the person who assigned it, its maker and who waits, leaves the keyboard on the card, and tells them once", async () => {
  await mount([task("a", { ...by("u-ben"), assignedBy: "user:u-asha" as Task["assignedBy"] }), waits("w", "u-cy", "a")]);
  await move("a");
  expect(bar()?.getAttribute("aria-label")).toBe("Finished. Tell Asha, Ben and Cy?");
  expect(bar()?.textContent).toContain("about Task a");
  expect(document.activeElement).toBe(card("a"));
  expect(root.querySelector(".tb-sr")?.textContent).toContain("You can tell Asha, Ben and Cy that it is finished.");
  expect(posted).toEqual([]);
  await press("Do not tell Ben");
  await type("Shipped to everyone.");
  await act(async () => { const b = must(button("Tell them")); b.click(); b.click(); });
  await pause();
  expect(posted.map((c) => [c.taskId, c.body])).toEqual([["a", "Finished. @{u-asha} @{u-cy}\nShipped to everyone."]]);
  expect(bar()?.textContent).toContain("Told Asha and Cy");
  expect(bar()?.querySelector("input")).toBeNull();
  await press("Dismiss");
  expect(bar()).toBeNull();
});

it("asks nothing when nobody would be told, on a move elsewhere, and of someone who did not move it", async () => {
  await mount([task("mine"), task("b", by("u-ben")), task("c", { ...by("u-ben"), order: 1 })]);
  await move("mine");
  expect(bar()).toBeNull();
  await move("b", "ArrowLeft");
  expect(bar()).toBeNull();
  tasks = tasks.map((t) => (t.id === "c" ? { ...t, column: "done", updatedAt: ++clock } : t)); // a teammate finished it
  await refresh();
  expect(card("c").closest(".col")?.classList.contains("completed")).toBe(true);
  expect(bar()).toBeNull();
});

it("never shows on a personal board or to someone who can only view", async () => {
  await mount([], { workspace: "local:ws_1" });
  await move(must(root.querySelector<HTMLElement>("[data-task]")?.dataset.task));
  await move(must(root.querySelector<HTMLElement>("[data-task]")?.dataset.task));
  expect(bar()).toBeNull();
  await act(() => render(null, root));
  write = false;
  await mount([task("a", by("u-ben"))]);
  await move("a");
  expect(bar()).toBeNull();
});

it("goes with an undo of the move, which still works, and brings back what was typed when it is finished again", async () => {
  await mount([task("a", by("u-ben"))]);
  await move("a");
  await type("Half of it");
  expect(root.querySelector(".tb-undo + .done-tell")).not.toBeNull();
  await act(async () => must(root.querySelector<HTMLButtonElement>(".tb-undo-btn")).click());
  await pause();
  expect(tasks[0]?.column).toBe("doing");
  expect(bar()).toBeNull();
  await move("a");
  expect(box().value).toBe("Half of it");
});

it("goes when a teammate moves the task out of Done or deletes it, and gives the keyboard back to a card", async () => {
  await mount([task("a", by("u-ben")), task("b", { ...by("u-cy"), order: 1 })]);
  await move("a");
  box().focus();
  tasks = tasks.map((t) => (t.id === "a" ? { ...t, column: "doing", updatedAt: ++clock } : t));
  await refresh();
  expect(bar()).toBeNull();
  expect(document.activeElement).toBe(card("a"));
  await move("b");
  expect(bar()?.textContent).toContain("Cy");
  tasks = tasks.filter((t) => t.id !== "b");
  await refresh();
  expect(bar()).toBeNull();
  expect(posted).toEqual([]);
});

it("stays while an older reading of the board, from before the move, comes in late", async () => {
  await mount([task("t1", by("u-asha")), task("t2")]);
  const before = structuredClone(tasks);
  await move("t1");
  const after = tasks;
  tasks = before;
  await act(async () => h.poll()); await pause();
  expect(card("t1").closest('[aria-label^="Done"], .col')?.classList.contains("completed")).toBe(false);
  tasks = after;
  await act(async () => h.poll()); await pause();
  expect(bar()?.textContent).toContain("Asha");
  tasks = after.map((x) => (x.id === "t1" ? { ...x, column: "doing", updatedAt: ++clock } : x));
  await act(async () => h.poll()); await pause();
  expect(bar()).toBeNull();
});

it("names what everyone on the board can open of the task's linked work, unless it is taken off", async () => {
  const done = task("t1", { ...by("u-asha"), column: "done", updatedAt: 5 }), api = { comments: async () => posted, addComment: async (id: string, body: string) => { const c = { id: `c${posted.length}`, taskId: id, author: { id: "u-me", name: "Me" }, via: null, body, createdAt: Date.now() } as Comment; posted.push(c); return c; } };
  let offer: ReturnType<typeof useFinishedOffer> | undefined;
  function Line() {
    offer = useFinishedOffer({ on: true, api: api as never, tasks: [done], people: people as never, meId: "u-me", doneColumn: "done", links: () => [{ title: "Poster\n@{u-ben} text" }, { title: "Photos" }], say() {}, onTold() {} });
    return <FinishedBar finished={offer} />;
  }
  await act(async () => render(<Line />, root));
  await act(async () => { offer?.moved("doing", done); }); await pause(450);
  expect(bar()?.textContent).toContain("2 linked items");
  await type("Two sizes."); await press("Tell them");
  expect(posted[0]?.body.split("\n")).toEqual(["Finished. @{u-asha}", "Two sizes.", expect.stringMatching(/^Linked: Poster .+ text, Photos$/)]);
  expect(posted[0]?.body.split("\n").slice(1).join()).not.toContain("@{u-ben}");
  await act(async () => render(null, root)); posted = [];
  await act(async () => render(<Line />, root));
  await act(async () => { offer?.moved("doing", done); }); await pause(450);
  await press("Do not mention the linked work");
  await press("Tell them");
  expect(posted.map((c) => c.body)).toEqual(["Finished. @{u-asha}"]);
});

it("lets the newest finished task take the place of an offer nobody touched, and keeps one that is half written", async () => {
  await mount([task("a", by("u-ben")), task("b", { ...by("u-cy"), order: 1 }), task("c", { ...by("u-asha"), order: 2 })]);
  await move("a");
  await move("b");
  expect(root.querySelectorAll(".done-tell")).toHaveLength(1);
  expect(bar()?.getAttribute("aria-label")).toBe("Finished. Tell Cy?");
  expect(button("Do not tell Cy")).toBeUndefined(); // the last name stays; closing is the way to tell nobody
  await act(async () => must(button("Tell them")).click()); // meant for the offer that was just there
  expect(posted).toEqual([]);
  await type("Done and");
  await move("c");
  expect(bar()?.getAttribute("aria-label")).toBe("Finished. Tell Cy?");
  expect(box().value).toBe("Done and");
  await press("Do not tell anybody");
  expect(bar()).toBeNull();
});

it("keeps the words and says why when the portal turns it down", async () => {
  await mount([task("a", by("u-ben"))]);
  await move("a");
  await type("All good");
  onPost = async () => { throw Object.assign(new Error("You can only read this board now."), { code: "forbidden" }); };
  await press("Tell them");
  expect(bar()?.querySelector('[role="alert"]')?.textContent).toBe("You can only read this board now.");
  expect(bar()?.textContent).not.toContain("Told");
  expect(box().value).toBe("All good");
  onPost = undefined;
  await press("Tell them");
  expect(posted).toHaveLength(1);
  expect(bar()?.textContent).toContain("Told Ben");
});

it("does not send twice when the answer was lost, and says it waits until it is seen", async () => {
  await mount([task("a", by("u-ben"))]);
  await move("a");
  onPost = async () => "lost";
  h.fresh.mockRejectedValue(Object.assign(new Error("offline"), { code: "network_error" }));
  await press("Tell them");
  expect(bar()?.textContent).toContain("This goes to Ben once you are online"); // kept on this device (offlineBoard.ts)
  expect(bar()?.textContent).not.toContain("Told");
  h.fresh.mockImplementation(async () => ({ comments: structuredClone(posted) }));
  await act(async () => h.poll());
  await pause();
  expect(h.request.mock.calls.filter(([, method, path]) => method === "POST" && String(path).endsWith("/comments"))).toHaveLength(1);
  expect(posted).toHaveLength(1);
});

it("offers it after the status is saved in the task sheet, once the sheet is closed", async () => {
  await mount([task("a", by("u-ben"))]);
  await act(async () => card("a").click());
  const status = await vi.waitFor(() => must(root.querySelector<HTMLSelectElement>("#ts-col")));
  await act(async () => { status.value = "done"; status.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(bar()).toBeNull();
  await press("Save");
  await vi.waitFor(() => expect(root.querySelector("#ts-col")).toBeNull());
  expect(bar()?.getAttribute("aria-label")).toBe("Finished. Tell Ben?");
});

it("leaves by itself when nobody touches it", async () => {
  await mount([task("a", by("u-ben"))]);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  card("a").focus();
  await act(async () => { card("a").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); await vi.advanceTimersByTimeAsync(50); });
  expect(bar()).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(91_000); });
  expect(bar()).toBeNull();
  expect(posted).toEqual([]);
});

it("offers it after a review is confirmed, not while it is asked for", async () => {
  review = { reviewColumn: "doing", doneColumn: "done", reviewerId: "u-me", revision: "r1" };
  await mount([task("a", by("u-ben"))]);
  await move("a");
  expect(bar()).toBeNull();
  await vi.waitFor(() => must(button("Mark as done"), root.querySelector(".mini-dialog")?.textContent ?? "no dialog"));
  await press("Mark as done");
  await vi.waitFor(() => expect(bar()?.getAttribute("aria-label")).toBe("Finished. Tell Ben?"));
});

const givenBy = (id: string) => ({ assignedBy: `user:${id}` as Task["assignedBy"] });

it("asks the one who assigned it to look, with what to look at, once, and leaves the keyboard on the card", async () => {
  withReview = true;
  await mount([task("a", { ...by("u-ben"), ...givenBy("u-asha") }), waits("w", "u-cy", "a")]);
  await move("a");
  expect(bar()?.getAttribute("aria-label")).toBe("Ready for review. Tell Asha?");
  expect(document.activeElement).toBe(card("a"));
  expect(root.querySelector(".tb-sr")?.textContent).toContain("You can tell Asha that it is ready for review.");
  expect(posted).toEqual([]);
  expect(box().getAttribute("aria-label")).toBe("What to look at, optional");
  await type("The second page.");
  await act(async () => { const b = must(button("Tell them")); b.click(); b.click(); });
  await pause();
  expect(posted.map((c) => [c.taskId, c.body])).toEqual([["a", "Ready for review. @{u-asha}\nThe second page."]]);
  expect(bar()?.textContent).toContain("Told Asha");
  // On to Done: the finished offer takes the same place, for everybody who waits on it.
  await move("a");
  expect(root.querySelectorAll(".done-tell")).toHaveLength(1);
  expect(bar()?.getAttribute("aria-label")).toBe("Finished. Tell Asha, Ben and Cy?");
  expect(box().value).toBe("");
});

it("tells the board's reviewer before whoever assigned it, and goes when the task leaves Review", async () => {
  withReview = true;
  review = { reviewColumn: "review", doneColumn: "done", reviewerId: "u-cy", revision: "r1" };
  await mount([task("a", givenBy("u-asha"))]);
  await move("a");
  expect(bar()?.getAttribute("aria-label")).toBe("Ready for review. Tell Cy?");
  await type("Half");
  tasks = tasks.map((t) => ({ ...t, column: "doing", updatedAt: ++clock }));
  await refresh();
  expect(bar()).toBeNull();
  await move("a");
  expect(box().value).toBe("Half");
  expect(posted).toEqual([]);
});

it("lets the person choose who looks at it when nobody is named, or somebody else than the one offered", async () => {
  withReview = true;
  await mount([task("a", givenBy("u-me")), task("b", { ...givenBy("u-ben"), order: 1 })]);
  await move("a");
  expect(bar()?.getAttribute("aria-label")).toBe("Ready for review. Who should look at it?");
  expect(must(button("Tell them")).disabled).toBe(true);
  await act(async () => must(bar()?.querySelector<HTMLElement>(".done-tell-who button")).click());
  const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options().map((o) => o.textContent)).toEqual(["Asha", "Ben", "Cy"]); // never the reader
  await act(async () => must(options()[2]).click());
  await pause(450); // a press right after an offer came is not taken for one on it
  expect(bar()?.getAttribute("aria-label")).toBe("Ready for review. Tell Cy?");
  await press("Tell them");
  expect(posted.map((c) => c.body)).toEqual(["Ready for review. @{u-cy}"]);
  await move("b");
  await press("Choose somebody other than Ben");
  expect(bar()?.getAttribute("aria-label")).toBe("Ready for review. Who should look at it?");
  expect(posted).toHaveLength(1);
});

it("does not ask for a review of a task taken out of Done, nor of someone who can only view", async () => {
  withReview = true;
  await mount([task("a", { ...givenBy("u-asha"), column: "done" })]);
  await move("a", "ArrowLeft");
  expect(tasks[0]?.column).toBe("review");
  expect(bar()).toBeNull();
});

it("shows what to look at in the task while it is in Review", async () => {
  withReview = true;
  await mount([task("a", givenBy("u-asha")), task("b", { column: "review" })]);
  posted = [{ id: "c1", taskId: "b", author: { id: "u-ben", name: "Ben" }, via: null, body: "Ready for review. @{u-me}\nOnly the numbers", createdAt: 5 }];
  await act(async () => card("b").click());
  await vi.waitFor(() => expect(root.querySelector(".done-note")?.textContent).toContain("What to look at"));
  expect(root.querySelector(".done-note-words")?.textContent).toBe("Only the numbers");
});
