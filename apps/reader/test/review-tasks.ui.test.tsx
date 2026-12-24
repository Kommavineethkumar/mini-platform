// @vitest-environment happy-dom
// A comment of a review becomes a task (Labs): two people's Readers over one fake shared room and one fake board.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AT_REVIEW, makePortal, reviewMini } from "./looks-kit";
import type { FakeScope } from "./live-kit";
import { KEY, makeSpace, openReader, type Page, PDF, personScope, viewer } from "./team-kit";

vi.setConfig({ testTimeout: 20_000 });
let space: ReturnType<typeof makeSpace>, portal: ReturnType<typeof makePortal>;
const pages: Page[] = [];
beforeEach(() => { space = makeSpace(); portal = makePortal(); portal.comment("figures", "Ben", 2); });
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); document.body.innerHTML = ""; });

type Mini = ReturnType<typeof reviewMini>;
const open = async (mini: Mini, params: object = AT_REVIEW, first = ".pages") => { const p = await openReader(mini, "", PDF, params, first); pages.push(p); return p; };
const settle = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const MAKE = "Make a task from Ben’s comment", OPEN = "Open the task made from Ben’s comment";
const row = (p: Page, id = "figures") => p.root.querySelector(`li[data-note="${id}"]`);
const under = (p: Page, id = "figures") => row(p, id)?.querySelector(".note-task")?.textContent ?? "";
const kept = () => space.entries().filter((e) => e.id.startsWith("task:"));
const put = (value: unknown, by = "ben", id = "figures") => space.write(KEY, by, [{ op: "set", id: `task:review:${id}`, value }]);
const people = (p: Page) => p.root.querySelector<HTMLSelectElement>(".note-task-form select");
const pick = async (p: Page, name: string) => { const box = people(p), to = [...(box?.options ?? [])].find((o) => o.text.startsWith(name)); if (!box || !to) throw new Error(`no ${name}`); await act(async () => { box.value = to.value; box.dispatchEvent(new Event("change", { bubbles: true })); }); };

describe("a comment becomes a task", () => {
  it("asks for a title and a person, says what the board will see, and both people see it was made", async () => {
    const a = reviewMini(space, portal, "Asha"), b = reviewMini(space, portal, "Ben");
    const asha = await open(a), ben = await open(b);
    await asha.press(MAKE);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Task");
    expect((document.activeElement as HTMLInputElement).value).toBe("figures says");
    await asha.says("No one yet");
    expect(under(asha)).toContain("Everyone on the board of Studio can see the task: this title, the comment, the name of the review and page 2.");
    await asha.key(document.activeElement, "Escape"); // leaves the form, not the panel
    expect(asha.root.querySelector(".note-task-form")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(MAKE);
    await asha.press(MAKE);
    await asha.says("Asha (you)");
    await pick(asha, "Ben");
    await asha.type(asha.root.querySelector('input[aria-label="Task"]'), "Check the figures");
    await asha.press("Make task");
    await asha.says("Task made");
    await ben.says("Task made");
    expect(portal.tasks).toEqual([{ id: "t1", by: "asha", title: "Check the figures", assignee: "user:ben",
      notes: "From a review of “Plan”, page 2.\n\nfigures says\n\nmini://open?app=dev.mini.reader&item=review~figures&ws=ws_fixture&prj=prj_fixture" }]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(OPEN);
    await vi.waitFor(() => expect(asha.said()).toContain("Task made for Ben."));
    expect(a.did).toEqual(["made a task from a comment"]);
    expect(b.did).toEqual([]);
    expect(ben.button(MAKE)).toBeUndefined();
    expect(JSON.stringify(kept())).not.toMatch(/figures says|Check the|Plan/); // only which task it is
    expect(space.opened.filter((o) => o.name === "review-tasks").every((o) => JSON.stringify(o.opts) === JSON.stringify({ presenceMs: 0, notifySetConfirmation: true }))).toBe(true);
    await ben.press(OPEN);
    await vi.waitFor(() => expect(b.views).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } }]));
  });

  it("makes one task when both press, and one when the answer is lost", async () => {
    portal.comment("dates", "Ben");
    const asha = await open(reviewMini(space, portal, "Asha")), chen = await open(reviewMini(space, portal, "Chen"));
    for (const p of [asha, chen]) { await act(async () => { row(p)?.querySelector<HTMLElement>(".note-task button")?.click(); }); await p.says("No one yet"); }
    await act(async () => { asha.button("Make task")?.click(); chen.button("Make task")?.click(); });
    for (const p of [asha, chen]) await vi.waitFor(() => expect(under(p)).toBe("Task madeOpen"));
    expect(portal.tasks).toHaveLength(1);
    portal.state.loseTask = true;
    await act(async () => { row(asha, "dates")?.querySelector<HTMLElement>(".note-task button")?.click(); });
    await asha.press("Make task");
    await vi.waitFor(() => expect(under(chen, "dates")).toBe("Task madeOpen"));
    expect(portal.tasks).toHaveLength(2);
  });

  it("keeps what was typed when a teammate got there first, until there is a task", async () => {
    const asha = await open(reviewMini(space, portal, "Asha"));
    const field = () => asha.root.querySelector<HTMLInputElement>('input[aria-label="Task"]');
    await asha.press(MAKE);
    await asha.says("No one yet");
    await asha.type(field(), "Check the totals");
    await act(async () => { put({ v: 1, state: "making", name: "Ben" }); asha.button("Make task")?.click(); });
    await vi.waitFor(() => expect(asha.said()).toContain("A teammate got there first."));
    expect(under(asha)).toBe("Ben is making a task");
    await act(async () => { space.write(KEY, "ben", [{ op: "del", id: "task:review:figures" }]); }); // theirs came to nothing
    await vi.waitFor(() => expect(field()?.value).toBe("Check the totals"));
    await act(async () => { put({ v: 1, state: "made", task: "t1", name: "Ben" }); });
    await vi.waitFor(() => expect(under(asha)).toBe("Task madeOpen"));
    await act(async () => { space.write(KEY, "ben", [{ op: "del", id: "task:review:figures" }]); });
    expect(field()).toBeNull();
  });

  it("says so offline and keeps what was typed", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.press(MAKE);
    await asha.says("No one yet");
    await asha.type(asha.root.querySelector('input[aria-label="Task"]'), "Later");
    await act(async () => { a.collab.become("offline"); });
    await asha.press("Make task");
    await asha.says("You are offline, so no task was made.");
    expect((asha.root.querySelector('input[aria-label="Task"]') as HTMLInputElement).value).toBe("Later");
    await act(async () => { a.collab.become("live"); });
    await asha.press("Make task");
    await asha.says("Task made");
    expect(portal.tasks.map((t) => t.title)).toEqual(["Later"]);
  });

  it("keeps a half-written task while the panel is closed or another revision opens", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    const field = () => asha.root.querySelector<HTMLInputElement>('input[aria-label="Task"]');
    await asha.press(MAKE);
    await asha.says("No one yet");
    await asha.type(field(), "Ask for this year's totals");
    portal.revise();
    await asha.press("Refresh comments");
    await asha.press("Open revision 2");
    await asha.says("Revision 2 of 2");
    await settle();
    expect(field()?.value).toBe("Ask for this year's totals");
    // It was not asked for just now: the keyboard stays where it is.
    expect(document.activeElement).not.toBe(field());
    await asha.press("Cancel");
    expect(field()).toBeNull();
    expect(asha.root.textContent).toContain("Make a task…");
  });

  it("still says that no task was made when the panel was closed on the way", async () => {
    const a = reviewMini(space, portal, "Asha"), toastError = vi.fn(), ask = a.request;
    Object.assign(a.ui, { toastError });
    const asha = await open(a);
    await asha.press(MAKE);
    await asha.says("No one yet");
    let fail = () => {};
    a.request = (method, path, body) => (path.includes("/board?q=") ? new Promise((_, no) => { fail = () => no(new Error("away")); }) : ask(method, path, body));
    await asha.press("Make task");
    await settle();
    await asha.press("Close review");
    expect(asha.root.querySelector(".note-task")).toBeNull();
    await act(async () => { fail(); }); await settle();
    expect(toastError.mock.calls).toEqual([["Reader could not look at the board, so no task was made. Try again."]]);
    expect(portal.tasks).toEqual([]);
  });

  it("can be made without a person when the board does not say who there is, but not when the board cannot be asked", async () => {
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("figures says");
    portal.state.failing = true;
    await asha.press(MAKE);
    await asha.says("Reader cannot say who could do it right now.");
    await asha.press("Make task");
    await asha.says("Reader could not look at the board, so no task was made.");
    expect(kept()).toEqual([]);
    portal.state.failing = false;
    await asha.press("Make task");
    await asha.says("Task made");
  });
});

describe("what a teammate wrote", () => {
  it("shows whose task is being made, and gives way to it", async () => {
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.press(MAKE);
    put({ v: 1, state: "making", name: "Somebody else" });
    await vi.waitFor(() => expect(under(asha)).toBe("Ben is making a task")); // the name the Portal has
    expect(asha.root.contains(document.activeElement)).toBe(true);
  });
  it("passes over what is no task, and never opens one that is not there", async () => {
    portal.comment("dates", "Ben");
    put({ v: 1, state: "made", task: "../me", name: "<b>x</b>" });
    put({ v: 1, state: "made", task: "t99", name: "Ben" }, "ben", "dates");
    put({ v: 1, state: "made", task: "t1", name: "Ben" }, "ben", "nothing-like-it");
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await vi.waitFor(() => expect(under(asha)).toBe("Make a task…"));
    expect(under(asha, "dates")).toBe("Task madeOpen");
    await asha.press(OPEN);
    await asha.says("That task is not on the board any more.");
    expect(a.views).toEqual([]);
    await act(async () => { row(asha, "dates")?.querySelector<HTMLElement>(".note-task button")?.click(); });
    await asha.press("Make task");
    await vi.waitFor(() => expect(under(asha, "dates")).toBe("Task madeOpen"));
    expect(portal.tasks).toHaveLength(1);
  });
});

describe("where it is not", () => {
  it("lets a viewer see and open, and gives them nothing to make", async () => {
    portal.comment("dates", "Ben");
    put({ v: 1, state: "made", task: "t1", name: "Ben" });
    const vera = await open(reviewMini(space, portal, "Vera", viewer));
    await vera.says("Task made");
    expect(vera.button(OPEN)).toBeTruthy();
    expect(under(vera, "dates")).toBe("");
  });
  it.each<[string, Partial<FakeScope>, Record<string, unknown>]>([
    ["with the switch off", {}, {}],
    ["in a personal copy", { kind: "personal" as const, key: "me", projectId: undefined }, { labsReviewMarks: true }],
    ["for a review of another project", { key: "p2", projectId: "prj_other" }, { labsReviewMarks: true }],
  ])("opens nothing %s, and tells an agent nothing", async (_name, over, settings) => {
    put({ v: 1, state: "made", task: "t1", name: "Ben" });
    const a = reviewMini(space, portal, "Asha", over, settings);
    if (over.kind) a.context.project = undefined;
    if (over.projectId) a.context.project = over.projectId;
    const asha = await open(a);
    await asha.says("figures says");
    await settle(300);
    expect(space.opened.filter((o) => o.name === "review-tasks")).toEqual([]);
    expect(asha.root.querySelector(".note-task")).toBeNull();
    expect(await a.ask("reader.review.comments.v1")).toMatchObject({ review: null, comments: [], total: 0 });
  });
  it("is gone with the workspace", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.press(MAKE);
    a.context.project = "prj_other";
    await act(async () => { a.emit("context", a.context); a.collab.moveTo(personScope("Asha", { key: "p2", projectId: "prj_other" })); });
    expect(asha.root.querySelector(".note-task")).toBeNull();
    expect(await a.ask("reader.review.comments.v1")).toMatchObject({ comments: [] });
  });
});

describe("a link to a comment", () => {
  const atRow = (id: string) => vi.waitFor(() => { expect(document.activeElement?.closest("li")?.getAttribute("data-note") ?? document.activeElement?.outerHTML.slice(0, 200)).toBe(id); }, { timeout: 3000 });
  it("opens the review with that comment in view and the keyboard on it", async () => {
    portal.comment("dates", "Ben");
    const a = reviewMini(space, portal, "Asha"), asha = await open(a, {}, ".empty-state");
    await act(async () => { await a.link("review~figures"); });
    await atRow("figures");
    expect(asha.jumps.at(-1)?.[0 as never]).toBe(2);
    // Open already: the panel goes there, and what is being written stays.
    await asha.type(asha.root.querySelector("#note-body"), "Half a comment");
    await act(async () => { await a.link("review~dates"); });
    await atRow("dates");
    expect((asha.root.querySelector("#note-body") as HTMLTextAreaElement).value).toBe("Half a comment");
    // One that came since the review was opened here.
    portal.comment("later", "Ben");
    await act(async () => { await a.link("review~later"); });
    await atRow("later");
  });
  it("opens the review and says so when it has no such comment, and nothing for what is no key", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a, {}, ".empty-state");
    await act(async () => { await a.link("review~../me"); });
    await asha.says("This review does not exist, or you do not have access to its project.");
    expect(asha.root.querySelector(".rev-line")).toBeNull();
    await act(async () => { await a.link("review~nothing"); });
    await asha.says("figures says");
    expect(a.toasts).toContain("Reader could not find that comment in this review.");
    await act(async () => { await a.link("review"); }); // an older link
    expect(a.toasts).toHaveLength(1);
  });
});

describe("what changed, and what an agent may read", () => {
  it("tells Mini what the person did to the review, once it is saved, and never the words", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.press("Ask teammates to look…");
    await asha.says("Chen");
    const box = asha.all(".look-who label").find((l) => l.textContent?.startsWith("Ben"))?.querySelector("input");
    await act(async () => { box?.click(); });
    await asha.press("Ask teammate");
    await vi.waitFor(() => expect(a.did).toEqual(["asked teammates to look"]));
    const b = reviewMini(space, portal, "Ben"), ben = await open(b);
    await ben.press("Looks good");
    await vi.waitFor(() => expect(b.did).toEqual(["said it looks good"]));
    await ben.press("Needs changes…");
    await ben.press("Say it needs changes");
    await ben.press("Take back");
    await vi.waitFor(() => expect(b.did).toEqual(["said it looks good", "said it needs changes", "took back an answer"]));
    expect(a.did).toHaveLength(1); // a teammate's answer is not hers
  });
  it("lists the comments of the review on screen, with whose words they are", async () => {
    put({ v: 1, state: "made", task: "t1", name: "Ben" });
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.says("Task made");
    expect(await a.ask("reader.review.comments.v1", { limit: 5 })).toMatchObject({
      review: { title: "Plan", revision: 1, latestRevision: 1 }, total: 1, untrusted: { source: "teammates in this review" },
      comments: [{ id: "figures", page: 2, text: "figures says", by: "Ben", open: true, hasTask: true, link: expect.stringContaining("item=review~figures") }],
    });
  });
});
