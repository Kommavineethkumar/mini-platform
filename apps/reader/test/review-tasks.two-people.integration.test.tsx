// @vitest-environment happy-dom
// A comment of a review becomes a task, between people who each have their own Mini and one Portal between them:
// tools/e2e/two-people.ts. The review, the board, who may write and the shared room are the Portal's own.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { parseItemLink } from "@mini/types/itemLink";
import { team, until } from "../../../tools/e2e/two-people";
import type { ReviewView } from "../src/review";
import { openReader, type Page, PDF } from "./team-kit";

const APP = "dev.mini.reader";
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/pdf"); vi.doUnmock("../src/view/PageScroller"); });

it.skipIf(!process.env.MINI_E2E_BINARY)("two people press at once and one task is made for whom it was meant, everybody sees it, a forged one opens nothing, a viewer only looks, and its link leads back to the comment", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map((n) => t.of(n).mini(APP, { labsReviewMarks: true })));
    if (!a || !b || !v) throw new Error("nobody");
    const account = (n: string) => t.of(n).context.account;
    const { review } = await a.portal.request<ReviewView>(account("Asha"), "POST", `/projects/${t.project}/document-reviews`, {
      title: "Launch plan", fileName: "plan.pdf", pdf: Buffer.from(PDF).toString("base64"), pages: ["The launch is on Monday.", "The second page."].map((text) => ({ text })) });
    const at = { review: { reviewId: review.id, revision: 1, page: 1 } };
    const open = async (m: object, params: object = at, first?: string) => { const p = await openReader(m, "", PDF, params, first); pages.push(p); return p; };
    const board = () => a.portal.request<{ tasks: { id: string; title: string; notes: string; assignee?: { id?: string } | null }[] }>(account("Asha"), "GET", `/projects/${t.project}/board`).then((x) => x.tasks);

    // Ben comments in the app, and Mini hears of it for "What changed", from him alone.
    const did = [a, b].map((m) => vi.spyOn(m.shared, "did"));
    const ben = await open(b);
    await ben.says("Revision 1 of 1");
    await ben.type(ben.root.querySelector("#note-body"), "The date is wrong\nIt is Tuesday.");
    await ben.press("Add comment");
    await ben.says("It is Tuesday.");
    const asha = await open(a), vic = await open(v);
    const MAKE = "Make a task from Ben’s comment", OPEN = "Open the task made from Ben’s comment";

    for (const p of [asha, ben]) { await p.press(MAKE); await p.says("Asha"); await p.says("No one yet"); }
    expect(asha.root.querySelector(".note-task-form select")?.textContent).not.toContain("Vic"); // could not do it
    const box = asha.root.querySelector<HTMLSelectElement>(".note-task-form select"), to = [...(box?.options ?? [])].find((o) => o.text.startsWith("Ben"));
    await act(async () => { if (box && to) { box.value = to.value; box.dispatchEvent(new Event("change", { bubbles: true })); } });
    await act(async () => { asha.button("Make task")?.click(); ben.button("Make task")?.click(); });
    for (const p of [asha, ben, vic]) await p.says("Task made");
    expect(did[1]?.mock.calls[0]).toEqual(["commented on it"]);
    expect(did.flatMap((d) => d.mock.calls.flat()).sort()).toEqual(["commented on it", "made a task from a comment"]);
    const tasks = await board();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.title).toBe("The date is wrong");
    expect(tasks[0]?.notes).toContain("From a review of “Launch plan”, page 1.\n\nThe date is wrong\nIt is Tuesday.");
    expect(vic.button(OPEN)).toBeTruthy();
    expect(vic.button(MAKE)).toBeUndefined();

    // The entry is lost: the task is found, not made again.
    const room = await b.collab.room<unknown>("review-tasks", { presenceMs: 0, notifySetConfirmation: true });
    // This room is one of its own: it writes over what it has seen, so it waits for the finished entry.
    const finished = () => (room.entries()[0]?.value as { state?: string } | undefined)?.state === "made";
    await until("the entry", finished);
    const [entry] = room.entries();
    if (!entry) throw new Error("no entry");
    expect(JSON.stringify(room.entries())).not.toMatch(/Launch|Tuesday|date/);
    await room.remove(entry.id);
    await asha.press(MAKE);
    await asha.says("No one yet");
    await asha.press("Make task");
    await ben.says("Task made");
    expect(await board()).toHaveLength(1);

    // A task that is not there, written by hand.
    await until("the entry again", finished);
    await room.update(entry.id, { v: 1, state: "made", task: "tsk_nothing", name: "Asha" });
    await until("the forged entry", () => JSON.stringify(room.get(entry.id)?.value).includes("tsk_nothing"));
    await new Promise((r) => setTimeout(r, 800));
    await asha.press(OPEN);
    await asha.says("That task is not on the board any more.");
    room.close();

    // The link in the task, as Mini hands it to Reader.
    const key = parseItemLink(tasks[0]?.notes.split("\n").at(-1))?.key;
    expect(key).toContain(review.id);
    for (const p of pages.splice(0)) await p.leave();
    let opener: ((k: string) => unknown) | undefined;
    const shared = { ...a.shared, onOpen: (fn: (k: string) => unknown) => { opener = fn; return () => {}; } };
    const again = await open(new Proxy(a, { get: (m, k) => (k === "shared" ? shared : Reflect.get(m, k)) }), {}, ".empty-state");
    await act(async () => { await opener?.(key ?? ""); });
    await again.says("Linked review note");
    await until("the comment", () => document.activeElement?.closest("li")?.textContent?.includes("The date is wrong") === true);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);
