// @vitest-environment happy-dom
// Comments of a review are resolved and opened again, between people who each have their own Mini and one Portal between them:
// tools/e2e/two-people.ts. The review, the replies, the board, who may write and the shared room are the Portal's own.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { ReviewView } from "../src/review";
import { openReader, type Page, PDF } from "./team-kit";

const APP = "dev.mini.reader";
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/pdf"); vi.doUnmock("../src/view/PageScroller"); });

it.skipIf(!process.env.MINI_E2E_BINARY)("two people press at once and one entry says who, everybody sees it, an answer opens it again without a write, a viewer only looks, and a done task shows", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map((n) => t.of(n).mini(APP, { labsReviewMarks: true })));
    if (!a || !b || !v) throw new Error("nobody");
    const account = (n: string) => t.of(n).context.account;
    const { review } = await a.portal.request<ReviewView>(account("Asha"), "POST", `/projects/${t.project}/document-reviews`, {
      title: "Launch plan", fileName: "plan.pdf", pdf: Buffer.from(PDF).toString("base64"), pages: ["The launch is on Monday.", "The second page."].map((text) => ({ text })) });
    const open = async (m: object) => { const p = await openReader(m, "", PDF, { review: { reviewId: review.id, revision: 1, page: 1 } }); pages.push(p); return p; };
    const did = [a, b].map((m) => vi.spyOn(m.shared, "did"));
    const ben = await open(b);
    await ben.says("Revision 1 of 1");
    for (const words of ["The date is wrong", "Name the venue"]) {
      await ben.type(ben.root.querySelector("#note-body"), words);
      await ben.press("Add comment");
      await ben.says(`Ben: ${words}`);
    }
    const asha = await open(a), vic = await open(v);
    const row = (p: Page, words: string) => p.all("li[data-note]").find((r) => r.textContent?.includes(words));
    const press = (p: Page, words: string) => row(p, words)?.querySelector<HTMLElement>(".note-settle button")?.click();
    const folded = (p: Page) => p.root.querySelector(".notes-done > summary")?.textContent ?? "";
    for (const p of [asha, ben, vic]) await p.says("2 open");

    await act(async () => { press(asha, "date"); press(ben, "date"); });
    for (const p of [asha, ben, vic]) { await p.says("1 open"); expect(folded(p)).toBe("1 resolved"); }
    const room = await b.collab.room<{ state?: string; replies?: number }>("review-tasks", { presenceMs: 0, notifySetConfirmation: true });
    await until("the entry", () => room.entries().length === 1 && !room.entries()[0]?.pending);
    const [entry] = room.entries();
    expect(entry?.id.startsWith(`done:${review.id}:`)).toBe(true);
    expect(JSON.stringify(entry)).not.toMatch(/Launch|date/);
    const who = (entry?.value as { name?: string } | undefined)?.name;
    await until("one word for all", () => [asha, ben].filter((p) => row(p, "date")?.textContent?.includes("Resolved by you")).length === 1 && !!row(vic, "date")?.textContent?.includes(`Resolved by ${who}`));
    expect(vic.root.querySelector(".note-settle")).toBeNull();
    await until("what changed", () => did.flatMap((d) => d.mock.calls.flat()).filter((x) => x === "resolved a comment").length === 1);

    // An answer from the panel of the person who did not resolve it, as one from an older Mini would come: only the reply is written.
    const field = row(asha, "date")?.querySelector("input");
    expect(field?.placeholder).toBe("Reply and open it again");
    await asha.type(field, "It is still wrong");
    await act(async () => { field?.form?.requestSubmit(); });
    for (const p of [asha, ben, vic]) { await p.says("2 open"); await p.says("Open again: Asha replied after it was resolved."); expect(folded(p)).toBe(""); }
    expect(room.entries()[0]?.value).toMatchObject({ state: "resolved", replies: 0 });

    // Resolved with the answer read, and taken back by the other person.
    await act(async () => { press(ben, "date"); });
    for (const p of [asha, ben]) await p.says("1 open");
    await until("the answer counted", () => room.entries()[0]?.value.replies === 1);
    await act(async () => { press(asha, "date"); });
    for (const p of [asha, ben]) await p.says("2 open");
    await until("the entry to go", () => room.entries().length === 0);
    room.close();

    // Its task is moved to Done on the board.
    await act(async () => { row(asha, "venue")?.querySelector<HTMLElement>(".note-task button")?.click(); });
    await asha.press("Make task");
    await asha.says("Task made");
    const board = await a.portal.request<{ board: { columns: { id: string }[] }; tasks: { id: string }[] }>(account("Asha"), "GET", `/projects/${t.project}/board`);
    await a.portal.request(account("Asha"), "POST", `/tasks/${board.tasks[0]?.id}/move`, { column: board.board.columns.at(-1)?.id });
    for (const p of pages.splice(0)) await p.leave();
    const again = await open(b);
    await again.says("Task done");
    expect(row(again, "venue")?.textContent).toContain("Resolve");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);
