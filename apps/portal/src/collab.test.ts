import { describe, expect, it } from "vitest";
import { entryStatus, packetOf, reviewOf, reviewsByEntry, snapshotMetaOf, canDeleteSnapshot, canPublishScoped, canPublishSkill, canRetractScoped, skillScopeLabel, canRetractSkill, canSeeSkillVersions, fmtBytes, memberNews, skillErrors, skillSlug, skillUnchanged, snapshotLabel, snapshotWhere, utf8Bytes, viewOfSnapshot } from "./collab";
import { ORG_ROLES } from "./perms";
import type { MeOrg, Skill } from "./types";

const org = (role: string): MeOrg => ({
  id: "o1", name: "Acme", role,
  workspaces: [
    { id: "acct/ws_eng", name: "Engineering", role: "admin", projects: [{ id: "acct/p_14", name: "Mini 1.4", role: "member" }] },
    { id: "acct/ws_sup", name: "Support", role: "member", projects: [{ id: "acct/p_desk", name: "Help desk", role: "manager" }] },
  ],
});

describe("snapshots", () => {
  it("the author and org owners/admins may delete", () => {
    expect(canDeleteSnapshot({ authorId: "acct/u1" }, "u1", org("guest"))).toBe(true);
    expect(canDeleteSnapshot({ authorId: "u2" }, "u1", org("admin"))).toBe(true);
    expect(canDeleteSnapshot({ authorId: "u2" }, "u1", org("owner"))).toBe(true);
    expect(canDeleteSnapshot({ authorId: "u2" }, "u1", org("member"))).toBe(false);
  });
  it("so may the admin of the workspace or the manager of the project it is shared to", () => {
    expect(canDeleteSnapshot({ authorId: "u2", workspaceId: "ws_eng" }, "u1", org("member"))).toBe(true);
    expect(canDeleteSnapshot({ authorId: "u2", workspaceId: "ws_sup" }, "u1", org("member"))).toBe(false);
    expect(canDeleteSnapshot({ authorId: "u2", projectId: "p_desk" }, "u1", org("member"))).toBe(true);
    expect(canDeleteSnapshot({ authorId: "u2", projectId: "p_14" }, "u1", org("member"))).toBe(false);
  });
  it("says where it is shared", () => {
    expect(snapshotWhere({ projectId: "p_14" }, org("member"))).toBe("Engineering › Mini 1.4");
    expect(snapshotWhere({ workspaceId: "ws_sup" }, org("member"))).toBe("Support");
    expect(snapshotWhere({}, org("member"))).toBe("Whole organisation");
    expect(snapshotWhere({ projectId: "p_gone" }, org("member"))).toBe("A project");
  });
  it("labels kinds, including unknown ones", () => {
    expect(snapshotLabel("run")).toBe("Agent run");
    expect(snapshotLabel("timeline")).toBe("Timeline");
  });
});

describe("research packet view", () => {
  const body = { type: "research-packet", version: 1, title: "Atlas", revision: 2, entries: [
    { url: "https://a.example/x", title: "A", note: "read first", addedAt: 1 },
    { url: "javascript:alert(1)", title: "Bad", excerpt: "e", addedAt: 2 },
    { title: "no url" },
  ] };
  it("lists pages in order, links only web URLs, and drops entries without a url", () => {
    const v = viewOfSnapshot(JSON.stringify(body));
    expect(v.kind).toBe("packet");
    if (v.kind !== "packet") return;
    expect(v.revision).toBe(2);
    expect(v.entries.map((e) => [e.title, e.href, e.note, e.excerpt])).toEqual([["A", "https://a.example/x", "read first", null], ["Bad", null, null, "e"]]);
    expect(viewOfSnapshot(body).kind).toBe("packet");
  });
  it("leaves other bodies alone", () => {
    expect(viewOfSnapshot("{\"type\":\"other\"}").kind).toBe("text");
    expect(viewOfSnapshot({ type: "research-packet" }).kind).not.toBe("packet");
  });
});

describe("viewOfSnapshot", () => {
  it("shows text bodies as text", () => {
    expect(viewOfSnapshot("hello")).toEqual({ kind: "text", text: "hello" });
    expect(viewOfSnapshot({ markdown: "# Brief" })).toEqual({ kind: "text", text: "# Brief" });
    expect(viewOfSnapshot({ summary: "Fixed 3 bugs", steps: [] })).toEqual({ kind: "text", text: "Fixed 3 bugs" });
  });
  it("lays a board out by column", () => {
    const v = viewOfSnapshot({ columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], tasks: [{ title: "A", column: "todo" }, { title: "B", column: "done" }, { title: "C", column: "todo" }] });
    expect(v).toEqual({ kind: "columns", columns: [{ name: "To do", items: ["A", "C"] }, { name: "Done", items: ["B"] }] });
  });
  it("shows a saved Team Board report by column without reinterpreting other JSON reports", () => {
    const board = { id: "board", columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] };
    const tasks = [{ title: "First task", column: "todo" }, { title: "Finished task", column: "done", notes: "Shared note" }];
    const saved = { board, view: "board", filter: {}, counts: { shown: 2, total: 3 }, tasks };
    expect(viewOfSnapshot(JSON.stringify(saved))).toEqual({ kind: "board", columns: [
      { name: "To do", tasks: [{ title: "First task", notes: null }] },
      { name: "Done", tasks: [{ title: "Finished task", notes: "Shared note" }] },
    ] });
    const unrelated = JSON.stringify({ board, tasks, output: "Ordinary report text" });
    expect(viewOfSnapshot(unrelated)).toEqual({ kind: "text", text: unrelated });
  });
  it("lists items and flat records", () => {
    expect(viewOfSnapshot({ widgets: [{ name: "Spend" }, { title: "Runs" }] })).toEqual({ kind: "list", items: ["Spend", "Runs"] });
    expect(viewOfSnapshot({ runs: 4, ok: true })).toEqual({ kind: "pairs", rows: [["runs", "4"], ["ok", "true"]] });
  });
  it("falls back to JSON for anything else", () => {
    expect(viewOfSnapshot({ a: { b: 1 } }).kind).toBe("json");
    expect(viewOfSnapshot(null).kind).toBe("json");
  });
});

describe("skills", () => {
  it("publish, retract and history follow PORTAL_API.md", () => {
    expect(ORG_ROLES.filter(canPublishSkill)).toEqual(["owner", "admin", "developer"]);
    expect(ORG_ROLES.filter(canRetractSkill)).toEqual(["owner", "admin"]);
    expect(ORG_ROLES.filter(canSeeSkillVersions)).toEqual(["owner", "admin", "developer"]);
  });
  it("validates like the server", () => {
    expect(skillErrors({ name: "release-notes", description: "How we write them", body: "# Hi" })).toEqual({});
    expect(skillErrors({ name: "", description: "", body: "" })).toMatchObject({ name: expect.any(String), body: expect.any(String) });
    expect(skillErrors({ name: "Release Notes", description: "", body: "x" }).name).toBeTruthy();
    expect(skillErrors({ name: "-lead", description: "", body: "x" }).name).toBeTruthy();
    expect(skillErrors({ name: "a".repeat(65), description: "", body: "x" }).name).toBeTruthy();
    expect(skillErrors({ name: "a".repeat(64), description: "", body: "x" }).name).toBeUndefined();
    expect(skillErrors({ name: "a", description: "two\nlines", body: "x" }).description).toBeTruthy();
    expect(skillErrors({ name: "a", description: "d".repeat(301), body: "x" }).description).toBeTruthy();
    expect(skillErrors({ name: "a", description: "", body: "é".repeat(32 * 1024 + 1) }).body).toMatch(/64 KB/);
  });
  it("counts UTF-8 bytes, not characters", () => {
    expect(utf8Bytes("abc")).toBe(3);
    expect(utf8Bytes("é")).toBe(2);
    expect(fmtBytes(900)).toBe("900 B");
    expect(fmtBytes(2048)).toBe("2.0 KB");
    expect(fmtBytes(64 * 1024)).toBe("64 KB");
  });
  it("knows when publishing would change nothing", () => {
    const cur = { description: "d", body: "b" };
    expect(skillUnchanged({ name: "x", description: "d ", body: "b" }, cur)).toBe(true);
    expect(skillUnchanged({ name: "x", description: "d", body: "b2" }, cur)).toBe(false);
    expect(skillUnchanged({ name: "x", description: "d", body: "b" }, null)).toBe(false);
  });
  it("slugs a typed title into a valid name", () => {
    expect(skillSlug("Release Notes!")).toBe("release-notes");
    expect(skillSlug("on_call handover")).toBe("on_call-handover");
  });
});

describe("memberNews", () => {
  const now = Date.UTC(2026, 10, 11);
  const day = 86_400_000;
  const skill = (name: string, version: number, at: number): Skill => ({ name, version, description: "", bytes: 1, body: "x", publishedAt: at, publishedBy: { id: "u", name: "Lena" } });
  it("lists recent policy and skill publishes, newest first, for any member", () => {
    const news = memberNews({ policies: { agent: { version: 3, publishedAt: now - day, publishedBy: { id: "u", name: "Priya" } }, browser: { version: 1, publishedAt: now - 30 * day } } }, [skill("release-notes", 1, now - 2 * day), skill("triage", 4, now - 3 * 3600_000)], now);
    expect(news.map((n) => n.title)).toEqual(["triage v4 updated", "Agent policy v3 published", "release-notes v1 added"]);
    expect(news[1]!.who).toBe("Priya");
  });
  it("is empty when nothing is recent or nothing loaded", () => {
    expect(memberNews(undefined, undefined, now)).toEqual([]);
    expect(memberNews({ policies: {} }, [skill("old", 2, now - 20 * day)], now)).toEqual([]);
  });
});

describe("scoped team skills (owner decision 4)", () => {
  const org: MeOrg = { id: "o", name: "Acme", role: "member", workspaces: [
    { id: "acct/ws_a", name: "Design", role: "admin", projects: [{ id: "acct/p_1", name: "Launch", role: "member" }] },
    { id: "acct/ws_b", name: "Ops", role: "member", projects: [{ id: "acct/p_2", name: "Rota", role: "manager" }] },
  ] };
  it("lets workspace admins and project managers publish for their own scope", () => {
    expect(canPublishScoped({ kind: "org" }, "member", org)).toBe(false);
    expect(canPublishScoped({ kind: "org" }, "developer", org)).toBe(true);
    expect(canPublishScoped({ kind: "workspace", id: "ws_a" }, "member", org)).toBe(true);
    expect(canPublishScoped({ kind: "workspace", id: "ws_b" }, "member", org)).toBe(false);
    expect(canPublishScoped({ kind: "project", id: "p_1" }, "member", org)).toBe(true);
    expect(canPublishScoped({ kind: "project", id: "p_2" }, "member", org)).toBe(true);
    expect(canPublishScoped({ kind: "workspace", id: "ws_b" }, "admin", org)).toBe(true);
    expect(canRetractScoped({ kind: "org" }, "developer", org)).toBe(false);
    expect(canRetractScoped({ kind: "project", id: "p_2" }, "member", org)).toBe(true);
  });
  it("labels where a skill applies", () => {
    expect(skillScopeLabel(undefined, org)).toBe("Org");
    expect(skillScopeLabel({ kind: "workspace", id: "acct/ws_a" }, org)).toBe("Workspace · Design");
    expect(skillScopeLabel({ kind: "project", id: "p_2" }, org)).toBe("Project · Rota");
    expect(skillScopeLabel({ kind: "project", id: "p_9" }, org)).toBe("Project");
  });
});

describe("evidence review (Prompt 25)", () => {
  const packet = (entries: object[]) => ({ type: "research-packet", version: 1, title: "Plans", revision: 1, entries });

  it("reads an old packet with no evidence fields", () => {
    const v = packetOf(packet([{ url: "https://a.example/x", title: "A", excerpt: "text" }]))!;
    expect(v.entries[0]).toMatchObject({ evidence: null, capturedAt: null, by: null, excerpt: "text" });
  });

  it("tells a quote, an Agent summary and a claim apart", () => {
    const v = packetOf(packet([
      { url: "https://a.example/1", kind: "quote", excerpt: "q", capturedAt: 7 },
      { url: "https://a.example/2", kind: "summary", by: "Mira", excerpt: "s", capturedAt: 8 },
      { url: "https://a.example/3", kind: "claim", note: "c" },
      { url: "https://a.example/4", kind: "bogus" },
    ]))!;
    expect(v.entries.map((e) => e.evidence)).toEqual(["quote", "summary", "claim", null]);
    expect(v.entries[1]).toMatchObject({ by: "Mira", capturedAt: 8 });
    expect(v.entries[0].by).toBeNull();
  });

  const note = (id: string, authorId: string, createdAt: number, body: unknown) => ({ id, authorId, authorName: authorId.toUpperCase(), createdAt, body: typeof body === "string" ? body : JSON.stringify(body) });
  const rev = (entry: number, verdict: string, check = "unchanged") => ({ type: "evidence-review", version: 1, packetId: "pk", entry, url: "https://a.example/x", textHash: "h", verdict, note: "n", check, checkedAt: 3 });

  it("groups reviews by entry, ignores other packets and non-reviews, latest review per person wins", () => {
    const by = reviewsByEntry("pk", [
      note("1", "a", 1, rev(0, "verified")),
      note("2", "b", 2, rev(0, "disputed", "changed")),
      note("3", "b", 3, rev(1, "verified")),
      note("4", "a", 4, { ...rev(0, "disputed"), packetId: "other" }),
      note("5", "a", 5, { type: "something-else" }),
      note("6", "a", 6, "not json {"),
    ]);
    expect(by.get(0)!.map((r) => [r.reviewerId, r.verdict, r.check])).toEqual([["a", "verified", "unchanged"], ["b", "disputed", "changed"]]);
    expect(entryStatus(by.get(0)!)).toBe("contested");
    expect(entryStatus(by.get(1)!)).toBe("verified");
    expect(entryStatus([])).toBe("unreviewed");
    expect(by.get(0)![0].reviewerName).toBe("A");
  });

  it("lets someone change their mind with a newer review", () => {
    const by = reviewsByEntry("pk", [note("1", "a", 1, rev(0, "verified")), note("2", "a", 2, rev(0, "disputed"))]);
    expect(by.get(0)).toHaveLength(1);
    expect(entryStatus(by.get(0)!)).toBe("disputed");
  });

  it("rejects malformed reviews", () => {
    expect(reviewOf(rev(-1, "verified"), { id: "a" })).toBeNull();
    expect(reviewOf(rev(0, "maybe"), { id: "a" })).toBeNull();
    expect(reviewOf({ ...rev(0, "verified"), check: "weird" }, { id: "a" })!.check).toBe("unchecked");
  });
});

describe("snapshotMetaOf", () => {
  it("reads the author from the Portal's createdBy, keeping anything already there", () => {
    expect(snapshotMetaOf({ id: "s", createdBy: { id: "u1", name: "Carol" } })).toMatchObject({ id: "s", authorId: "u1", authorName: "Carol" });
    expect(snapshotMetaOf({ id: "s", authorId: "u2", authorName: "Ben", createdBy: { id: "u1", name: "Carol" } })).toMatchObject({ authorId: "u2", authorName: "Ben" });
    expect(snapshotMetaOf({ createdBy: "u3" }).authorId).toBe("u3");
    expect(snapshotMetaOf(null).authorId).toBe("");
  });
});
