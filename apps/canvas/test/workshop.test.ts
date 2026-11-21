// The workshop model (workshop.ts) and its two ways out (workshopIo.ts): what is valid, what each stage shows, the
// tally frozen at close, private drafts revealed exactly once, and a publication that a retry never duplicates. The
// decision record is checked against Teamboard's own decision helpers (Prompt 38's shape), not a copy of them.
import { describe, expect, it } from "vitest";
import { SECTIONS, applyDecisionTemplate, isDecision, parseReviewDate } from "../../teamboard/src/decisions";
import type { Task } from "../../teamboard/src/core";
import {
  LIMITS, advance, ballotId, ballots, decisionProblem, decisionTask, followUpTasks, ideaId, newId, newSession, nextStage, published, publishing,
  readSession, refIn, refOf, sessionId, tally, toggleVote, validEntry, visibleIdeas, type Decision, type Idea, type Session, type Stored,
} from "../src/workshop";
import { boardBase, draftKey, loadDrafts, publishDecision, revealDrafts, saveDrafts, type PortalRequest } from "../src/workshopIo";

const asha = { id: "usr_asha", name: "Asha" };
const ben = { id: "usr_ben", name: "Ben" };
const S = "abcdefghjk23";
const T0 = Date.UTC(2026, 10, 21, 10);

let seq = 0;
const stored = <T,>(id: string, value: T, by: string): Stored<unknown> => ({ id, value, by, at: T0, seq: ++seq });
const idea = (draft: string, author = ben, text = `Idea ${draft}`, by = author.id) =>
  stored(ideaId(S, draft), { kind: "idea", session: S, author, text } satisfies Idea, by);
const ballot = (user: string, ideas: string[], by = user) => stored(ballotId(S, user), { kind: "ballot", session: S, ideas }, by);
const at = (stage: Session["stage"], extra: Partial<Session> = {}): Session => ({ ...newSession(S, "Which onboarding fix first?", asha, T0), stage, ...extra });

function decided(entries: Stored<unknown>[]): Session {
  return advance(advance(newSession(S, "Which onboarding fix first?", asha, T0), entries, T0 + 1), entries, T0 + 2);
}
const decision = (s: Session, over: Partial<Decision> = {}): Decision => ({
  idea: s.results![0].idea, title: "Ship the checklist first", rationale: "Most votes and cheapest.", review: "2026-12-15",
  followUps: [{ title: "Draft the checklist copy", assignee: ben, due: "2026-11-28" }, { title: "Wire the checklist into onboarding", assignee: asha, due: null }],
  ...over,
});

describe("entries", () => {
  it("accepts a well-formed idea and ballot, and refuses anything else", () => {
    expect(validEntry(ideaId(S, "a1b2c3d4e5f6"), { kind: "idea", session: S, author: ben, text: "Checklist" })).toBeNull();
    expect(validEntry(ballotId(S, ben.id), { kind: "ballot", session: S, ideas: ["i:x"] })).toBeNull();
    expect(validEntry(ideaId(S, "short"), { kind: "idea", session: S, author: ben, text: "x" })).not.toBeNull();
    expect(validEntry(ideaId(S, "a1b2c3d4e5f6"), { kind: "idea", session: "zzzzzzzzzzzz", author: ben, text: "x" })).not.toBeNull();
    expect(validEntry(ideaId(S, "a1b2c3d4e5f6"), { kind: "idea", session: S, author: ben, text: "  " })).not.toBeNull();
    expect(validEntry(ideaId(S, "a1b2c3d4e5f6"), { kind: "idea", session: S, author: ben, text: "x".repeat(LIMITS.idea + 1) })).not.toBeNull();
    expect(validEntry(ballotId(S, ben.id), { kind: "ballot", session: S, ideas: ["a", "b", "c", "d"] })).not.toBeNull();
    expect(validEntry(ballotId(S, ben.id), { kind: "ballot", session: S, ideas: ["a", "a"] })).not.toBeNull();
    expect(validEntry("t:abc", { kind: "thread" })).not.toBeNull();
  });

  it("makes ids from the 12-character alphabet", () => {
    expect(newId()).toMatch(/^[a-z0-9]{12}$/);
    expect(newId(() => new Uint8Array(12))).toBe("aaaaaaaaaaaa");
  });
});

describe("what each stage shows", () => {
  it("shows no ideas while they are being drafted, even one written into the room early", () => {
    expect(visibleIdeas([idea("aaaaaaaaaaaa")], at("collect"))).toEqual([]);
    expect(visibleIdeas([idea("aaaaaaaaaaaa")], at("vote"))).toHaveLength(1);
  });

  it("drops an idea whose writer is not its author, and caps ideas per person", () => {
    const forged = idea("bbbbbbbbbbbb", ben, "Forged", asha.id);
    const four = ["c", "d", "e", "f"].map((c) => idea(c.repeat(12)));
    const shown = visibleIdeas([forged, ...four], at("vote"));
    expect(shown.map((i) => i.text)).toEqual(["Idea cccccccccccc", "Idea dddddddddddd", "Idea eeeeeeeeeeee"]);
  });

  it("counts a ballot only under its writer, and only for shown ideas", () => {
    const ideas = visibleIdeas([idea("aaaaaaaaaaaa"), idea("bbbbbbbbbbbb", asha)], at("vote"));
    const [a, b] = ideas.map((i) => i.id);
    const entries = [ballot(ben.id, [a, b]), ballot(asha.id, [b, "i:gone"]), ballot("usr_carl", [a], ben.id)];
    const counted = ballots(entries, at("vote"), ideas);
    expect([...counted.keys()].sort()).toEqual([asha.id, ben.id]);
    expect(counted.get(asha.id)).toEqual([b]);
    expect(tally(ideas, counted).map((r) => [r.text, r.votes])).toEqual([["Idea bbbbbbbbbbbb", 2], ["Idea aaaaaaaaaaaa", 1]]);
  });

  it("keeps ties in the order ideas came in, and limits each person's votes", () => {
    const ideas = visibleIdeas([idea("aaaaaaaaaaaa"), idea("bbbbbbbbbbbb")], at("vote"));
    expect(tally(ideas, new Map()).map((r) => r.text)).toEqual(["Idea aaaaaaaaaaaa", "Idea bbbbbbbbbbbb"]);
    expect(toggleVote(["a", "b", "c"], "d")).toBeNull();
    expect(toggleVote(["a", "b", "c"], "b")).toEqual(["a", "c"]);
    expect(toggleVote([], "a")).toEqual(["a"]);
  });
});

describe("the stage machine", () => {
  it("goes ideas → vote → decide by hand and freezes the results when voting closes", () => {
    const s0 = newSession(S, "  Which onboarding fix first?  ", asha, T0);
    expect(s0.title).toBe("Which onboarding fix first?");
    expect(nextStage(s0)).toBe("vote");
    const entries = [idea("aaaaaaaaaaaa"), idea("bbbbbbbbbbbb", asha)];
    const s1 = advance(s0, entries, T0 + 1);
    expect(s1.stage).toBe("vote");
    expect(s1.results).toBeUndefined();
    const withVotes = [...entries, ballot(ben.id, [ideaId(S, "bbbbbbbbbbbb")])];
    const s2 = advance(s1, withVotes, T0 + 2);
    expect(s2.stage).toBe("decide");
    expect(s2.voters).toBe(1);
    expect(s2.results!.map((r) => [r.text, r.votes])).toEqual([["Idea bbbbbbbbbbbb", 1], ["Idea aaaaaaaaaaaa", 0]]);
    expect(nextStage(s2)).toBeNull();
    expect(() => advance(s2, withVotes, T0 + 3)).toThrow(/no next stage/);
  });

  it("reads only a well-formed session from its facilitator's own entry", () => {
    const s = decided([idea("aaaaaaaaaaaa")]);
    const own = (v: unknown, by = asha.id, id = sessionId(asha.id)) => stored(id, v, by);
    expect(readSession([own(s)])).toEqual(s);
    expect(readSession([])).toBeNull();
    expect(readSession([own({ ...s, stage: "later" })])).toBeNull();
    expect(readSession([own({ ...s, results: undefined })])).toBeNull();
    expect(readSession([own({ ...s, stage: "published" })])).toBeNull();
    const p = publishing(s, decision(s), asha, T0 + 3);
    expect(readSession([own(p)])?.publication?.state).toBe("publishing");
    const done = published(p, asha, T0 + 4, { id: "tsk_d", title: "Ship the checklist first" }, [{ id: "tsk_1", title: "Draft", assignee: ben }]);
    expect(readSession([own(done)])?.stage).toBe("published");
  });

  // The permission finding: the portal lets any member write any entry (and arrange the room), so the workshop must not
  // trust where a session sits, only who the portal says wrote it. Each of these is a member trying to run Asha's workshop.
  it("ignores a session anyone but its facilitator wrote", () => {
    const s = at("collect");
    const mine = stored(sessionId(asha.id), s, asha.id);
    // Ben rewrites Asha's entry to close her vote early: the portal records him as the writer, so it does not count.
    const forged = stored(sessionId(asha.id), advance(s, [], T0 + 1), ben.id);
    expect(readSession([mine])).toEqual(s);
    expect(readSession([forged])).toBeNull();
    // Ben names Asha as facilitator in his own entry: the entry is not hers, so the validator refuses it.
    expect(validEntry(sessionId(ben.id), s)).toMatch(/not this person's workshop/);
    expect(readSession([stored(sessionId(ben.id), s, ben.id)])).toBeNull();
    // Ben marks Asha's publication as done by himself: a publication only counts when its writer is the facilitator.
    const d = decided([idea("aaaaaaaaaaaa")]);
    const benPublishing = publishing(d, decision(d), ben, T0 + 3);
    expect(readSession([stored(sessionId(asha.id), benPublishing, asha.id)])).toBeNull();
  });

  it("keeps the running workshop when a teammate starts another, and shows the last published one after", () => {
    const first = stored(sessionId(asha.id), at("vote"), asha.id);
    const later = stored(sessionId(ben.id), { ...newSession("bbbbbbbbbbbb", "Something else", ben, T0 + 50) }, ben.id);
    expect(readSession([later, first])?.id).toBe(S);
    const d = decided([idea("aaaaaaaaaaaa")]);
    const done = published(publishing(d, decision(d), asha, T0 + 3), asha, T0 + 4, { id: "tsk_d", title: "t" }, []);
    expect(readSession([stored(sessionId(asha.id), done, asha.id)])?.stage).toBe("published");
    expect(readSession([stored(sessionId(asha.id), done, asha.id), later])?.id).toBe("bbbbbbbbbbbb");
  });

  it("says what is missing from a decision", () => {
    const s = decided([idea("aaaaaaaaaaaa")]);
    const r = s.results!;
    expect(decisionProblem(decision(s), r)).toBeNull();
    expect(decisionProblem(decision(s, { idea: "i:other" }), r)).toMatch(/Pick one/);
    expect(decisionProblem(decision(s, { title: " " }), r)).toMatch(/title/);
    expect(decisionProblem(decision(s, { review: "2026-02-30" }), r)).toMatch(/real date/);
    expect(decisionProblem(decision(s, { followUps: [] }), r)).toMatch(/at least one/);
    expect(decisionProblem(decision(s, { followUps: [{ title: "x", assignee: { id: "", name: "" }, due: null }] }), r)).toMatch(/own it/);
    expect(decisionProblem(decision(s, { followUps: Array(LIMITS.followUps + 1).fill({ title: "x", assignee: ben, due: null }) }), r)).toMatch(/At most/);
  });
});

describe("the decision record", () => {
  const s = decided([idea("aaaaaaaaaaaa", ben, "Onboarding checklist"), idea("bbbbbbbbbbbb", asha, "Shorter signup form"), ballot(ben.id, [ideaId(S, "aaaaaaaaaaaa")])]);
  const d = decision(s);
  const followUps = followUpTasks(s, d);
  const record = decisionTask(s, d, followUps.map((f, i) => ({ id: `tsk_${i}`, title: f.title, assignee: f.assignee! })), "Design");
  const asTask = (p: typeof record) => ({ labels: p.labels, notes: p.notes }) as unknown as Task;

  it("is a Teamboard decision: its label, its sections and a review date Teamboard can read", () => {
    expect(isDecision(asTask(record))).toBe(true);
    // Teamboard leaves notes that already have its template alone, and appends the skeleton otherwise.
    expect(applyDecisionTemplate(record.notes)).toBe(record.notes);
    for (const h of SECTIONS) expect(record.notes).toMatch(new RegExp(`^## ${h}$`, "m"));
    expect(parseReviewDate(record.notes)).toBe("2026-12-15");
    expect(record.assignee).toEqual(asha);
  });

  it("cites the workshop, every option with its votes, the choice and each follow-up's owner and task", () => {
    expect(record.notes).toContain(`workshop "Which onboarding fix first?" on the Design Canvas board, facilitated by Asha (2026-11-21)`);
    expect(record.notes).toContain("- Onboarding checklist (Ben; 1 vote) - chosen");
    expect(record.notes).toContain("- Shorter signup form (Asha; 0 votes)");
    expect(record.notes).toContain("- Draft the checklist copy - Ben (task tsk_0)");
    expect(record.notes).toContain("- Wire the checklist into onboarding - Asha (task tsk_1)");
    expect(refIn(record.notes)).toBe(refOf(S, "d"));
  });

  it("gives each follow-up its owner, due date, a Workshop label and a ref back to the decision", () => {
    expect(followUps.map((f) => [f.title, f.assignee?.id, f.due, f.labels])).toEqual([
      ["Draft the checklist copy", ben.id, "2026-11-28", ["Workshop"]],
      ["Wire the checklist into onboarding", asha.id, null, ["Workshop"]],
    ]);
    expect(followUps[0].notes).toContain(`Decision ref: ${refOf(S, "d")}`);
    expect(new Set(followUps.map((f) => refIn(f.notes))).size).toBe(2);
  });

  it("leaves the review date section empty when there is none, which Teamboard reads as no date", () => {
    const none = decisionTask(s, { ...d, review: null }, [], "Design");
    expect(applyDecisionTemplate(none.notes)).toBe(none.notes);
    expect(parseReviewDate(none.notes)).toBeNull();
  });
});

// ---------------------------------------------------------------- I/O

function memoryKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get<T>(k: string) { return store.get(k) as T | undefined; },
    async set(k: string, v: unknown) { store.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k: string) { store.delete(k); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  } as any;
}
class Conflict extends Error { name = "CollabConflictError"; }

describe("private drafts", () => {
  it("keeps drafts in this device's storage under the workshop, and drops the key when there are none", async () => {
    const kv = memoryKv();
    await saveDrafts(kv, S, [{ id: "aaaaaaaaaaaa", text: "Checklist", at: 1 }]);
    expect([...kv.store.keys()]).toEqual([draftKey(S)]);
    expect(await loadDrafts(kv, S)).toEqual([{ id: "aaaaaaaaaaaa", text: "Checklist", at: 1 }]);
    await saveDrafts(kv, S, []);
    expect(kv.store.size).toBe(0);
    kv.store.set(draftKey(S), [{ id: 1 }, { id: "x", text: "ok", at: 2 }]);
    expect(await loadDrafts(kv, S)).toEqual([{ id: "x", text: "ok", at: 2 }]);
  });

  it("reveals each draft once, create-only, counting one already there as landed and keeping one refused", async () => {
    const kv = memoryKv();
    const drafts = [{ id: "aaaaaaaaaaaa", text: "A", at: 1 }, { id: "bbbbbbbbbbbb", text: "B", at: 2 }, { id: "cccccccccccc", text: "C", at: 3 }];
    await saveDrafts(kv, S, drafts);
    const writes: [string, number][] = [];
    const room = {
      async update(id: string, _v: Idea, o: { ifSeq: number }) {
        writes.push([id, o.ifSeq]);
        if (id.endsWith("bbbbbbbbbbbb")) throw new Conflict("already there");
        if (id.endsWith("cccccccccccc")) throw new Error("offline");
      },
    };
    await expect(revealDrafts(room, kv, at("vote"), ben, drafts)).rejects.toThrow("offline");
    expect(writes.every(([, ifSeq]) => ifSeq === 0)).toBe(true);
    expect(writes.map(([id]) => id)).toEqual(drafts.map((d) => ideaId(S, d.id)));
    expect(await loadDrafts(kv, S)).toEqual([drafts[2]]);
  });
});

describe("publication", () => {
  /** The Team board API as the portal answers it: tasks created get ids; `failAt` refuses that create once. */
  function fakeBoard(failAt?: number) {
    const tasks: { id: string; title: string; notes: string; labels: string[]; assignee: string | null; due: string | null }[] = [];
    let creates = 0, failed = false;
    const calls: string[] = [];
    const request: PortalRequest = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      calls.push(`${method} ${path}`);
      if (method === "GET") return { tasks: tasks.filter((t) => t.labels.includes("Workshop")) } as T;
      creates++;
      if (creates === failAt && !failed) { failed = true; throw new Error("network went away"); }
      const t = { id: `tsk_${tasks.length + 1}`, ...(body as any) };
      tasks.push(t);
      return { task: t } as T;
    };
    return { tasks, calls, request };
  }
  const s = decided([idea("aaaaaaaaaaaa", ben, "Onboarding checklist")]);
  const d = decision(s);

  it("creates the follow-ups, then the decision citing them, on the scope's board", async () => {
    const b = fakeBoard();
    const out = await publishDecision(b.request, "/workspaces/ws_1", s, d, "Design");
    expect(b.calls).toEqual(["GET /workspaces/ws_1/board?label=Workshop", "POST /workspaces/ws_1/tasks", "POST /workspaces/ws_1/tasks", "POST /workspaces/ws_1/tasks"]);
    expect(b.tasks.map((t) => [t.title, t.assignee, t.labels])).toEqual([
      ["Draft the checklist copy", "user:usr_ben", ["Workshop"]],
      ["Wire the checklist into onboarding", "user:usr_asha", ["Workshop"]],
      ["Ship the checklist first", "user:usr_asha", ["Decision", "Workshop"]],
    ]);
    expect(out).toEqual({ decisionTask: { id: "tsk_3", title: "Ship the checklist first", assignee: asha }, tasks: [{ id: "tsk_1", title: "Draft the checklist copy", assignee: ben }, { id: "tsk_2", title: "Wire the checklist into onboarding", assignee: asha }], reused: 0 });
    expect(b.tasks[2].notes).toContain("(task tsk_1)");
  });

  it("finishes a publication that stopped part-way without creating anything twice", async () => {
    const b = fakeBoard(2);
    await expect(publishDecision(b.request, "/projects/prj_1", s, d, "Design")).rejects.toThrow("network went away");
    expect(b.tasks).toHaveLength(1);
    const out = await publishDecision(b.request, "/projects/prj_1", s, d, "Design");
    expect(out.reused).toBe(1);
    expect(b.tasks.map((t) => t.title)).toEqual(["Draft the checklist copy", "Wire the checklist into onboarding", "Ship the checklist first"]);
    // A third try after success creates nothing.
    const again = await publishDecision(b.request, "/projects/prj_1", s, d, "Design");
    expect(again.reused).toBe(3);
    expect(b.tasks).toHaveLength(3);
    expect(again.decisionTask.id).toBe(out.decisionTask.id);
  });

  it("publishes to the project's board in a project, the workspace's otherwise, and nowhere in personal scope", () => {
    const base = { key: "k", account: "acc_1", orgId: "org_1", workspaceId: "acc_1/ws_1", label: { workspace: "Design" }, role: "admin", capabilities: {} } as any;
    expect(boardBase({ ...base, kind: "workspace" })).toBe("/workspaces/ws_1");
    expect(boardBase({ ...base, kind: "project", projectId: "acc_1/prj 1" })).toBe("/projects/prj%201");
    expect(boardBase({ ...base, kind: "personal" })).toBeNull();
    expect(boardBase({ ...base, kind: "workspace", account: undefined })).toBeNull();
  });
});
