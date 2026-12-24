// One review in a project, as the Portal gives it to each person who has it open, for the tests of who has looked.
import { createHash } from "node:crypto";
import type { FakeScope } from "./live-kit";
import { fakeMini, type makeSpace, PDF, personScope } from "./team-kit";

const hash = createHash("sha256").update(PDF).digest("hex");
type Who = { id: string; name: string };
export const who = (name: string): Who => ({ id: name.toLowerCase(), name });

interface FakeNote { id: string; revision: number; contentHash: string; body: string; author: Who; createdAt: number; outdated: boolean; anchor: object; onLatest: object; cites: object; reference: object; replies: { id: string; body: string; author: Who; createdAt: number; cites: object }[] }

export function makePortal() {
  const revisions = [rev(1)], comments: FakeNote[] = [], asked: string[] = [];
  const state = { sharer: who("Asha"), managers: ["asha"], members: ["Asha", "Ben", "Chen"], viewers: ["Vera"], failing: false, reviews: [] as { id: string; title: string }[] };
  function rev(n: number) {
    return { revision: n, fileName: "plan.pdf", sha256: hash, bytes: PDF.byteLength, pages: 2, textPages: 2, readable: true, createdAt: n, createdBy: who("Asha") };
  }
  function note(id: string, by: string, page = 1, revision = 1): FakeNote {
    return { id, revision, contentHash: hash, body: `${id} says`, author: who(by), createdAt: comments.length + 1, outdated: false, anchor: { kind: "page", page, quote: null, prefix: null, suffix: null },
      onLatest: { revision, state: "current", pages: [page] }, cites: { revision, contentHash: hash, page, quote: null, text: `Revision ${revision}, page ${page}` }, reference: { reviewId: "review", revision, page }, replies: [] };
  }
  const view = (me: string) => structuredClone({
    review: { id: "review", title: "Plan", orgId: "org_fixture", workspaceId: "ws_fixture", projectId: "prj_fixture", latestRevision: revisions.length, canRevise: state.managers.includes(me), createdBy: state.sharer }, revisions, comments,
  });
  const row = (name: string, role: string) => ({ userId: name.toLowerCase(), name, email: `${name.toLowerCase()}@example.com`, role });
  const answer = async (me: string, path: string) => {
    asked.push(path);
    if (state.failing) throw Object.assign(new Error("away"), { status: 503 });
    if (/\/revisions\/\d+/.test(path)) return { revision: revisions[Number(/revisions\/(\d+)/.exec(path)?.[1]) - 1], textLayer: true, pages: [{ page: 1, text: "One", hasText: true }, { page: 2, text: "Two", hasText: true }], pdf: Buffer.from(PDF).toString("base64") };
    if (path.endsWith("/projects/prj_fixture/document-reviews")) return { reviews: [...state.reviews.map((r) => ({ ...r, latestRevision: 1, comments: 0, onOlderRevisions: 0, createdBy: state.sharer })), { id: "review", title: "Plan", latestRevision: revisions.length, comments: comments.length, onOlderRevisions: 0, createdBy: state.sharer }] };
    if (path.includes("/document-reviews/review")) return view(me);
    if (path.endsWith("/projects/prj_fixture/members")) return { members: state.managers.filter((m) => m !== "asha").map((m) => row(m[0]?.toUpperCase() + m.slice(1), "manager")) };
    if (path.endsWith("/workspaces/ws_fixture/members")) return { members: [...state.members.map((n) => row(n, "member")), ...state.viewers.map((n) => row(n, "viewer"))] };
    if (path.endsWith("/me")) return { orgs: [] };
    throw Object.assign(new Error("no such thing"), { status: 404, code: "not_found" });
  };
  return { state, comments, asked, revise: () => { revisions.push(rev(revisions.length + 1)); }, comment: (id: string, by: string, page = 1) => { const n = note(id, by, page); comments.push(n); return n; }, answer };
}

/** `mini` for one person who may read the review, with the switch on. */
export function reviewMini(space: ReturnType<typeof makeSpace>, portal: ReturnType<typeof makePortal>, name: string, over: Partial<FakeScope> = {}, settings: Record<string, unknown> = { labsReviewMarks: true }) {
  const me = name.toLowerCase(), scope = personScope(name, over), m = fakeMini(space, scope, settings);
  return Object.assign(m, {
    context: { ...m.context, project: "prj_fixture" } as Record<string, string | undefined>,
    portal: { request: (_account: string, _method: string, path: string) => portal.answer(me, path) },
    request: (_method: string, path: string) => portal.answer(me, path),
  });
}
export const AT_REVIEW = { review: { reviewId: "review", revision: 1, page: 1 } };
