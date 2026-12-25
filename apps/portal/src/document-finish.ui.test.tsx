// @vitest-environment happy-dom
// The end of a document's review as people meet it in a project: news that comes in while somebody reads or types, a note that
// becomes a task, finishing, and a reminder. Over a small Portal that keeps what it is sent and tells of changes as the real one does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { ReviewNote } from "./docReview";
import { answerId, answerValue, askId, askValue, dealtBody, type Entry } from "./docRound";

const ASHA = { id: "asha", name: "Asha" }, BEN = { id: "ben", name: "Ben" }, CHEN = { id: "chen", name: "Chen" };
const PEOPLE = [ASHA, BEN, CHEN];
const hash = (n: number) => String(n).repeat(64), DAY = 86_400_000;
type Call = { method: string; path: string; body?: Record<string, unknown> & { ops?: { id: string; value: unknown; ifSeq: number }[] } };
type Task = { id: string; title: string; notes: string; column: string; assignee: string | null; assigneeLabel: string | null; createdBy: { id: string; name: string } };
const portal = vi.hoisted(() => ({
  revisions: 1, entries: new Map<string, Entry>(), notes: [] as ReviewNote[], tasks: [] as Task[], calls: [] as Call[], canWrite: true, me: "asha", seq: 1, now: 0,
  fault: undefined as undefined | "lost before" | "lost after" | "refused", boardDown: false, opened: [] as unknown[],
  hear: new Set<(e: Record<string, unknown>) => void>(), ticks: new Set<() => void>(),
}));
const fail = (status: number, message = "away") => Object.assign(new Error(message), { status, code: status === 404 ? "not_found" : "internal" });

vi.mock("@mini/sdk", async (orig) => {
  const answer = async (method: string, path: string, body?: Call["body"]): Promise<unknown> => {
    portal.calls.push({ method, path, ...(body ? { body } : {}) });
    const at = <T,>(v: T): T => structuredClone(v);
    if (method === "GET") {
      if (path.includes("/collab/")) return at({ entries: Object.fromEntries(portal.entries), capabilities: { canWrite: portal.canWrite } });
      if (path === "/projects/p1/document-reviews") return { reviews: [{ id: "drv", title: "Plan", latestRevision: portal.revisions, comments: portal.notes.length, onOlderRevisions: 0 }] };
      if (path === "/document-reviews/drv") return at({ review: { id: "drv", projectId: "p1", title: "Plan", latestRevision: portal.revisions, canRevise: portal.me === "asha", createdBy: ASHA },
        revisions: Array.from({ length: portal.revisions }, (_, i) => ({ revision: i + 1, sha256: hash(i + 1), createdAt: i + 1 === 1 ? 1 : portal.now, createdBy: ASHA })), comments: portal.notes });
      const rev = Number(/revisions\/(\d+)$/.exec(path)?.[1]);
      if (rev) return { review: { id: "drv", projectId: "p1" }, revision: { revision: rev, fileName: "plan.pdf" }, textLayer: true, pages: [{ page: 1, text: `Text ${rev}.`, hasText: true }] };
      if (path === "/projects/p1/board") { if (portal.boardDown) throw fail(503); return at({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: portal.tasks }); }
      if (path.startsWith("/projects/p1/members")) return { members: PEOPLE.map((p) => ({ userId: p.id, name: p.name, role: "member" })) };
      throw fail(404);
    }
    const { fault } = portal;
    portal.fault = undefined;
    if (fault === "refused") throw fail(400, "This person cannot be given work here.");
    if (fault === "lost before") throw fail(0);
    let done: unknown = {};
    if (body?.ops) {
      const [op] = body.ops;
      if (op && (portal.entries.get(op.id)?.seq ?? 0) !== op.ifSeq) done = { applied: [], rejected: [{ i: 0, code: "conflict" }] };
      else if (op) { const seq = ++portal.seq; portal.entries.set(op.id, { id: op.id, value: op.value, by: portal.me, at: portal.now, seq }); done = { applied: [{ i: 0, seq }], rejected: [] }; }
    } else if (path === "/projects/p1/tasks") {
      const to = String(body?.assignee ?? "").replace("user:", ""), t = { id: `t${portal.tasks.length + 1}`, title: String(body?.title), notes: String(body?.notes), column: "todo", assignee: to ? `user:${to}` : null,
        assigneeLabel: PEOPLE.find((p) => p.id === to)?.name ?? null, createdBy: PEOPLE.find((p) => p.id === portal.me) ?? ASHA };
      portal.tasks.push(t); done = { task: at(t) };
    }
    if (fault === "lost after") throw fail(0);
    return done;
  };
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { context: { workspace: "w1" }, visible: true, kv: { get: async () => null, set: async () => {} },
    on: (type: string, cb: (e: Record<string, unknown>) => void) => { if (type !== "portal.event") return () => {}; portal.hear.add(cb); return () => portal.hear.delete(cb); },
    onActive: () => () => {}, activeInterval: (cb: () => void) => { portal.ticks.add(cb); return () => portal.ticks.delete(cb); },
    ui: { openView: (v: unknown) => { portal.opened.push(v); } },
    portal: { request: (_: string, method: string, path: string, body?: Call["body"]) => answer(method, path, body) }, intents: { send: async () => ({ ok: true }) } } };
});

const root = document.createElement("div");
const text = () => root.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string, times = 1) => {
  await vi.waitFor(() => { if (!button(name)) throw new Error(`no button "${name}" in ${text()}`); });
  await act(async () => { const b = button(name); for (let i = 0; i < times; i++) b?.click(); });
};
const says = (words: string) => vi.waitFor(() => expect(text()).toContain(words), { timeout: 3000 });
const box = () => root.querySelector("textarea");
const type = async (words: string) => {
  await vi.waitFor(() => { if (!box()) throw new Error("nowhere to type"); });
  await act(async () => { const t = box() as HTMLTextAreaElement; t.value = words; t.dispatchEvent(new Event("input", { bubbles: true })); });
};
const writes = () => portal.calls.filter((c) => c.method === "POST");
/** The Portal tells that the round changed. */
const news = () => act(async () => { for (const f of portal.hear) f({ type: "portal.event", action: "collab.ops", targetId: "dev.mini.reader/review-looks", account: "acct", orgId: "o1", projectId: "p1" }); });
const revised = () => act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["snapshots"] } })); });
const later = () => act(async () => { for (const f of portal.ticks) f(); });
async function open(me: typeof ASHA) {
  const { setAccount, clearPortalGetCache } = await import("./portal");
  const { DocumentReviews } = await import("./sections/DocumentReviews");
  setAccount("acct"); clearPortalGetCache();
  portal.me = me.id;
  await act(async () => { render(<DocumentReviews projectId="p1" wanted="drv" team={{ account: "acct", org: "o1", workspace: "w1", project: "p1", me }} />, root); });
  await says("Open in Reader");
}
const put = (id: string, by: string, value: unknown, at = portal.now) => portal.entries.set(id, { id, by, value, at, seq: ++portal.seq });
const asked = (people: Parameters<typeof askValue>[1] = [BEN], at?: number, o: Parameters<typeof askValue>[2] = {}) => put(askId("asha", "drv"), "asha", askValue(ASHA, people, o), at);
const answers = (who: typeof BEN, says: "good" | "changes", rev = 1, line = "") => put(answerId(who.id, "drv"), who.id, answerValue(undefined, who, { rev, hash: hash(rev), says, line }));
const note = (id = "n1", by = BEN): ReviewNote => ({ id, revision: 1, body: `Monday is a holiday (${id}).`, author: by, outdated: false, anchor: { kind: "passage", page: 1, quote: "Monday" },
  onLatest: { revision: 1, state: "current", pages: [1] }, cites: { text: "" }, reference: { reviewId: "drv", revision: 1, page: 1, quote: "Monday", commentId: id }, replies: [] });
const dealt = (n: ReviewNote, by = ASHA) => { n.replies.push({ id: `${n.id}r${n.replies.length}`, body: dealtBody(), author: by, cites: { text: "" } }); };

beforeAll(() => import("./sections/DocumentReviews"), 30_000);
beforeEach(async () => {
  document.body.append(root);
  (await import("./sections/DocumentRound")).forgetDrafts();
  Object.assign(portal, { revisions: 1, entries: new Map(), notes: [], tasks: [], calls: [], canWrite: true, fault: undefined, boardDown: false, seq: 1, opened: [], now: Date.now() });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

// ---------------------------------------------------------------- live

it("an answer, a note and a reply of a teammate come in while the person writes, and the box they write in stays", async () => {
  asked([BEN, CHEN]); portal.notes = [note()];
  await open(ASHA);
  await press("Reply");
  await type("It is Tuesday now, bec");
  const writing = box();
  answers(BEN, "changes", 1, "The date");
  await news();
  await says("Ben wants changes, with 1 note still open.");
  portal.notes.push(note("n2", CHEN)); dealt(portal.notes[0] as ReviewNote, BEN);
  await later();
  await says("Monday is a holiday (n2).");
  // Ben's note was settled by Ben meanwhile: it says so and stays where it is.
  expect(text()).toContain("Dealt with");
  expect(text()).not.toContain("1 note dealt with");
  expect(text()).toContain("New");
  expect(box()).toBe(writing);
  expect(box()?.value).toBe("It is Tuesday now, bec");
});

it("a burst of news is one read, news of another project is none, and nothing new leaves the page alone", async () => {
  asked();
  await open(BEN);
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  portal.calls = [];
  await act(async () => { for (const f of portal.hear) f({ type: "portal.event", action: "collab.ops", targetId: "dev.mini.reader/review-looks", account: "acct", orgId: "o1", projectId: "p2" }); });
  await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  expect(portal.calls).toEqual([]);
  await news(); await news(); await news();
  await vi.waitFor(() => expect(portal.calls.length).toBeGreaterThan(0));
  await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  expect(portal.calls.filter((c) => c.path.includes("/collab/"))).toHaveLength(1);
});

it("a new revision never turns an answer that is being given into one about a file nobody has seen", async () => {
  asked();
  await open(BEN);
  await press("Needs changes…");
  await type("The date is a holi");
  const writing = box();
  portal.revisions = 2;
  await revised();
  await says("Revision 2 was shared while you were here.");
  expect(box()).toBe(writing);
  expect(box()?.value).toBe("The date is a holi");
  expect(button("Tell Asha it needs changes")?.disabled).toBe(true);
  await press("Answer for revision 2");
  await press("Tell Asha it needs changes");
  await says("You asked for changes. “The date is a holi”");
  expect(portal.entries.get(answerId("ben", "drv"))?.value).toMatchObject({ answers: [{ rev: 2, hash: hash(2) }] });
});

it("words that are being written stay when the review is finished meanwhile", async () => {
  asked();
  await open(BEN);
  await press("Needs changes…");
  await type("One more thing");
  asked([BEN], undefined, { closed: 1 });
  await news();
  await says("Asha has finished this review, so it takes no more answers.");
  expect(box()?.value).toBe("One more thing");
  expect(button("Tell Asha it needs changes")?.disabled).toBe(true);
});

it("what cannot be read again changes nothing on the page", async () => {
  asked(); portal.notes = [note()];
  await open(ASHA);
  const before = text(), all = portal.entries;
  portal.entries = null as unknown as typeof all;
  await news();
  await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  portal.entries = all;
  expect(text()).toBe(before);
});

// ---------------------------------------------------------------- a note becomes a task

it("a note becomes one task, with its words, the quote, the page and the way back, given to somebody of the project", async () => {
  asked(); portal.notes = [note()];
  await open(ASHA);
  await press("Make a task…");
  await vi.waitFor(() => expect(root.querySelectorAll("select option")).toHaveLength(4));
  expect(box()?.value).toBe("Monday is a holiday (n1).");
  await type("Move the launch");
  await act(async () => { const s = root.querySelector("select") as HTMLSelectElement; s.value = "chen"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  portal.fault = "lost after";
  await press("Give Chen the task", 2);
  await says("To do, Chen");
  expect(portal.tasks).toHaveLength(1);
  expect(portal.tasks[0]).toMatchObject({ title: "Move the launch", assignee: "user:chen" });
  expect(portal.tasks[0]?.notes).toMatch(/^Ben wrote on page 1 of “Plan”, revision 1:\nMonday is a holiday \(n1\)\.\n\nAbout: “Monday”\n\nFrom a document review: mini:\/\/open\?app=dev\.mini\.portal&view=main&item=review/);
  expect(button("Make a task…")).toBeUndefined();
  await press("Move the launch");
  expect(portal.opened).toEqual([expect.objectContaining({ app: "dev.mini.teamboard", params: expect.objectContaining({ project: "p1", task: "t1" }) })]);
  // Moved on the board: the note says so.
  Object.assign(portal.tasks[0] ?? {}, { column: "done" });
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
  await says("Done, Chen");
});

it("a task that was refused says why and keeps the words; one a teammate has just made is told of before a second", async () => {
  asked(); portal.notes = [note()];
  await open(ASHA);
  await press("Make a task…");
  await vi.waitFor(() => expect(root.querySelectorAll("select option")).toHaveLength(4));
  await type("Move the launch");
  portal.fault = "refused";
  await press("Add task");
  await says("The task was not made. This person cannot be given work here.");
  expect(box()?.value).toBe("Move the launch");
  portal.fault = "lost before";
  await press("Add task");
  await says("The task was not made. Mini could not reach the Portal. What you wrote is still here.");
  const { noteLink } = await import("./docTasks");
  portal.tasks.push({ id: "tb", title: "Another day", notes: `From a document review: ${noteLink({ workspace: "w1", project: "p1" }, "drv", "n1")}`, column: "todo", assignee: null, assigneeLabel: null, createdBy: BEN });
  await press("Add task");
  await says("Not made. Ben has just made a task of this note.");
  expect(portal.tasks).toHaveLength(1);
  await press("Add task");
  await vi.waitFor(() => expect(portal.tasks).toHaveLength(2));
});

it("a viewer sees the task and the outcome, and no way to make, finish or remind", async () => {
  const { noteLink } = await import("./docTasks");
  asked([BEN], Date.now() - 9 * DAY); portal.notes = [note()]; portal.canWrite = false;
  portal.tasks = [{ id: "tb", title: "Another day", notes: `From a document review: ${noteLink({ workspace: "w1", project: "p1" }, "drv", "n1")}`, column: "todo", assignee: "user:ben", assigneeLabel: "Ben", createdBy: ASHA }];
  await open({ id: "vic", name: "Vic" });
  await says("To do, Ben");
  expect([...root.querySelectorAll("button")].map((b) => b.textContent?.trim()).filter((n) => /task|Finish|Remind|Reply|Ask/i.test(n ?? "") && n !== "Another day")).toEqual([]);
  asked([BEN], undefined, { closed: 1 });
  await news();
  await says("Not everyone said that it looks good.");
  expect(button("Copy as text")).toBeDefined();
  expect(button("Ask again…")).toBeUndefined();
});

// ---------------------------------------------------------------- finishing

it("when everybody agrees the author finishes in one step and everyone sees what came of it", async () => {
  asked([BEN, CHEN]); answers(BEN, "good");
  await open(ASHA);
  expect(button("Finish this review…")?.className).not.toContain("primary");
  answers(CHEN, "good");
  await news();
  await vi.waitFor(() => expect(root.querySelector<HTMLElement>(".pt-doc-row .btn")?.textContent).toBe("Finish this review…"));
  await press("Finish this review…");
  await says("Everyone who was asked says revision 1 looks good, and no note is open.");
  await press("Finish this review", 2);
  await says("Everyone who was asked agreed on revision 1.");
  await says("Finished at revision 1.");
  // The box is gone: the keyboard stays with the review.
  await vi.waitFor(() => expect(document.activeElement?.className).toBe("pt-doc-body"));
  expect(writes()).toHaveLength(1);
  expect(portal.entries.get(askId("asha", "drv"))?.value).toMatchObject({ closed: 1, people: [{ id: "ben" }, { id: "chen" }] });
  // A newer revision opens it again, and says that the old one was finished.
  portal.revisions = 2; portal.now += 1000;
  await revised();
  await says("Finished at revision 1. Revision 2 came after that, and nobody has been asked about it.");
  await says("Asha finished the review today, before revision 2 came.");
  await press("Tell Ben and Chen it is ready for another look");
  await type("Tuesday");
  await press("Tell Ben and Chen it is ready for another look");
  await says("You told Ben and Chen that revision 2 is ready");
  expect(portal.entries.get(askId("asha", "drv"))?.value).not.toHaveProperty("closed");
});

it("finishing says first what is not settled, and does not finish when something came in meanwhile", async () => {
  asked([BEN, CHEN]); answers(BEN, "good"); portal.notes = [note()];
  await open(ASHA);
  await press("Finish this review…");
  await says("Chen has not looked yet.");
  await says("1 note from Ben is still open.");
  await says("Chen will no longer be asked.");
  answers(CHEN, "changes", 1, "The budget");
  await press("Finish anyway");
  await says("Not finished yet. Something came in meanwhile.");
  await says("Chen wants changes.");
  expect(writes()).toEqual([]);
  portal.fault = "lost before";
  await press("Finish anyway");
  await says("Not sent. Mini could not reach the Portal.");
  await press("Finish anyway");
  await says("Not everyone said that it looks good.");
  await says("Chen wanted changes: “The budget”");
  await press("Ask again…");
  await says("Who should look at it?");
});

// ---------------------------------------------------------------- a reminder

it("somebody who has not looked for some working days is reminded once a day, and it says what that does", async () => {
  asked([BEN, CHEN], Date.now() - 9 * DAY); answers(CHEN, "good");
  await open(ASHA);
  await says("Ben has not looked yet. Asked on ");
  await says("Mini sends nothing else.");
  await press("Remind Ben", 2);
  await says("reminded today.");
  expect(button("Remind Ben")).toBeUndefined();
  expect(button("Remind Ben…")).toBeUndefined();
  expect(writes()).toHaveLength(1);
  const value = portal.entries.get(askId("asha", "drv"))?.value as { people: { id: string; since?: number; reminded?: number }[] };
  expect(value.people.map((p) => [p.id, !!p.since, !!p.reminded])).toEqual([["ben", true, true], ["chen", true, false]]);
});

it("does not remind somebody who answered while the button was there", async () => {
  asked([BEN], Date.now() - 9 * DAY);
  await open(ASHA);
  await says("Remind Ben");
  answers(BEN, "good");
  await press("Remind Ben");
  await says("Ben says it looks good.");
  expect(writes()).toEqual([]);
});
