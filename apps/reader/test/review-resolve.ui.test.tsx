// @vitest-environment happy-dom
// Comments of a review are resolved and opened again (Labs): two people's Readers over one fake shared room and one fake board.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AT_REVIEW, makePortal, reviewMini } from "./looks-kit";
import type { FakeScope } from "./live-kit";
import { KEY, makeSpace, openReader, type Page, PDF, personScope, viewer } from "./team-kit";

vi.setConfig({ testTimeout: 60_000 });
// Two whole Readers share one page here, so a busy machine gets longer than the usual second.
const until = <T,>(check: () => T) => vi.waitFor(check, { timeout: 10_000 });
let space: ReturnType<typeof makeSpace>, portal: ReturnType<typeof makePortal>;
const pages: Page[] = [];
beforeEach(() => { space = makeSpace(); portal = makePortal(); portal.comment("figures", "Ben", 1); portal.comment("dates", "Chen", 1); portal.comment("title", "Ben", 2); });
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); document.body.innerHTML = ""; });

type Mini = ReturnType<typeof reviewMini>;
const open = async (mini: Mini, params: object = AT_REVIEW) => { const p = await openReader(mini, "", PDF, params); pages.push(p); return p; };
const rows = (p: Page, where = ".notes") => [...p.root.querySelectorAll(`${where} > li[data-note]`)].filter((r) => where !== ".notes" || !r.closest("details")).map((r) => r.getAttribute("data-note")).join(" ");
const row = (p: Page, id: string) => p.root.querySelector<HTMLElement>(`li[data-note="${id}"]`);
const folded = (p: Page) => p.root.querySelector<HTMLDetailsElement>(".notes-done");
const state = (p: Page, id: string) => row(p, id)?.querySelector(".note-state")?.textContent ?? "";
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); });
const settled = (p: Page, id: string) => row(p, id)?.querySelector<HTMLElement>(".note-settle button");
const focusIn = () => document.activeElement?.closest("li")?.getAttribute("data-note") ?? document.activeElement?.tagName;
const put = (id: string, by = "ben", value: unknown = { v: 1, state: "resolved", name: "Somebody else", replies: 0 }) => act(async () => { space.write(KEY, by, [{ op: "set", id: `done:review:${id}`, value }]); });
const kept = () => space.entries().filter((e) => e.id.startsWith("done:"));
const choose = (p: Page, value: string) => act(async () => { const box = p.root.querySelector<HTMLSelectElement>(".open-show select"); if (!box) throw new Error("no choice"); box.value = value; box.dispatchEvent(new Event("change", { bubbles: true })); });

describe("resolving a comment", () => {
  it("folds it for everyone, says who and when, and brings it back", async () => {
    const a = reviewMini(space, portal, "Asha"), b = reviewMini(space, portal, "Ben"), asha = await open(a), ben = await open(b);
    await asha.says("3 open");
    expect(asha.root.querySelector(".open-show")).toBeNull(); // nothing to choose between yet
    await click(settled(asha, "figures"));
    await until(() => { expect(rows(asha)).toBe("dates title"); expect(rows(ben)).toBe("dates title"); });
    expect(focusIn()).toBe("dates"); // on to the next one
    await until(() => expect(asha.said()).toContain("Resolved. 2 open."));
    expect(folded(asha)?.querySelector("summary")?.textContent).toBe("1 resolved");
    expect(folded(asha)?.open).toBe(false);
    expect(state(asha, "figures")).toMatch(/^Resolved by you, \d/);
    expect(state(ben, "figures")).toMatch(/^Resolved by Asha, \d/);
    expect(a.did).toEqual(["resolved a comment"]);
    expect(b.did).toEqual([]);
    expect(JSON.stringify(kept())).not.toMatch(/figures says|Plan/);
    await act(async () => { const d = folded(ben); if (d) { d.open = true; d.dispatchEvent(new Event("toggle")); } });
    await click(settled(ben, "figures"));
    await until(() => { expect(rows(asha)).toBe("figures dates title"); expect(rows(ben)).toBe("figures dates title"); });
    expect(focusIn()).toBe("figures");
    expect(kept()).toEqual([]);
    await until(() => expect(b.did).toEqual(["reopened a comment"]));
    expect(asha.root.querySelector(".notes-done")).toBeNull();
  });

  it("is open again with an answer, and says so", async () => {
    await put("figures");
    const asha = await open(reviewMini(space, portal, "Asha")), ben = await open(reviewMini(space, portal, "Ben"));
    await asha.says("2 open");
    expect(row(asha, "figures")?.querySelector("input")?.placeholder).toBe("Reply and open it again");
    portal.comments[0]?.replies.push({ id: "r1", body: "Not yet", author: { id: "chen", name: "Chen" }, createdAt: Date.now() + 5000, cites: { text: "" } });
    for (const p of [asha, ben]) await p.press("Refresh comments");
    await asha.says("3 open");
    expect(state(asha, "figures")).toBe("Open again: Chen replied after it was resolved.");
    await click(settled(asha, "figures"));
    await until(() => expect(kept()[0]).toMatchObject({ by: "asha", value: { replies: 1 } }));
  });

  it("stays where it is while an answer to it is being written here", async () => {
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("3 open");
    const field = row(asha, "figures")?.querySelector("input");
    await act(async () => { field?.focus(); });
    await asha.type(field, "But the");
    await put("figures");
    await asha.says("2 open");
    expect(rows(asha)).toBe("figures dates title");
    expect(state(asha, "figures")).toContain("Resolved by Ben");
    expect(document.activeElement).toBe(field);
    await act(async () => { field?.blur(); });
    await asha.type(field, "");
    await until(() => expect(rows(asha)).toBe("dates title"));
  });

  it("gives one entry when both press, and tells an offline person", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a), ben = await open(reviewMini(space, portal, "Ben"));
    await asha.says("3 open"); await ben.says("3 open");
    await act(async () => { settled(asha, "figures")?.click(); settled(ben, "figures")?.click(); });
    await until(() => expect(`${asha.said()} ${ben.said()}`).toMatch(/resolved it a moment before\. 2 open\./));
    expect(kept()).toHaveLength(1);
    await act(async () => { a.collab.become("offline"); });
    await click(settled(asha, "dates"));
    await asha.says("You are offline. You can resolve this comment when you are back online.");
    expect(rows(asha)).toBe("dates title");
    expect(kept()).toHaveLength(1);
  });

  it("takes the offline line away once a teammate dealt with that comment, or the connection is back", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a), told = (id: string) => row(asha, id)?.querySelector(".note-settle [role=alert]")?.textContent ?? "";
    await asha.says("3 open");
    await act(async () => { a.collab.become("offline"); });
    await click(settled(asha, "dates"));
    await until(() => expect(told("dates")).toContain("You are offline."));
    await put("figures"); // another comment changes nothing here
    expect(told("dates")).toContain("You are offline.");
    await act(async () => { a.collab.become("live"); });
    await until(() => expect(told("dates")).toBe(""));
    // Refused for another reason, and then resolved by somebody else.
    space.refuse("network_error");
    await click(settled(asha, "title"));
    await until(() => expect(told("title")).toBe("That did not go through. Try again."));
    space.refuse(null);
    await put("title");
    await until(() => expect(row(asha, "title")?.querySelector(".note-state")?.textContent).toContain("Resolved by Ben"));
    await until(() => expect(told("title")).toBe(""));
  });
});

describe("what is still open", () => {
  it("steps through with the keys, opens the panel for it, and leaves typing alone", async () => {
    await put("dates");
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("2 open");
    await asha.press("Close review");
    await asha.key(document.body, ".");
    await asha.says("1 of 2: Ben, page 1");
    expect(document.querySelectorAll(".note[data-at]")).toHaveLength(1);
    await until(() => expect(focusIn()).toBe("figures"));
    await asha.key(document.activeElement, ".");
    await until(() => expect(focusIn()).toBe("title"));
    expect(asha.jumps.at(-1)?.[0 as never]).toBe(2);
    await asha.key(document.activeElement, ",");
    await until(() => expect(focusIn()).toBe("figures"));
    const field = row(asha, "figures")?.querySelector("input");
    await act(async () => { field?.focus(); });
    await asha.key(field, ".");
    expect(document.activeElement).toBe(field);
  });

  it("lists all, or those without a task, and keeps the choice while the review is open", async () => {
    await put("dates");
    await act(async () => { space.write(KEY, "ben", [{ op: "set", id: "task:review:figures", value: { v: 1, state: "made", task: "t1", name: "Ben" } }]); });
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("2 open");
    await choose(asha, "all");
    expect(rows(asha)).toBe("figures dates title");
    expect(folded(asha)).toBeNull();
    await choose(asha, "untasked");
    expect(rows(asha)).toBe("title");
    await asha.press("Close review");
    await asha.key(document.body, ".");
    await asha.says("1 of 1: Ben, page 2");
    expect(rows(asha)).toBe("title");
    await act(async () => { (document.activeElement as HTMLElement).blur(); }); // a row with the keyboard in it would stay
    await put("title");
    await asha.says("Every open comment here has a task.");
  });

  it("counts them beside the answer, which goes through all the same", async () => {
    space.write(KEY, "asha", [{ op: "set", id: "ask:asha:review", value: { v: 1, name: "Asha", people: [{ id: "ben", name: "Ben" }] } }]);
    await put("dates");
    const b = reviewMini(space, portal, "Ben"), ben = await open(b);
    await ben.says("2 comments are still open.");
    await ben.press("Looks good");
    await ben.says("Your answer for revision 1: looks good.");
    expect(ben.root.querySelector(".look-mine")?.textContent).toContain("2 comments are still open.");
    await put("figures"); await put("title");
    await until(() => expect(ben.root.querySelector(".look-mine")?.textContent).not.toContain("still open"));
    await ben.says("No open comments.");
  });

  it("says when a comment's task is done on the board", async () => {
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.press("Make a task from Chen’s comment");
    await asha.press("Make task");
    await until(() => expect(row(asha, "dates")?.textContent).toContain("Task made"));
    portal.finished.add("t1");
    await act(async () => { a.emit("visibility", true); });
    await until(() => expect(row(asha, "dates")?.querySelector(".note-foot")?.textContent).toBe("Task doneOpenResolve"));
    expect(await a.ask("reader.review.comments.v1", {})).toMatchObject({ comments: [{ id: "figures", hasTask: false }, { id: "dates", hasTask: true, taskDone: true, open: true }, { id: "title" }] });
    portal.state.failing = true; // what cannot be read changes nothing
    await act(async () => { a.emit("visibility", true); });
    expect(row(asha, "dates")?.textContent).toContain("Task done");
  });
});

describe("a link or a mark to a resolved comment", () => {
  it("opens the line it is folded in", async () => {
    await put("title");
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.says("2 open");
    await act(async () => { await a.link("review~title"); });
    await until(() => expect(focusIn()).toBe("title"));
    expect(folded(asha)?.open).toBe(true);
  });
  it("puts the choice back when it left the comment out", async () => {
    await put("title");
    await act(async () => { space.write(KEY, "ben", [{ op: "set", id: "task:review:figures", value: { v: 1, state: "made", task: "t1", name: "Ben" } }]); });
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.says("2 open");
    await choose(asha, "untasked");
    await act(async () => { await a.link("review~figures"); });
    await until(() => expect(focusIn()).toBe("figures"));
    expect(rows(asha)).toBe("figures dates");
  });
});

describe("who and what does not count", () => {
  it("lets a viewer see and step, and gives them nothing to press", async () => {
    await put("dates");
    const vera = await open(reviewMini(space, portal, "Vera", viewer));
    await vera.says("2 open");
    expect(state(vera, "dates")).toContain("Resolved by Ben");
    expect(vera.root.querySelector(".note-settle")).toBeNull();
    expect(vera.button("Next open comment")).toBeTruthy();
  });
  it("passes over what is no such entry", async () => {
    await put("figures", "ben", { v: 1, state: "resolved", replies: "all" });
    await put("dates", "ben", ["resolved"]);
    await put("nothing-like-it");
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("3 open");
    expect(rows(asha)).toBe("figures dates title");
  });
  it.each<[string, Partial<FakeScope>, Record<string, unknown>]>([
    ["with the switch off", {}, {}],
    ["in a personal copy", { kind: "personal" as const, key: "me", projectId: undefined }, { labsReviewMarks: true }],
  ])("shows every comment as before %s", async (_name, over, settings) => {
    await put("figures");
    const a = reviewMini(space, portal, "Asha", over, settings);
    if (over.kind) a.context.project = undefined;
    const asha = await open(a);
    await asha.says("figures says");
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(rows(asha)).toBe("figures dates title");
    expect(asha.root.querySelector(".open-bar, .note-settle, .notes-done, .note-state")).toBeNull();
    await asha.key(document.body, ".");
    expect(asha.root.querySelector("[data-shown]")).toBeNull();
  });
  it("is gone with the workspace", async () => {
    await put("figures");
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.says("2 open");
    a.context.project = "prj_other";
    await act(async () => { a.emit("context", a.context); a.collab.moveTo(personScope("Asha", { key: "p2", projectId: "prj_other" })); });
    expect(asha.root.querySelector(".open-bar, .note-settle, .notes-done")).toBeNull();
  });
  it("tells an agent which are resolved, and lists the open ones alone when asked", async () => {
    await put("figures");
    const a = reviewMini(space, portal, "Asha"), asha = await open(a);
    await asha.says("2 open");
    expect(await a.ask("reader.review.comments.v1")).toMatchObject({ total: 3, comments: [{ id: "figures", open: false, resolved: { by: "Ben", at: expect.any(Number) } }, { id: "dates", open: true }, { id: "title", open: true }] });
    const got = await a.ask("reader.review.comments.v1", { open: true }) as { total: number; comments: { id: string }[] };
    expect([got.total, got.comments.map((c) => c.id)]).toEqual([2, ["dates", "title"]]);
  });
});
