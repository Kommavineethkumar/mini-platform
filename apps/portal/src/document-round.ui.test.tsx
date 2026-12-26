// @vitest-environment happy-dom
// A document's review as its author and its reviewer meet it in a project, over a small Portal that keeps what it is sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { ReviewNote } from "./docReview";
import { answerId, answerValue, askId, askValue, type Entry } from "./docRound";

const ASHA = { id: "asha", name: "Asha" }, BEN = { id: "ben", name: "Ben" };
const hash = (n: number) => String(n).repeat(64);
type Call = { method: string; path: string; body?: { ops?: { id: string; value: unknown; ifSeq: number }[]; body?: string; requestId?: string } };
const portal = vi.hoisted(() => ({
  revisions: 1, entries: new Map<string, Entry>(), notes: [] as ReviewNote[], receipts: new Set<string>(), calls: [] as Call[], canWrite: true, me: "ben",
  /** What the next write meets: refused before it is kept, or kept and its answer lost. */ fault: undefined as undefined | "lost before" | "lost after" | "refused", roomDown: false, seq: 1,
}));
const texts = ["The launch is on Monday.", "The launch is on Tuesday."];
const fail = (status: number, message = "away") => Object.assign(new Error(message), { status, code: status === 404 ? "not_found" : "internal" });

vi.mock("@mini/sdk", async (orig) => {
  const answer = async (method: string, path: string, body?: Call["body"]) => {
    portal.calls.push({ method, path, ...(body ? { body } : {}) });
    const at = <T,>(v: T): T => structuredClone(v);
    if (path.includes("/collab/")) {
      if (portal.roomDown) throw fail(503);
      if (method === "GET") return at({ entries: Object.fromEntries(portal.entries), capabilities: { canWrite: portal.canWrite } });
    } else if (method === "GET") {
      if (path === "/projects/p1/document-reviews") return { reviews: [{ id: "drv", title: "Plan", latestRevision: portal.revisions, comments: portal.notes.length, onOlderRevisions: 0 }] };
      if (path === "/document-reviews/drv") return at({ review: { id: "drv", projectId: "p1", title: "Plan", latestRevision: portal.revisions, canRevise: portal.me === "asha", createdBy: ASHA },
        revisions: Array.from({ length: portal.revisions }, (_, i) => ({ revision: i + 1, sha256: hash(i + 1), createdAt: (i + 1) * 100, createdBy: ASHA })), comments: portal.notes });
      const rev = Number(/revisions\/(\d+)$/.exec(path)?.[1]);
      if (rev) return { review: { id: "drv", projectId: "p1" }, revision: { revision: rev, fileName: "plan.pdf" }, textLayer: true, pages: [{ page: 1, text: texts[rev - 1], hasText: true }] };
      const receipt = /reply-requests\/(.+)$/.exec(path)?.[1];
      if (receipt) { if (portal.receipts.has(receipt)) return {}; throw fail(404); }
      if (path.startsWith("/projects/p1/members")) return { members: [ASHA, BEN].map((p) => ({ userId: p.id, name: p.name, role: "member" })) };
      throw fail(404);
    }
    const { fault } = portal;
    portal.fault = undefined;
    if (fault === "refused") throw fail(400, "This looks like a password. Take it out first.");
    if (fault === "lost before") throw fail(0);
    let done: unknown = {};
    if (body?.ops) {
      const [op] = body.ops;
      if (op && (portal.entries.get(op.id)?.seq ?? 0) !== op.ifSeq) done = { applied: [], rejected: [{ i: 0, code: "conflict" }] };
      else if (op) { const seq = ++portal.seq; portal.entries.set(op.id, { id: op.id, value: op.value, by: portal.me, at: Date.now() + seq, seq }); done = { applied: [{ i: 0, seq }], rejected: [] }; }
    } else if (body?.requestId && !portal.receipts.has(body.requestId)) {
      portal.receipts.add(body.requestId);
      const n = portal.notes.find((x) => path.includes(`/${x.id}/`));
      n?.replies.push({ id: body.requestId, body: body.body ?? "", author: portal.me === "asha" ? ASHA : BEN, cites: { text: "" } });
    }
    if (fault === "lost after") throw fail(0);
    return done;
  };
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { context: { workspace: "w1" }, visible: true, kv: { get: async () => null, set: async () => {} },
    portal: { request: (_: string, method: string, path: string, body?: Call["body"]) => answer(method, path, body) }, intents: { send: async () => ({ ok: true }) } } };
});

const root = document.createElement("div");
const text = () => root.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string, times = 1) => {
  await vi.waitFor(() => { if (!button(name)) throw new Error(`no button "${name}" in ${text()}`); });
  await act(async () => { const b = button(name); for (let i = 0; i < times; i++) b?.click(); });
};
const says = (words: string) => vi.waitFor(() => expect(text()).toContain(words));
const type = async (words: string) => {
  await vi.waitFor(() => { if (!root.querySelector("textarea")) throw new Error("nowhere to type"); });
  await act(async () => { const t = root.querySelector("textarea") as HTMLTextAreaElement; t.value = words; t.dispatchEvent(new Event("input", { bubbles: true })); });
};
const writes = () => portal.calls.filter((c) => c.method === "POST");
async function open(me: typeof ASHA, wanted = "drv") {
  const { setAccount, clearPortalGetCache } = await import("./portal");
  const { DocumentReviews } = await import("./sections/DocumentReviews");
  setAccount("acct"); clearPortalGetCache();
  portal.me = me.id;
  await act(async () => { render(<DocumentReviews projectId="p1" wanted={wanted} team={{ account: "acct", org: "o1", workspace: "w1", project: "p1", me }} />, root); });
}
const put = (id: string, by: string, value: unknown, at: number) => portal.entries.set(id, { id, by, value, at, seq: ++portal.seq });
const asked = (at = 110) => put(askId("asha", "drv"), "asha", askValue(ASHA, [BEN]), at);
const note = (): ReviewNote => ({ id: "n1", revision: 1, body: "Monday is a holiday.", author: BEN, outdated: false, anchor: { kind: "passage", page: 1, quote: "Monday" },
  onLatest: { revision: portal.revisions, state: portal.revisions === 1 ? "current" : "not_found", pages: [1] }, cites: { text: "" }, reference: { reviewId: "drv", revision: 1, page: 1, quote: "Monday", commentId: "n1" }, replies: [] });

beforeAll(() => import("./sections/DocumentReviews"), 30_000);
beforeEach(async () => { document.body.append(root); const { forgetDrafts } = await import("./sections/DocumentRound"); forgetDrafts(); Object.assign(portal, { revisions: 1, entries: new Map(), notes: [], receipts: new Set(), calls: [], canWrite: true, fault: undefined, roomDown: false, seq: 1 }); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("a reviewer says what needs to change, with a reason, once, and sees that it went", async () => {
  asked();
  await open(BEN);
  await says("You were asked and have not looked yet.");
  await press("Needs changes…");
  await press("Tell Asha it needs changes");
  await says("Say what needs to change");
  expect(writes()).toEqual([]);
  await type("The date is a holiday.");
  await press("Tell Asha it needs changes", 2);
  await says("You asked for changes. “The date is a holiday.”");
  expect(writes()).toHaveLength(1);
  expect(portal.entries.get(answerId("ben", "drv"))?.value).toMatchObject({ answers: [{ rev: 1, hash: hash(1), says: "changes", line: "The date is a holiday." }] });
});

it("an answer that did not arrive says so and keeps the words; one whose reply was lost is looked up before anything is said", async () => {
  asked();
  await open(BEN);
  await press("Needs changes…");
  await type("The date.");
  portal.fault = "lost before";
  await press("Tell Asha it needs changes");
  await says("Not sent. Mini could not reach the Portal. What you wrote is still here.");
  expect(root.querySelector("textarea")?.value).toBe("The date.");
  portal.fault = "lost after";
  await press("Tell Asha it needs changes");
  await says("You asked for changes. “The date.”");
  expect(text()).not.toContain("Not sent");
});

it("an answer is not given for a revision that was replaced while reading, and the change is shown", async () => {
  asked();
  put(answerId("ben", "drv"), "ben", answerValue(undefined, BEN, { rev: 1, hash: hash(1), says: "good", line: "" }), 120);
  await open(BEN);
  await press("Change your answer");
  portal.revisions = 2;
  await press("Looks good");
  await says("What changed since you looked at revision 1");
  await says("Was: The launch is on Monday.Now: The launch is on Tuesday.");
  expect(writes()).toEqual([]);
});

it("a viewer reads where it stands and gets no way to ask, answer or reply", async () => {
  asked(); portal.notes = [note()]; portal.canWrite = false;
  await open({ id: "vic", name: "Vic" });
  await says("You can read this review, but not answer it.");
  await says("Monday is a holiday.");
  expect([...root.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Plan · Revision 1Ben left 1 note, still open, and has not said how it looks.", "Open in Reader", "Open in Reader"]);
});

it("the author asks a teammate by name, and hears it when somebody else changed the round first", async () => {
  await open(ASHA);
  await press("Ask for a review…");
  await vi.waitFor(() => expect(root.querySelectorAll("input[type=checkbox]")).toHaveLength(1));
  expect(button("Choose who to ask")?.disabled).toBe(true);
  await act(async () => { (root.querySelector("input[type=checkbox]") as HTMLInputElement).click(); });
  await says("Ben will see it under Needs you");
  await press("Ask Ben", 2);
  await says("You asked Ben");
  expect(writes()).toHaveLength(1);
});

it("the author tells who looked before that a new revision is ready, with what changed, and keeps the words when it is refused", async () => {
  asked(); portal.revisions = 2;
  put(answerId("ben", "drv"), "ben", answerValue(undefined, BEN, { rev: 1, hash: hash(1), says: "changes", line: "The date" }), 120);
  await open(ASHA);
  await press("Tell Ben it is ready for another look");
  await type("Moved to Tuesday.");
  portal.fault = "refused";
  await press("Tell Ben it is ready for another look");
  await says("Not sent. This looks like a password.");
  expect(root.querySelector("textarea")?.value).toBe("Moved to Tuesday.");
  await press("Tell Ben it is ready for another look");
  await says("You told Ben that revision 2 is ready");
  expect(portal.entries.get(askId("asha", "drv"))?.value).toMatchObject({ people: [BEN], ready: { rev: 2, line: "Moved to Tuesday." } });
});

it("a note is answered once although the reply was lost, and both see it dealt with", async () => {
  asked(); portal.notes = [note()];
  await open(ASHA);
  await says("still open");
  await press("Reply");
  await type("It is Tuesday now.");
  portal.fault = "lost after";
  await press("Send and mark dealt with", 2);
  await says("1 note dealt with");
  expect(portal.notes[0]?.replies.map((r) => r.body)).toEqual(["Dealt with.\nIt is Tuesday now."]);
  await act(async () => { render(null, root); });
  await open(BEN);
  await says("now dealt with");
  await says("AshaDealt with.".replace("Asha", "Asha "));
  await press("Open again");
  await says("still open");
});

it("does not say that nobody was asked when that could not be read", async () => {
  portal.roomDown = true;
  await open(ASHA);
  await says("Mini could not check who was asked to look.");
  expect(text()).not.toContain("Nobody has been asked");
  asked(); portal.roomDown = false;
  await press("Try again");
  await says("Ben was asked and has not looked yet.");
});

it("says so when the document a link names is gone", async () => {
  await open(BEN, "other");
  await says("That document is no longer shared here.");
});
