// Kept in Notes (`kept.items` v1, provider side): `portal.kept.list.v1` and `portal.kept.about.v1` list the organisation's
// knowledge documents for Notes. The access rule first: only the Notes app acting for the person, with no run behind it,
// gets anything; and only for the organisation, workspace and project of the call's own context, read through the person's
// own portal session (which applies the repository's ACCESS rules). Then shapes and limits as the spec has them (every
// reply through `meetsContract`), the way back into the Knowledge section, search, paging, and that nothing is written.
import { describe, expect, it } from "vitest";
import { parseKeptAbout, parseKeptList } from "@mini/sdk/kept";
import manifest from "../manifest.json";
import worker from "./worker";
import { KEPT_LIMITS, MAX_READS, entryParam, openEntry, pageKey, plain, readsDocuments, safeEntryPath } from "./kept";

function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what}`);
  return value;
}

const NOTES = { kind: "app", appId: "dev.mini.notes" };
const CONTEXT = { account: "acct_1", org: "acct_1/org_9", workspace: "acct_1/ws_1", project: "acct_1/prj_1" };
const T = 1_700_000_000_000;

const head = (path: string, title: string, o: Record<string, unknown> = {}) => ({ path, title, kind: "note", share: "client", state: "reviewed", pin: null, url: null, author: "Dana", updatedAt: T, ...o });
const folder = (path: string, scope: Record<string, unknown> | null = null) => ({ path, label: path.split("/").pop(), scope, canPropose: false, canApprove: false, fault: false });
const tree = (path: string, folders: unknown[], entries: unknown[]) => ({ path, folders, entries, stamp: { commit: "c1", syncedAt: T } });

/**
 * What the portal answers a member of org_9 who is in workspace ws_1 ("Engineering") and its project prj_1 ("Apollo").
 * Sales (ws_2) and the Zeus project (prj_2) are there too, readable by this person on the portal, but not where Notes is.
 */
function portal(): Record<string, unknown> {
  const t: Record<string, unknown> = {
    "": tree("", [folder("org", { kind: "org", id: "org_9", name: "Acme" }), folder("workspaces")], []),
    org: tree("org", [folder("org/policies")], [head("org/start-here.md", "Start here", { pin: "onboarding", updatedAt: T - 9_000 }), head("org/handbook.md", "Handbook", { updatedAt: T - 1_000 })]),
    "org/policies": tree("org/policies", [], [head("org/policies/travel.md", "Travel policy", { kind: "decision", updatedAt: T - 2_000 })]),
    workspaces: tree("workspaces", [folder("workspaces/eng", { kind: "workspace", id: "ws_1", name: "Engineering" }), folder("workspaces/sales", { kind: "workspace", id: "ws_2", name: "Sales" })], []),
    "workspaces/eng": tree("workspaces/eng", [folder("workspaces/eng/projects"), folder("workspaces/eng/runbooks"), folder("workspaces/eng/_captured")], [head("workspaces/eng/release.md", "How we release", { updatedAt: T - 3_000 })]),
    "workspaces/eng/runbooks": tree("workspaces/eng/runbooks", [], [head("workspaces/eng/runbooks/deploy.md", "Deploy", { kind: "runbook", updatedAt: T - 4_000 })]),
    "workspaces/eng/_captured": tree("workspaces/eng/_captured", [], [head("workspaces/eng/_captured/idea.md", "An idea", { state: "captured", share: "portal", updatedAt: T - 500 })]),
    "workspaces/eng/projects": tree("workspaces/eng/projects", [folder("workspaces/eng/projects/apollo", { kind: "project", id: "prj_1", name: "Apollo" }), folder("workspaces/eng/projects/zeus", { kind: "project", id: "prj_2", name: "Zeus" })], []),
    "workspaces/eng/projects/apollo": tree("workspaces/eng/projects/apollo", [], [
      head("workspaces/eng/projects/apollo/brief.md", "Apollo brief", { updatedAt: T - 5_000 }),
      head("workspaces/eng/projects/apollo/spec.md", "Spec link", { kind: "link", url: "https://docs.example.com/apollo/", updatedAt: T - 6_000 }),
    ]),
    "workspaces/eng/projects/zeus": tree("workspaces/eng/projects/zeus", [], [head("workspaces/eng/projects/zeus/plan.md", "Zeus plan")]),
    "workspaces/sales": tree("workspaces/sales", [], [head("workspaces/sales/pricing.md", "Pricing")]),
  };
  return Object.fromEntries(Object.entries(t).map(([p, body]) => [`orgs/org_9/knowledge/tree?path=${encodeURIComponent(p)}`, body]));
}

interface Call { cap: string; op: string; args: { account?: string; method?: string; path?: string; maxAgeMs?: number } }

/** A worker ctx whose `portal.api` answers from `table` (path -> body, or a number for a status); every call is recorded. */
function ctxOf(o: { actor?: unknown; task?: string; context?: Record<string, unknown>; table?: Record<string, unknown>; search?: unknown } = {}) {
  const table = o.table ?? portal();
  const calls: Call[] = [];
  const ctx = {
    actor: "actor" in o ? o.actor : NOTES,
    ...(o.task ? { task: o.task } : {}),
    context: o.context ?? CONTEXT,
    settings: {},
    log() {},
    async invoke() { throw new Error("the kept actions call no other action"); },
    async cap(cap: string, op: string, args: Call["args"]) {
      calls.push({ cap, op, args });
      if (cap !== "portal.api" || op !== "request" || args.method !== "GET") throw Object.assign(new Error(`unexpected ${cap}/${op} ${args.method}`), { code: "forbidden" });
      const path = args.path ?? "";
      const hit = path.startsWith("orgs/org_9/knowledge/search?") ? (o.search ?? { results: [] }) : table[path];
      if (typeof hit === "number") return { status: hit, body: { error: { message: "no" } } };
      return hit === undefined ? { status: 404, body: { error: { message: "Not found." } } } : { status: 200, body: structuredClone(hit) };
    },
  };
  return { ctx: ctx as never, calls };
}

/** Every reply must be what Notes' boundary parser accepts unchanged. */
function meetsContract<T>(kind: "list" | "about", raw: T): T {
  const json = JSON.parse(JSON.stringify(raw));
  expect(kind === "list" ? parseKeptList(json) : parseKeptAbout(json), `${kind} reply against @mini/sdk/kept`).toEqual(json);
  return raw;
}
const list = async (input: unknown, ctx: never) => meetsContract("list", await worker["portal.kept.list.v1"](input as never, ctx));
const about = async (input: unknown, ctx: never) => meetsContract("about", await worker["portal.kept.about.v1"](input as never, ctx));
const paths = (calls: Call[]) => calls.map((c) => decodeURIComponent(c.args.path ?? ""));

describe("who may read documents", () => {
  it("only the Notes app itself, with no run attached", () => {
    expect(readsDocuments(NOTES, undefined)).toBe(true);
    expect(readsDocuments(NOTES, "")).toBe(true);
    expect(readsDocuments(NOTES, "run_1")).toBe(false);
    for (const actor of [{ kind: "agent", appId: "dev.mini.notes" }, { kind: "external" }, { kind: "user" }, { kind: "person" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "app", appId: "dev.mini.browser" }, { kind: "app", appId: "dev.mini.portal" }, { kind: "app" }, undefined])
      expect(readsDocuments(actor as never, undefined), JSON.stringify(actor)).toBe(false);
  });

  it("every other caller hears that the Portal keeps nothing here, and the portal is never asked", async () => {
    const callers = [
      { actor: { kind: "agent", agentId: "a1" } },
      { actor: { kind: "external", clientId: "cli" } },
      { actor: { kind: "user" } },
      { actor: { kind: "app", appId: "dev.mini.browser" } },
      { actor: { kind: "app", appId: "dev.mini.agent" } },
      { actor: NOTES, task: "run_7" },
    ];
    for (const c of callers) {
      const f = ctxOf(c);
      expect(await list({}, f.ctx), JSON.stringify(c)).toEqual({ sources: [], items: [], total: 0 });
      expect(await list({ query: "release" }, f.ctx)).toEqual({ sources: [], items: [], total: 0 });
      expect(await about({ subject: { kind: "page", url: "https://docs.example.com/apollo" } }, f.ctx)).toEqual({ sections: [] });
      expect(f.calls, JSON.stringify(c)).toEqual([]);
    }
  });
});

describe("portal.kept.list.v1", () => {
  it("lists the org's, the workspace's and the project's documents, each in its own source, pinned then newest", async () => {
    const f = ctxOf();
    const out = await list({}, f.ctx);
    expect(out.sources).toEqual([
      { id: "org", label: "Org documents", icon: "org", count: 3 },
      { id: "team", label: "Team documents", icon: "layers", count: 3 },
      { id: "project", label: "Project documents", icon: "folder", count: 2 },
    ]);
    expect(out.items.map((i) => i.title)).toEqual(["Start here", "An idea", "Handbook", "Travel policy", "How we release", "Deploy", "Apollo brief", "Spec link"]);
    expect(out.total).toBe(8);
    expect(out.items[0]).toEqual({ id: "org/start-here.md", source: "org", title: "Start here", badge: "Note", scope: "Acme", updatedAt: T - 9_000, pinned: true, open: { view: "main", params: { section: "knowledge", entry: "org/start-here.md" } } });
    expect(out.items.find((i) => i.title === "An idea")).toMatchObject({ source: "team", badge: "Captured, not reviewed", scope: "Engineering" });
    expect(out.items.find((i) => i.title === "Deploy")).toMatchObject({ badge: "Runbook", scope: "Engineering" });
    expect(out.items.find((i) => i.title === "Apollo brief")).toMatchObject({ source: "project", scope: "Apollo" });
    // Heads only: no entry text is read, so a list has no snippet.
    expect(out.items.some((i) => "snippet" in i)).toBe(false);
  });

  it("reads only with GET through portal.api, for the context's account and org, and never an entry's text", async () => {
    const f = ctxOf();
    await list({}, f.ctx);
    expect(f.calls.every((c) => c.cap === "portal.api" && c.op === "request" && c.args.method === "GET" && c.args.account === "acct_1")).toBe(true);
    // The organisation's pages are listed beside them (orgPages.ts): their heads, once, and never one page's text.
    expect(paths(f.calls).filter((p) => !p.startsWith("orgs/org_9/knowledge/tree?path="))).toEqual(["orgs/org_9/snapshots?kind=page&limit=100"]);
    expect(paths(f.calls).some((p) => p.includes("/entries/"))).toBe(false);
    // Each read may be answered from the host's short memory of the same question (portal-kept-PK1), never older than 20 s.
    expect(f.calls.every((c) => c.args.maxAgeMs === 20_000)).toBe(true);
  });

  it("never asks about another workspace or another project, and keeps the workspace's projects out of its own documents", async () => {
    const f = ctxOf();
    const out = await list({}, f.ctx);
    const asked = paths(f.calls).map((p) => p.slice("orgs/org_9/knowledge/tree?path=".length));
    expect(asked).not.toContain("workspaces/sales");
    expect(asked).not.toContain("workspaces/eng/projects/zeus");
    expect(out.items.map((i) => i.title)).not.toContain("Zeus plan");
    expect(out.items.map((i) => i.title)).not.toContain("Pricing");
    expect(out.items.filter((i) => i.source === "team").every((i) => !String(i.open.params?.entry).includes("/projects/"))).toBe(true);
  });

  it("wrong project: a context in another project lists that project's folder only, never this one's", async () => {
    const zeus = await list({}, ctxOf({ context: { ...CONTEXT, project: "acct_1/prj_2" } }).ctx);
    expect(zeus.items.filter((i) => i.source === "project").map((i) => i.title)).toEqual(["Zeus plan"]);
    const none = ctxOf({ context: { ...CONTEXT, project: "acct_1/prj_404" } });
    const out = await list({}, none.ctx);
    expect(out.sources.find((s) => s.id === "project")).toEqual({ id: "project", label: "Project documents", icon: "folder", count: 0 });
    expect(out.items.some((i) => i.source === "project")).toBe(false);
  });

  it("no project in the context: no project source; no workspace either: only the org's", async () => {
    const ws = await list({}, ctxOf({ context: { account: "acct_1", org: "acct_1/org_9", workspace: "acct_1/ws_1" } }).ctx);
    expect(ws.sources.map((s) => s.id)).toEqual(["org", "team"]);
    const wrongWs = ctxOf({ context: { ...CONTEXT, workspace: "acct_1/ws_404" } });
    const out = await list({}, wrongWs.ctx);
    expect(out.items.every((i) => i.source === "org")).toBe(true);
    // The project is only looked for inside the context's own workspace.
    expect(paths(wrongWs.calls).some((p) => p.includes("/projects"))).toBe(false);
  });

  it("wrong org: an org the person is not in answers nothing; an answer naming another org is not trusted", async () => {
    const other = ctxOf({ context: { ...CONTEXT, org: "acct_1/org_other" } });
    expect(await list({}, other.ctx)).toEqual({ sources: [], items: [], total: 0 });
    expect(paths(other.calls).sort()).toEqual(["orgs/org_other/knowledge/tree?path=", "orgs/org_other/snapshots?kind=page&limit=100"]);
    const table = portal();
    table["orgs/org_9/knowledge/tree?path="] = tree("", [folder("org", { kind: "org", id: "org_1", name: "Elsewhere" }), folder("workspaces")], []);
    const spoofed = await list({}, ctxOf({ table }).ctx);
    expect(spoofed.items.some((i) => i.source === "org")).toBe(false);
  });

  it("role without access: folders the portal closes to this person give no rows, and a removed member gets nothing", async () => {
    // A guest: the portal shows no org folder and answers the project folder with no entries (ACCESS closed to them).
    const table = portal();
    table["orgs/org_9/knowledge/tree?path="] = tree("", [folder("workspaces")], []);
    table[`orgs/org_9/knowledge/tree?path=${encodeURIComponent("workspaces/eng/projects/apollo")}`] = tree("workspaces/eng/projects/apollo", [], []);
    const guest = await list({}, ctxOf({ table }).ctx);
    expect(guest.items.some((i) => i.source === "org" || i.source === "project")).toBe(false);
    expect(guest.sources.find((s) => s.id === "org")?.count).toBe(0);
    // Offboarded: every read route is 404.
    const gone = await list({}, ctxOf({ table: {} }).ctx);
    expect(gone).toEqual({ sources: [], items: [], total: 0 });
    // A 403 on one folder drops that folder only.
    const t2 = portal();
    t2[`orgs/org_9/knowledge/tree?path=${encodeURIComponent("org/policies")}`] = 403;
    expect((await list({}, ctxOf({ table: t2 }).ctx)).items.map((i) => i.title)).not.toContain("Travel policy");
  });

  it("a local workspace, no account or no organisation: nothing, and the portal is not asked", async () => {
    for (const context of [{ workspace: "local:one" }, { account: "acct_1", workspace: "local:x", org: "acct_1/org_9" }, { account: "acct_1", workspace: "acct_1/ws_1" }]) {
      const f = ctxOf({ context });
      expect(await list({}, f.ctx)).toEqual({ sources: [], items: [], total: 0 });
      expect(f.calls).toEqual([]);
    }
  });

  it("no repository connected: nothing", async () => {
    const f = ctxOf({ table: { "orgs/org_9/knowledge/tree?path=": { connected: false } } });
    expect(await list({}, f.ctx)).toEqual({ sources: [], items: [], total: 0 });
  });

  it("a portal failure is a failure, not an empty shelf", async () => {
    await expect(worker["portal.kept.list.v1"]({}, ctxOf({ table: { "orgs/org_9/knowledge/tree?path=": 500 } }).ctx)).rejects.toThrow();
  });

  it("filters by source, pages with a cursor and checks its input", async () => {
    const f = ctxOf();
    const team = await list({ source: "team" }, f.ctx);
    expect(team.items.map((i) => i.source)).toEqual(["team", "team", "team"]);
    expect(team.sources).toHaveLength(3);
    const p1 = await list({ limit: 3 }, f.ctx);
    expect(p1.items).toHaveLength(3);
    expect(p1.nextCursor).toBe("3");
    const p2 = await list({ limit: 3, cursor: p1.nextCursor }, f.ctx);
    expect(p2.items[0]?.title).toBe("Travel policy");
    const last = await list({ limit: 3, cursor: "6" }, f.ctx);
    expect(last.items).toHaveLength(2);
    expect(last.nextCursor).toBeUndefined();
    for (const bad of [{ limit: 0 }, { limit: 101 }, { limit: 2.5 }, { cursor: "abc" }, { cursor: "0" }, { source: 3 }, { query: {} }])
      await expect(worker["portal.kept.list.v1"](bad as never, f.ctx), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("a query uses the portal's own search, keeps hits from where Notes is, with their snippets", async () => {
    const search = { query: "release", results: [
      { ...head("workspaces/eng/release.md", "How we release"), snippet: "# How we release\n  ## Trains\nWe cut a release train every #1 Tuesday." },
      { ...head("workspaces/sales/pricing.md", "Pricing"), snippet: "release pricing" },
      { ...head("workspaces/eng/projects/zeus/plan.md", "Zeus plan"), snippet: "release Zeus" },
      { ...head("org/handbook.md", "Handbook"), snippet: "token = ghp_abcdefghijklmnopqrstuvwxyz0123" },
      { ...head("workspaces/eng/projects/apollo/brief.md", "Apollo brief"), snippet: `release ${"x".repeat(400)}` },
    ] };
    const f = ctxOf({ search });
    const out = await list({ query: "  release " }, f.ctx);
    expect(out.items.map((i) => [i.title, i.source])).toEqual([["How we release", "team"], ["Handbook", "org"], ["Apollo brief", "project"]]);
    expect(out.items[0]?.snippet).toBe("How we release Trains We cut a release train every #1 Tuesday.");
    expect(must(out.items[1], "the second row").snippet).toBeUndefined();
    expect(out.items[2]?.snippet?.length).toBe(KEPT_LIMITS.snippet);
    expect(paths(f.calls)).toContain("orgs/org_9/knowledge/search?q=release&limit=50");
    // Counts in sources stay those of the whole shelf.
    expect(out.sources.map((s) => s.count)).toEqual([3, 3, 2]);
  });

  it("hostile or odd heads: plain one-line titles, credential-looking titles replaced by the file name, unsafe paths dropped", async () => {
    const table = portal();
    table["orgs/org_9/knowledge/tree?path=org"] = tree("org", [], [
      head("org/a.md", "<b>Bold</b>\n\u202eevil\u0000 title"),
      head("org/keys.md", "AKIAABCDEFGHIJKLMNOP"),
      head("org/../escape.md", "Escape"),
      head("/abs.md", "Absolute"),
      head("elsewhere/x.md", "Not under org"),
      head(`org/${"d/".repeat(70)}deep.md`, "Deep"),
      head("org/huge.md", "x".repeat(500), { updatedAt: "soon", kind: "weird" }),
    ]);
    const out = await list({ source: "org" }, ctxOf({ table }).ctx);
    const titles = out.items.map((i) => i.title);
    expect(titles).toContain("<b>Bold</b> evil title");
    expect(titles).toContain("keys");
    expect(titles).not.toContain("Escape");
    expect(titles).not.toContain("Absolute");
    expect(titles).not.toContain("Not under org");
    const deep = must(out.items.find((i) => i.title === "Deep"), "the deep row");
    expect(deep.id).toMatch(/^k-[0-9a-f]{16}$/);
    expect(deep.open.params?.entry).toBe(`org/${"d/".repeat(70)}deep.md`);
    const huge = must(out.items.find((i) => i.title.startsWith("xxx")), "the long row");
    expect(huge.title.length).toBe(KEPT_LIMITS.title);
    expect(huge.badge).toBe("Note");
    expect(huge.updatedAt).toBeUndefined();
  });

  it("stops reading after a bounded number of folders", async () => {
    const table = portal();
    // A chain of nested folders far deeper than the read budget.
    let at = "org";
    for (let i = 0; i < 80; i++) {
      const next = `${at}/f${i}`;
      table[`orgs/org_9/knowledge/tree?path=${encodeURIComponent(at)}`] = tree(at, [folder(next)], [head(`${at}/e${i}.md`, `Entry ${i}`)]);
      at = next;
    }
    const f = ctxOf({ table });
    await list({}, f.ctx);
    expect(f.calls.length).toBeLessThanOrEqual(MAX_READS + 4);
  });
});

describe("portal.kept.about.v1", () => {
  it("a page: the link documents that point to it, where Notes is", async () => {
    const f = ctxOf();
    const out = await about({ subject: { kind: "page", url: "https://Docs.Example.com/apollo#top", title: "Apollo" } }, f.ctx);
    expect(out.sections).toHaveLength(1);
    expect(out.sections[0]).toMatchObject({ id: "links", label: "Documents that link to this page", total: 1 });
    expect(out.sections[0]?.items[0]).toMatchObject({ title: "Spec link", source: "project", badge: "Link", open: { view: "main", params: { section: "knowledge", entry: "workspaces/eng/projects/apollo/spec.md" } } });
  });

  it("another page, a document, a chat or nonsense: no sections", async () => {
    const f = ctxOf();
    for (const subject of [{ kind: "page", url: "https://docs.example.com/other" }, { kind: "document", path: "org/handbook.md" }, { kind: "chat", chatId: "c1" }, { kind: "page", url: "javascript:alert(1)" }, null, "x"])
      expect(await about({ subject }, f.ctx), JSON.stringify(subject)).toEqual({ sections: [] });
    expect(await about({}, f.ctx)).toEqual({ sections: [] });
  });

  it("respects limit and checks it", async () => {
    const table = portal();
    table[`orgs/org_9/knowledge/tree?path=${encodeURIComponent("workspaces/eng/runbooks")}`] = tree("workspaces/eng/runbooks", [], [1, 2, 3].map((n) => head(`workspaces/eng/runbooks/l${n}.md`, `Link ${n}`, { kind: "link", url: "https://docs.example.com/apollo", updatedAt: T - n })));
    const out = await about({ subject: { kind: "page", url: "https://docs.example.com/apollo" }, limit: 2 }, ctxOf({ table }).ctx);
    expect(out.sections[0]?.total).toBe(4);
    expect(out.sections[0]?.items.map((i) => i.title)).toEqual(["Link 1", "Link 2"]);
    await expect(worker["portal.kept.about.v1"]({ subject: { kind: "page", url: "https://x.example" }, limit: 51 } as never, ctxOf().ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("helpers", () => {
  it("safeEntryPath and entryParam take only relative, clean entry paths for the Knowledge section", () => {
    expect(safeEntryPath("org/a.md")).toBe("org/a.md");
    for (const bad of ["", "/org/a.md", "org/../a.md", "org//a.md", "org/./a.md", "org\\a.md", "org/a\u0000.md", 5, null, "x".repeat(901)]) expect(safeEntryPath(bad), String(bad)).toBeNull();
    expect(entryParam({ section: "knowledge", entry: "org/a.md" })).toBe("org/a.md");
    expect(entryParam({ section: "home", entry: "org/a.md" })).toBeUndefined();
    expect(entryParam({ section: "knowledge", entry: "../x" })).toBeUndefined();
    expect(entryParam(null)).toBeUndefined();
  });
  it("openEntry stays within 1 KB of params", () => {
    expect(openEntry("org/a.md")).toEqual({ view: "main", params: { section: "knowledge", entry: "org/a.md" } });
    expect(openEntry(`org/${"é".repeat(600)}`)).toBeNull();
  });
  it("pageKey compares pages as Notes does: case of scheme and host, default port, trailing slash and fragment do not count", () => {
    expect(pageKey("HTTPS://Docs.Example.com:443/a/#x")).toBe(pageKey("https://docs.example.com/a"));
    expect(pageKey("https://docs.example.com/a?b=1")).not.toBe(pageKey("https://docs.example.com/a"));
    expect(pageKey("https://user@evil.example/")).toBeNull();
    expect(pageKey("ftp://x")).toBeNull();
  });
  it("plain folds text to one line and cuts with an ellipsis", () => {
    expect(plain("a\n\tb", 10)).toBe("a b");
    expect(plain("x".repeat(20), 10)).toBe(`${"x".repeat(9)}…`);
    expect(plain(5, 10)).toBe("");
  });
});

describe("manifest", () => {
  it("declares both actions as read-only worker actions and provides kept.items 1.0.0 with list and about", () => {
    for (const id of ["portal.kept.list.v1", "portal.kept.about.v1"]) expect(manifest.actions.find((a) => a.id === id), id).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect((manifest as { provides?: unknown }).provides).toEqual([{ id: "kept.items", version: "1.0.0", features: ["list", "about"] }, { id: "dates.items", version: "1.0.0" }]);
  });
});
