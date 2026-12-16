// The workshop model (workshop.ts) and its two ways out (workshopIo.ts): what is valid, what each stage shows, the
// tally frozen at close, private drafts revealed exactly once, and a publication that a retry never duplicates. The
// decision record is checked against Teamboard's own decision helpers (Prompt 38's shape), not a copy of them.
import { describe, expect, it, vi } from "vitest";
import { SECTIONS, applyDecisionTemplate, isDecision, parseReviewDate } from "../../teamboard/src/decisions";
import type { Task } from "../../teamboard/src/core";
import {
  LIMITS, advance, ballotId, ballots, decisionProblem, decisionTask, followUpTasks, ideaId, newId, newSession, nextStage, published, publishing,
  readSession, refIn, refOf, sessionId, tally, toggleVote, validEntry, visibleIdeas, type Decision, type Idea, type Session, type Stored,
} from "../src/workshop";
import { boardBase, changeDrafts, draftKey, loadDrafts, publishDecision, revealDrafts, type PortalRequest } from "../src/workshopIo";

const asha = { id: "usr_asha", name: "Asha" };
const ben = { id: "usr_ben", name: "Ben" };
const S = "abcdefghjk23";
const draftWorkspace = "fixture:ws_1";
const benDrafts = draftKey(S, "w:acc_1/org_1/ws_1", ben.id);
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

  it("does not freeze the result while this workshop has an unconfirmed idea or ballot", () => {
    const confirmed = idea("aaaaaaaaaaaa");
    const pendingIdea = { ...idea("bbbbbbbbbbbb"), pending: true as const };
    const pendingBallot = { ...ballot(asha.id, [confirmed.id]), pending: true as const };
    for (const pending of [pendingIdea, pendingBallot]) {
      expect(() => advance(at("vote"), [confirmed, pending], T0 + 2)).toThrow(/confirm pending ideas or votes/i);
    }
    const old = { ...pendingIdea, id: ideaId("cccccccccccc", "bbbbbbbbbbbb") };
    expect(advance(at("vote"), [confirmed, old], T0 + 2).results?.map(r => r.idea)).toEqual([confirmed.id]);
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

  it("shows the latest Portal-confirmed publication when teammate workshops share a timestamp", () => {
    const original = decided([idea("aaaaaaaaaaaa")]);
    const at = T0 + 4;
    const first = published(publishing(original, decision(original), asha, T0 + 3), asha, at, { id: "tsk_a", title: "Asha's decision" }, []);
    const later = { ...original, id: "bbbbbbbbbbbb", facilitator: ben };
    const second = published(publishing(later, decision(later), ben, T0 + 3), ben, at, { id: "tsk_b", title: "Ben's decision" }, []);
    const a = stored(sessionId(asha.id), first, asha.id), b = stored(sessionId(ben.id), second, ben.id);
    expect(a.seq).toBeLessThan(b.seq);
    expect(readSession([b, a])).toEqual(second);
    expect(readSession([a, b])).toEqual(second);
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
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, JSON.parse(JSON.stringify(replacement)));
      return true;
    },
    async delete(k: string) { store.delete(k); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  } as any;
}
class Conflict extends Error { name = "CollabConflictError"; }

describe("private drafts", () => {
  it("keeps drafts in this device's storage under the workshop, and drops the key when there are none", async () => {
    const kv = memoryKv();
    await changeDrafts(kv, benDrafts, draftWorkspace, () => [{ id: "aaaaaaaaaaaa", text: "Checklist", at: 1 }]);
    expect([...kv.store.keys()]).toEqual([benDrafts]);
    expect(await loadDrafts(kv, benDrafts, draftWorkspace)).toEqual([{ id: "aaaaaaaaaaaa", text: "Checklist", at: 1 }]);
    await changeDrafts(kv, benDrafts, draftWorkspace, () => []);
    expect(kv.store.size).toBe(0);
    kv.store.set(benDrafts, [{ id: 1 }, { id: "x", text: "ok", at: 2 }]);
    expect(await loadDrafts(kv, benDrafts, draftWorkspace)).toEqual([{ id: "x", text: "ok", at: 2 }]);
  });

  it("keeps a board's drafts separate and leaves existing authorless records untouched", async () => {
    const kv = memoryKv();
    const legacy = `workshop-drafts:${S}`;
    const legacyDrafts = [{ id: "old", text: "Author unknown", at: 1 }];
    const ownDrafts = [{ id: "new", text: "Ben's new idea", at: 2 }];
    await kv.set(legacy, legacyDrafts);
    await changeDrafts(kv, benDrafts, draftWorkspace, () => ownDrafts);
    expect(await loadDrafts(kv, draftKey(S, "w:acc_1/org_1/ws_2", ben.id), draftWorkspace)).toEqual([]);
    expect(await loadDrafts(kv, draftKey(S, "w:acc_2/org_1/ws_1", ben.id), draftWorkspace)).toEqual([]);
    expect(await loadDrafts(kv, benDrafts, draftWorkspace)).toEqual(ownDrafts);
    await changeDrafts(kv, benDrafts, draftWorkspace, () => []);
    expect(await kv.get(legacy)).toEqual(legacyDrafts);
  });

  it("retries a compare-and-set collision without dropping either idea", async () => {
    const kv = memoryKv();
    const first = { id: "aaaaaaaaaaaa", text: "First", at: 1 };
    const second = { id: "bbbbbbbbbbbb", text: "Second", at: 2 };
    const compare = vi.spyOn(kv, "compareExchange");
    await Promise.all([first, second].map(draft =>
      changeDrafts(kv, benDrafts, draftWorkspace, current => [...current, draft])));
    expect(compare).toHaveBeenCalledTimes(3);
    expect(await loadDrafts(kv, benDrafts, draftWorkspace)).toEqual([first, second]);
  });

  it("does not erase an idea saved in another pane while an earlier reveal waits for Portal", async () => {
    const kv = memoryKv();
    const first = { id: "aaaaaaaaaaaa", text: "First", at: 1 };
    const late = { id: "bbbbbbbbbbbb", text: "Second", at: 2 };
    await changeDrafts(kv, benDrafts, draftWorkspace, () => [first]);
    const room = { get: () => undefined, async update(id: string, value: Idea) {
      await changeDrafts(kv, benDrafts, draftWorkspace, current => [...current, late]);
      return { id, value, by: ben.id, seq: 1, at: 1 };
    } };
    expect(await revealDrafts(room, kv, benDrafts, draftWorkspace, at("vote"), ben, () => true)).toEqual([late]);
    expect(await loadDrafts(kv, benDrafts, draftWorkspace)).toEqual([late]);
  });

  it("retains a queued idea and only clears it when the exact numbered entry is readable", async () => {
    const kv = memoryKv(), draft = { id: "aaaaaaaaaaaa", text: "Keep my idea", at: 1 };
    await changeDrafts(kv, benDrafts, draftWorkspace, () => [draft]);
    const id = ideaId(S, draft.id);
    const value: Idea = { kind: "idea", session: S, author: ben, text: draft.text };
    let stored: { id: string; value: Idea; by: string; seq: number; at: number } | undefined;
    const room = { get: () => stored, update: vi.fn(async () => ({
      id, value, by: ben.id, seq: 1.5, at: 1, pending: true as const,
    })) };
    const reveal = () => revealDrafts(room, kv, benDrafts, draftWorkspace, at("vote"), ben, () => true);
    await expect(reveal()).rejects.toThrow(/has not confirmed/);
    expect(await loadDrafts(kv, benDrafts, draftWorkspace)).toEqual([{ ...draft, waiting: true }]);
    await expect(reveal()).rejects.toThrow(/has not confirmed/);
    stored = { id, value: { ...value, text: "Different text" }, by: ben.id, seq: 2, at: 1 };
    await expect(reveal()).rejects.toThrow(/has not confirmed/);
    stored = { ...stored, value };
    expect(await reveal()).toEqual([]);
    expect(room.update).toHaveBeenCalledTimes(1);
  });

  it("reveals each draft once, create-only, counting one already there as landed and keeping one refused", async () => {
    const kv = memoryKv();
    const drafts = [{ id: "aaaaaaaaaaaa", text: "A", at: 1 }, { id: "bbbbbbbbbbbb", text: "B", at: 2 }, { id: "cccccccccccc", text: "C", at: 3 }];
    await changeDrafts(kv, benDrafts, draftWorkspace, () => drafts);
    const writes: [string, number][] = [];
    let conflictEntry: { id: string; value: Idea; by: string; seq: number; at: number } | undefined;
    const room = {
      get(id: string) { return conflictEntry?.id === id ? conflictEntry : undefined; },
      async update(id: string, value: Idea, o: { ifSeq: number }) {
        writes.push([id, o.ifSeq]);
        if (id.endsWith("bbbbbbbbbbbb")) {
          conflictEntry = { id, value, by: ben.id, seq: 2, at: 1 };
          throw new Conflict("already there");
        }
        if (id.endsWith("cccccccccccc")) throw new Error("offline");
        return { id, value, by: ben.id, seq: 1, at: 1 };
      },
    };
    await expect(revealDrafts(room, kv, benDrafts, draftWorkspace, at("vote"), ben, () => true)).rejects.toThrow("offline");
    expect(writes.every(([, ifSeq]) => ifSeq === 0)).toBe(true);
    expect(writes.map(([id]) => id)).toEqual(drafts.map((d) => ideaId(S, d.id)));
    expect(await loadDrafts(kv, benDrafts, draftWorkspace)).toEqual([drafts[2]]);
  });
});

describe("publication", () => {
  const s = decided([idea("aaaaaaaaaaaa", ben, "Onboarding checklist")]);
  const d = decision(s);
  const receipt = {
    decisionTask: { id: "tsk_3", title: d.title, assignee: asha },
    tasks: d.followUps.map((task, i) => ({ id: `tsk_${i + 1}`, title: task.title, assignee: task.assignee })),
  };

  it("sends one exact workshop publication to the scoped board", async () => {
    const request = vi.fn(async () => ({ publication: receipt, repeated: false })) as unknown as PortalRequest;
    expect(await publishDecision(request, "/workspaces/ws_1", s, d)).toEqual(receipt);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("POST", "/workspaces/ws_1/workshop-publication", expect.objectContaining({
      workshopKey: s.id, title: d.title, notesBeforeTasks: expect.stringContaining("Follow-up tasks:"),
      notesAfterTasks: expect.stringContaining("## Review date"),
      followUps: [expect.objectContaining({ title: "Draft the checklist copy", assignee: ben.id }),
        expect.objectContaining({ title: "Wire the checklist into onboarding", assignee: asha.id })],
    }));
  });

  it("retries the identical reviewed request and never falls back to separate task writes", async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error("network went away")).mockResolvedValue({ publication: receipt, repeated: true });
    await expect(publishDecision(request, "/projects/prj_1", s, d)).rejects.toThrow("network went away");
    expect(request).toHaveBeenCalledTimes(1);
    expect(await publishDecision(request, "/projects/prj_1", s, d)).toEqual(receipt);
    expect(request.mock.calls[0]).toEqual(request.mock.calls[1]);
    expect(request.mock.calls.map(args => args[1])).toEqual(["/projects/prj_1/workshop-publication", "/projects/prj_1/workshop-publication"]);
  });

  it("rejects a receipt whose follow-up was replaced or returned twice", async () => {
    const request = vi.fn().mockResolvedValueOnce({ publication: {
      ...receipt, tasks: receipt.tasks.map(t => ({ ...t, id: "same" })),
    } }).mockResolvedValueOnce({ publication: {
      ...receipt, tasks: receipt.tasks.map(t => ({ ...t, assignee: { id: "someone_else", name: "Not the reviewed assignee" } })),
    } });
    for (let i = 0; i < 2; i++) {
      await expect(publishDecision(request, "/projects/prj_1", s, d)).rejects.toThrow("The decision and its follow-ups were not confirmed.");
    }
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("publishes to the project's board in a project, the workspace's otherwise, and nowhere in personal scope", () => {
    const base = { key: "k", account: "acc_1", orgId: "org_1", workspaceId: "acc_1/ws_1", label: { workspace: "Design" }, role: "admin", capabilities: {} } as any;
    expect(boardBase({ ...base, kind: "workspace" })).toBe("/workspaces/ws_1");
    expect(boardBase({ ...base, kind: "project", projectId: "acc_1/prj 1" })).toBe("/projects/prj%201");
    expect(boardBase({ ...base, kind: "personal" })).toBeNull();
    expect(boardBase({ ...base, kind: "workspace", account: undefined })).toBeNull();
  });
});
