// @vitest-environment happy-dom
// Who has looked at a review, between people who each have their own Mini and one Portal between them: tools/e2e/two-people.ts.
// The review, its members and who may revise it are the Portal's; only the drawing of the pages is a stand-in (team-kit.tsx).
import { createHash } from "node:crypto";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { ReviewView } from "../src/review";
import { openReader, type Page, PDF } from "./team-kit";
import { synthPdf } from "./synth-pdf";

const APP = "dev.mini.reader", ROOM = "review-looks";
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/pdf"); vi.doUnmock("../src/view/PageScroller"); });

it.skipIf(!process.env.MINI_E2E_BINARY)("teammates are asked, answer for the revision they read, are asked again on a new one, forged answers do not count, a viewer only looks, and the round closes by a press", async () => {
  const t = await team({ people: ["Asha", "Ben", "Chen", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, c, v] = await Promise.all(["Asha", "Ben", "Chen", "Vic"].map((n) => t.of(n).mini(APP, { labsReviewMarks: true })));
    if (!a || !b || !c || !v) throw new Error("nobody");
    const upload = (pdf: Uint8Array, texts: string[]) => ({ fileName: "plan.pdf", pdf: Buffer.from(pdf).toString("base64"), pages: texts.map((text) => ({ text })) });
    const account = t.of("Asha").context.account;
    const { review } = await a.portal.request<ReviewView>(account, "POST", `/projects/${t.project}/document-reviews`, { title: "Launch plan", ...upload(PDF, ["The launch is on Monday.", "The second page."]) });
    const open = async (m: object, params: object, first?: string) => { const p = await openReader(m, "", PDF, params, first); pages.push(p); return p; };
    const at = (revision: number) => ({ review: { reviewId: review.id, revision, page: 1 } });
    const look = await b.collab.room<unknown>(ROOM, { presenceMs: 0, notifySetConfirmation: true });

    const asha = await open(a, at(1));
    await asha.says("Nobody has been asked to look yet.");
    expect(look.entries()).toEqual([]);
    await asha.press("Ask teammates to look…");
    await asha.says("Everyone in Launch can see who is asked");
    await until("the members", () => asha.all(".look-who label").length > 0);
    // Operator set the project up. Not Vic, who could not answer.
    expect(asha.all(".look-who label").map((l) => l.textContent)).toEqual(["Ben", "Chen", "Operator"]);
    for (const l of asha.all(".look-who label").slice(0, 2)) await act(async () => { l.querySelector("input")?.click(); });
    await asha.press("Ask 2 teammates");
    await asha.says("0 of 2 looked");
    await until("the round on the Portal", () => look.entries().length === 1);
    expect(JSON.stringify(look.entries())).not.toMatch(/Launch plan|plan\.pdf/);

    // Ben finds it on the start screen, and answers in the review.
    let ben = await open(b, {}, ".empty-state");
    await ben.says("Reviews in this project (1 waits for you)");
    await act(async () => { ben.all(".ropen")[0]?.click(); });
    await ben.press("Needs changes…");
    await ben.type(ben.root.querySelector("#look-line"), "The date on page 1");
    await ben.press("Say it needs changes");
    const vic = await open(v, at(1));
    for (const p of [asha, vic]) { await p.says("1 of 2 looked, 1 needs changes"); await p.says("The date on page 1"); }
    await vic.says("You can see the answers here, but not give one.");
    expect(vic.all(".looks button")).toEqual([]);

    // Ben writes an answer in Chen's name, straight to the Portal: nobody counts it.
    const sha = (x: Uint8Array) => createHash("sha256").update(x).digest("hex");
    await look.update(`answer:${t.of("Chen").id}:${review.id}`, { v: 1, name: "Chen", answers: [{ rev: 1, hash: sha(PDF), says: "good" }] });
    await new Promise((r) => setTimeout(r, 1200));
    for (const p of [asha, vic]) expect(p.root.querySelector(".look-sum")?.textContent).toContain("1 of 2 looked");
    await look.remove(`answer:${t.of("Chen").id}:${review.id}`);

    // A new revision asks again; what was said about the first one is still there.
    await a.portal.request(account, "POST", `/document-reviews/${review.id}/revisions`, { baseRevision: 1, ...upload(synthPdf([{ lines: ["The launch is on Tuesday."] }]), ["The launch is on Tuesday."]) });
    for (const p of pages.splice(0)) await p.leave();
    ben = await open(b, at(2));
    await ben.says("0 of 2 looked");
    expect(ben.root.querySelector(".looks details")?.textContent).toContain("Ben, for revision 1Needs changes");
    await ben.press("Looks good");
    const chen = await open(c, at(2)), again = await open(a, at(2));
    await chen.press("Looks good");
    await again.says("Both looked, looks good to all");
    await again.says("Asked by you"); // all good, and still open
    await again.press("Close this round");
    for (const p of [ben, chen]) { await p.says("Closed by Asha, for revision 2."); expect(p.button("Take back")).toBeUndefined(); }
    look.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);
