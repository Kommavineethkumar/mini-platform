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
  const state = { sharer: who("Asha"), managers: ["asha"], members: ["Asha", "Ben", "Chen"], viewers: ["Vera"], failing: false, /** The next task is stored, and the answer never comes. */ loseTask: false, reviews: [] as { id: string; title: string }[] };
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
  // The board of the project, as far as Reader asks it.
  const tasks: { id: string; title: string; notes: string; assignee?: string; by: string }[] = [], finished = new Set<string>();
  const answer = async (me: string, path: string, method = "GET", body?: unknown) => {
    asked.push(path);
    if (state.failing) throw Object.assign(new Error("away"), { status: 503 });
    if (/\/revisions\/\d+/.test(path)) return { revision: revisions[Number(/revisions\/(\d+)/.exec(path)?.[1]) - 1], textLayer: true, pages: [{ page: 1, text: "One", hasText: true }, { page: 2, text: "Two", hasText: true }], pdf: Buffer.from(PDF).toString("base64") };
    if (path.endsWith("/projects/prj_fixture/document-reviews")) return { reviews: [...state.reviews.map((r) => ({ ...r, latestRevision: 1, comments: 0, onOlderRevisions: 0, createdBy: state.sharer })), { id: "review", title: "Plan", latestRevision: revisions.length, comments: comments.length, onOlderRevisions: 0, createdBy: state.sharer }] };
    if (path.includes("/document-reviews/review")) return view(me);
    if (path.endsWith("/projects/prj_fixture/members")) return { members: state.managers.filter((m) => m !== "asha").map((m) => row(m[0]?.toUpperCase() + m.slice(1), "manager")) };
    if (path.endsWith("/workspaces/ws_fixture/members")) return { members: [...state.members.map((n) => row(n, "member")), ...state.viewers.map((n) => row(n, "viewer"))] };
    if (path.includes("/projects/prj_fixture/board?")) {
      const q = new URLSearchParams(path.split("?")[1]).get("q");
      return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: structuredClone(q ? tasks.filter((t) => `${t.title} ${t.notes}`.includes(q)).map((t) => ({ ...t, column: finished.has(t.id) ? "done" : "todo" })) : []), can: { write: !state.viewers.some((v) => v.toLowerCase() === me) }, people: state.members.map((n) => row(n, "member")).map(({ userId, ...p }) => ({ id: userId, ...p })) };
    }
    if (method === "POST" && path.endsWith("/projects/prj_fixture/tasks")) {
      const t = { id: `t${tasks.length + 1}`, by: me, ...structuredClone(body) as { title: string; notes: string } };
      tasks.push(t);
      if (state.loseTask) { state.loseTask = false; throw Object.assign(new Error("too long"), { code: "timeout" }); }
      return { task: t };
    }
    const one = /\/tasks\/([^/?]+)$/.exec(path);
    if (one && tasks.some((t) => t.id === one[1])) return { task: tasks.find((t) => t.id === one[1]) };
    if (path.endsWith("/me")) return { orgs: [] };
    throw Object.assign(new Error("no such thing"), { status: 404, code: "not_found" });
  };
  return { state, comments, tasks, finished, asked, revise: () => { revisions.push(rev(revisions.length + 1)); }, comment: (id: string, by: string, page = 1) => { const n = note(id, by, page); comments.push(n); return n; }, answer };
}

/** `mini` for one person who may read the review, with the switch on. */
export function reviewMini(space: ReturnType<typeof makeSpace>, portal: ReturnType<typeof makePortal>, name: string, over: Partial<FakeScope> = {}, settings: Record<string, unknown> = { labsReviewMarks: true }) {
  const me = name.toLowerCase(), scope = personScope(name, over), m = fakeMini(space, scope, settings);
  const did: string[] = [], views: object[] = [], handlers = new Map<string, (input: object) => Promise<unknown>>();
  let shown: { key: string } | null = null, opener: ((key: string) => unknown) | undefined;
  return Object.assign(m, {
    did, views, /** One of Reader's actions, as an agent asks for it. */ ask: (id: string, input: object = {}) => handlers.get(id)?.(input),
    /** A teammate's link was opened. */
    link: (key: string) => opener?.(key),
    handle: (id: string, fn: (input: object) => Promise<unknown>) => { handlers.set(id, fn); return () => { handlers.delete(id); }; },
    ui: { ...m.ui, openView: (v: object) => { views.push(v); } },
    shared: {
      show: (item: { key: string } | null) => { shown = item; }, did: (words: string) => { if (shown) did.push(words); }, discuss: () => {}, onInfo: () => () => {},
      onOpen: (fn: (key: string) => unknown) => { opener = fn; return () => { opener = undefined; }; },
    },
    context: { ...m.context, project: "prj_fixture" } as Record<string, string | undefined>,
    portal: { request: (_account: string, method: string, path: string, body?: unknown) => portal.answer(me, path, method, body) },
    request: (method: string, path: string, body?: unknown) => portal.answer(me, path, method, body),
  });
}
export const AT_REVIEW = { review: { reviewId: "review", revision: 1, page: 1 } };
