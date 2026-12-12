import { describe, expect, it } from "vitest";
import { MAX_AGENT_SOURCES, agentHandoff, cleanQuery, isMachineRecord, normSearch, prunePicks, recheck, sourceLabel, togglePick, type ProjectSearch, type RecheckDeps } from "./projectsearch";
import { buildReview } from "../../browser/src/core/review";
import type { OrgTask, Snapshot } from "./types";

const project = (id: string, name: string) => ({ id, name, workspaceId: "ws_eng", workspaceName: "Engineering" });
const row = (o: Record<string, unknown>) => ({ source: "note", snippet: "", updatedAt: 1, createdBy: { id: "u1", name: "Asha" }, revision: null, historical: false, supersededBy: null, ...o });

const snap = (id: string, projectId: string, body: unknown, title = "Decision: database"): Snapshot =>
  ({ id, kind: "note", title, authorId: "u1", projectId, workspaceId: "ws_eng", createdAt: 1, body });
const notFound = () => Object.assign(new Error("Not found"), { code: "not_found", status: 404 });

function deps(search: () => ProjectSearch, snaps: Record<string, Snapshot>, tasks: Record<string, OrgTask> = {}): RecheckDeps {
  return {
    search: async () => search(),
    snapshot: async (id) => { if (!snaps[id]) throw notFound(); return snaps[id]; },
    task: async (id) => { if (!tasks[id]) throw notFound(); return tasks[id]; },
  };
}

describe("normSearch", () => {
  it("keeps one project's rows and drops malformed ones", () => {
    const r = normSearch({ project: project("p_a", "Alpha"), query: "db", results: [row({ id: "s1", title: "Decision: database", projectId: "p_a", projectName: "Alpha" }), { source: "private", id: "x" }, row({ id: "" })], total: 1, truncated: false }, "acct/p_a");
    expect(r.results.map((x) => x.id)).toEqual(["s1"]);
    expect(r.results[0]).toMatchObject({ source: "note", projectName: "Alpha", historical: false, createdBy: { name: "Asha" } });
  });

  it("identical titles in two projects: a row naming the other project never shows", () => {
    const r = normSearch({
      project: project("p_a", "Alpha"),
      results: [row({ id: "s_a", title: "Decision: database", projectId: "p_a" }), row({ id: "s_b", title: "Decision: database", projectId: "p_b", projectName: "Beta" })],
    }, "p_a");
    expect(r.results.map((x) => x.id)).toEqual(["s_a"]);
    expect(r.results.every((x) => x.projectName === "Alpha")).toBe(true);
  });

  it("marks a row with supersededBy as historical even when the flag is missing", () => {
    const r = normSearch({ project: project("p_a", "Alpha"), results: [row({ id: "old", projectId: "p_a", supersededBy: "new" })] }, "p_a");
    expect(r.results[0]).toMatchObject({ historical: true, supersededBy: "new" });
  });

  it("bounds the query", () => {
    expect(cleanQuery(`  ${"x".repeat(300)} `)).toHaveLength(200);
  });
});

describe("picking", () => {
  it("never picks past the Agent limit and prunes vanished results", () => {
    let p: string[] = [];
    for (let i = 0; i < MAX_AGENT_SOURCES + 2; i++) p = togglePick(p, `s${i}`);
    expect(p).toHaveLength(MAX_AGENT_SOURCES);
    expect(togglePick(p, "s0")).not.toContain("s0");
    expect(prunePicks(["s0", "gone"], normSearch({ project: project("p_a", "A"), results: [row({ id: "s0", projectId: "p_a" })] }, "p_a").results)).toEqual(["s0"]);
  });
});

describe("recheck before opening or handing off", () => {
  const found = normSearch({ project: project("p_a", "Alpha"), results: [row({ id: "s_a", title: "Decision: database", projectId: "p_a" })] }, "p_a");

  it("identical titles: a snapshot that turns out to belong to the other project is dropped", async () => {
    const r = await recheck(found.results, "p_a", deps(() => found, { s_a: snap("s_a", "p_b", "Use Postgres") }));
    expect(r.ok).toEqual([]);
    expect(r.dropped[0].reason).toMatch(/Not shared to this project/);
  });

  it("refuses a different note or task returned from the same project", async () => {
    const search = normSearch({ project: project("p_a", "Alpha"), results: [
      row({ id: "s_a", title: "Reviewed note", projectId: "p_a" }),
      row({ source: "task", id: "t_a", title: "Reviewed task", projectId: "p_a" }),
    ] }, "p_a");
    const task = (id: string): OrgTask => ({ id, title: "Synthetic task", workspaceId: "ws_eng", projectId: "p_a", column: "todo" });
    const wrong = await recheck(search.results, "p_a", deps(() => search, { s_a: snap("s_b", "p_a", "Other note text") }, { t_a: task("t_b") }));
    expect(wrong.ok).toEqual([]);
    expect(wrong.dropped.map(x => [x.result.id, x.reason])).toEqual([
      ["s_a", "Portal returned a different note or packet."], ["t_a", "Portal returned a different task."],
    ]);
    const exact = await recheck(search.results, "p_a", deps(() => search, { s_a: snap("scope/s_a", "p_a", "Exact note text") }, { t_a: task("scope/t_a") }));
    expect(exact.ok.map(x => x.result.id)).toEqual(["s_a", "t_a"]);
  });

  it("newly revoked membership: the search 404s and nothing is fetched or handed over", async () => {
    let fetched = 0;
    const d = deps(() => { throw notFound(); }, { s_a: snap("s_a", "p_a", "Use Postgres") });
    const r = await recheck(found.results, "p_a", { ...d, snapshot: async (id) => { fetched++; return d.snapshot(id); } });
    expect(r.ok).toEqual([]);
    expect(fetched).toBe(0);
    expect(r.fresh).toBeNull();
    expect(r.dropped[0].reason).toMatch(/no longer have access/);
  });

  it("a result revoked or deleted since the search is dropped with a reason", async () => {
    const r = await recheck(found.results, "p_a", deps(() => found, {}));
    expect(r.ok).toEqual([]);
    expect(r.dropped[0].reason).toMatch(/Removed, expired/);
  });

  it("a result no longer returned by the fresh search is dropped", async () => {
    const empty = normSearch({ project: project("p_a", "Alpha"), results: [] }, "p_a");
    const r = await recheck(found.results, "p_a", deps(() => empty, { s_a: snap("s_a", "p_a", "Use Postgres") }));
    expect(r.dropped[0].reason).toMatch(/No longer shared/);
  });

  it("other errors are not mistaken for lost access", async () => {
    const boom = Object.assign(new Error("offline"), { code: "network_error" });
    await expect(recheck(found.results, "p_a", deps(() => { throw boom; }, {}))).rejects.toBe(boom);
  });

  it("tasks are rechecked through GET /tasks/{id} and must still be in the project", async () => {
    const s = normSearch({ project: project("p_a", "Alpha"), results: [row({ source: "task", id: "t1", title: "Ship search", projectId: "p_a" })] }, "p_a");
    const t = (projectId: string): OrgTask => ({ id: "t1", title: "Ship search", workspaceId: "ws_eng", projectId, column: "todo" });
    expect((await recheck(s.results, "p_a", deps(() => s, {}, { t1: t("p_a") }))).ok).toHaveLength(1);
    expect((await recheck(s.results, "p_a", deps(() => s, {}, { t1: t("p_b") }))).dropped[0].reason).toMatch(/another project/);
  });
});

describe("current vs superseded decision in the Agent hand-off", () => {
  const p = project("p_a", "Alpha");
  const search = normSearch({
    project: p,
    results: [
      row({ id: "new", title: "Decision: database", projectId: "p_a", updatedAt: 2 }),
      row({ id: "old", title: "Decision: database", projectId: "p_a", historical: true, supersededBy: "new" }),
    ],
  }, "p_a");
  const snaps = { new: snap("new", "p_a", "Use Postgres"), old: snap("old", "p_a", "Use MySQL") };

  it("shows exactly the rechecked sources, with the old decision labelled historical", async () => {
    const r = await recheck(search.results, "p_a", deps(() => search, snaps));
    const h = agentHandoff(r.ok, p, search.results);
    expect(h.attachments.map((a) => a.label)).toEqual(["Note: Decision: database", "Historical · Note: Decision: database"]);
    expect(h.attachments[0].text).toMatch(/CURRENT/);
    expect(h.attachments[0].text).toContain("Use Postgres");
    expect(h.attachments[1].text).toMatch(/HISTORICAL: superseded by "Decision: database" \(new\)/);
    expect(h.attachments[1].text).toContain("Use MySQL");
    expect(h.attachments.every((a) => a.text.includes('Project "Alpha" in workspace "Engineering"'))).toBe(true);
    expect(h.prefill).toMatch(/Historical are superseded/);
    expect(h.source).toBe("portal-search");
  });

  it("a decision that was current when found but superseded since is handed over as historical", async () => {
    const stale = normSearch({ project: p, results: [row({ id: "old", title: "Decision: database", projectId: "p_a" })] }, "p_a");
    expect(sourceLabel(stale.results[0])).not.toMatch(/Historical/);
    const r = await recheck(stale.results, "p_a", deps(() => search, snaps));
    expect(r.ok[0].result.historical).toBe(true);
    expect(agentHandoff(r.ok, p, r.fresh!.results).attachments[0].label).toMatch(/^Historical · /);
  });

  it("research packets become a readable list and long sources are truncated", async () => {
    const packet = { type: "research-packet", title: "Vendors", revision: 2, entries: [{ title: "Pricing", url: "https://a.example/p", note: "cheapest" }] };
    const s = normSearch({ project: p, results: [row({ source: "packet", id: "k", title: "Vendors (v2)", projectId: "p_a", revision: 2 }), row({ id: "big", title: "Long", projectId: "p_a" })] }, "p_a");
    const r = await recheck(s.results, "p_a", deps(() => s, { k: snap("k", "p_a", packet, "Vendors (v2)"), big: snap("big", "p_a", "y".repeat(50_000), "Long") }));
    const h = agentHandoff(r.ok, p, s.results);
    expect(h.attachments[0].text).toContain("1. Pricing <https://a.example/p>\n   Note: cheapest");
    expect(h.attachments[0].text).toContain("revision 2");
    expect(h.attachments[1].text.length).toBeLessThanOrEqual(8_000);
    expect(h.attachments[1].text).toMatch(/\[truncated\]$/);
  });
});

describe("machine-typed notes (Prompt 25 evidence reviews) never surface", () => {
  // Exactly what Prompt 25's Browser stores as the content of one teammate review note.
  const review = {
    type: "evidence-review", version: 1, packetId: "snap_pk", entry: 0, url: "https://acme.example/pricing",
    textHash: "h_3f2a", verdict: "verified", note: "Acme pricing still matches", check: "unchanged", checkedAt: 1763700000000,
  };
  const reviewText = JSON.stringify(review);

  it("recognises typed records, parsed or as text, and leaves plain notes and packets alone", () => {
    expect(isMachineRecord(review, "note")).toBe(true);
    expect(isMachineRecord(reviewText, "note")).toBe(true);
    expect(isMachineRecord(`  ${reviewText}\n`, "note")).toBe(true);
    expect(isMachineRecord({ type: "dashboard" }, "packet")).toBe(true);
    const pk = { type: "research-packet", version: 1, title: "Vendors", entries: [{ url: "https://acme.example/", title: "Acme", addedAt: 1 }] };
    expect(isMachineRecord(pk, "packet")).toBe(false);
    expect(isMachineRecord(pk, "note")).toBe(true);
    for (const plain of ["Use Postgres", "[1, 2, 3]", "{not json", '{"title": "untyped"}', { markdown: "# Notes" }]) expect(isMachineRecord(plain, "note")).toBe(false);
  });

  it("drops typed-JSON rows from search results, whole or cut off", () => {
    const s = normSearch({
      project: project("p_a", "Alpha"),
      results: [
        row({ id: "s_review", title: "Review: verified · entry 1", projectId: "p_a", snippet: reviewText }),
        row({ id: "s_cut", title: "Review: disputed · entry 2", projectId: "p_a", snippet: `${reviewText.slice(0, 60)}…` }),
        row({ id: "s_mid", title: "Review", projectId: "p_a", snippet: `…{"type":"evidence-review","version":1…` }),
        row({ id: "s_ok", title: "Decision: database", projectId: "p_a", snippet: "Use Postgres" }),
        row({ source: "task", id: "t1", title: "Ship search", projectId: "p_a" }),
      ],
    }, "p_a");
    expect(s.results.map((r) => r.id)).toEqual(["s_ok", "t1"]);
  });

  it("recheck drops a picked note whose fetched body turns out to be a typed record, so it is never handed to the Agent", async () => {
    const found = normSearch({ project: project("p_a", "Alpha"), results: [row({ id: "s_r", title: "Review", projectId: "p_a", snippet: "Acme pricing" }), row({ id: "s_ok", projectId: "p_a" })] }, "p_a");
    const r = await recheck(found.results, "p_a", deps(() => found, { s_r: snap("s_r", "p_a", reviewText), s_ok: snap("s_ok", "p_a", "Use Postgres") }));
    expect(r.ok.map((c) => c.result.id)).toEqual(["s_ok"]);
    expect(r.dropped[0]).toMatchObject({ result: { id: "s_r" } });
    expect(r.dropped[0].reason).toMatch(/record kept for an app/);
    const h = agentHandoff(r.ok, found.project, found.results);
    expect(h.attachments.every((a) => !a.text.includes("evidence-review"))).toBe(true);
  });
  it("the note Prompt 25's Browser really writes (buildReview, now on main) is a typed record and never a result", () => {
    const { request } = buildReview({ projectId: "p_a", projectName: "Alpha", packetId: "snap_pk" }, { url: "https://acme.example/pricing", excerpt: "Acme costs $10" }, 0, "verified", "Acme pricing still matches", "unchanged", 1763700000000);
    expect(request.kind).toBe("note");
    expect(isMachineRecord(request.content, "note")).toBe(true);
    const s = normSearch({ project: project("p_a", "Alpha"), results: [row({ id: "s_real", title: request.title, projectId: "p_a", snippet: request.content }), row({ id: "s_ok", projectId: "p_a", snippet: "Use Postgres" })] }, "p_a");
    expect(s.results.map((r) => r.id)).toEqual(["s_ok"]);
  });
});
