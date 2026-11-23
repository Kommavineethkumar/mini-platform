import { afterEach, describe, expect, it, vi } from "vitest";
import { crumbs, freshness, normEntry, normHits, normStatus, normTree, repoBody, statusLine, type RepoStatus } from "./knowledge";
import { fmtTime } from "./util";

const MIN = 60_000;
const NOW = 1_700_000_000_000;
const status = (over: Partial<RepoStatus> = {}): RepoStatus => ({ ...normStatus({ available: true, connected: true }), ...over });

describe("normTree", () => {
  it("drops entries without a path and falls back on unknown kind and share", () => {
    const t = normTree({
      connected: true,
      path: "org",
      folders: [],
      entries: [
        { title: "No path", kind: "note" },
        { path: "org/a.md", title: "A", kind: "mystery", share: "everyone" },
        { path: "org/b.md", title: "B", kind: "runbook", share: "client" },
      ],
      stamp: { commit: "abc", syncedAt: 5 },
    });
    expect(t.entries.map((e) => e.path)).toEqual(["org/a.md", "org/b.md"]);
    expect(t.entries[0]).toMatchObject({ kind: "note", share: "portal" });
    expect(t.entries[1]).toMatchObject({ kind: "runbook", share: "client" });
    expect(t.stamp).toEqual({ commit: "abc", syncedAt: 5 });
  });

  it("answers not connected for a bare body, null and a string", () => {
    for (const raw of [{ connected: false }, null, "oops"]) {
      expect(normTree(raw)).toMatchObject({ connected: false, folders: [], entries: [] });
    }
  });

  it("treats an unknown folder scope kind as no scope", () => {
    const t = normTree({ connected: true, folders: [{ path: "x", label: "X", scope: { kind: "galaxy", id: "1", name: "n" } }, { path: "workspaces/e", label: "E", scope: { kind: "workspace", id: "w", name: "Eng" }, canPropose: true }] });
    expect(t.folders[0]?.scope).toBeNull();
    expect(t.folders[1]).toMatchObject({ scope: { kind: "workspace", id: "w", name: "Eng" }, canPropose: true, canApprove: false, fault: false });
  });
});

describe("normEntry", () => {
  it("reads the entry from the body, and is null without text or path", () => {
    const e = normEntry({ entry: { path: "org/a.md", title: "A", text: "# A", commit: "c1" }, stamp: {} });
    expect(e).toMatchObject({ path: "org/a.md", text: "# A", commit: "c1" });
    expect(normEntry({ entry: { path: "org/a.md" } })).toBeNull();
    expect(normEntry({ entry: { text: "x" } })).toBeNull();
    expect(normEntry(null)).toBeNull();
  });
});

describe("normHits", () => {
  it("gives an empty answer when no repository is connected", () => {
    expect(normHits({ connected: false })).toEqual({ query: "", results: [], stamp: { commit: null, syncedAt: null } });
  });
  it("keeps the snippet of each hit", () => {
    const h = normHits({ query: "q", results: [{ path: "org/a.md", snippet: "…q…" }, { snippet: "no path" }] });
    expect(h.query).toBe("q");
    expect(h.results).toHaveLength(1);
    expect(h.results[0]?.snippet).toBe("…q…");
  });
});

describe("normStatus", () => {
  it("fills every field from an empty body", () => {
    expect(normStatus({})).toEqual({
      available: false, reason: null, connected: false, syncing: false, repo: null, indexedCommit: null, lastSyncAt: null, lastError: null,
      unreachableSince: null, counts: { entries: 0, folders: 0 }, skipped: [], skippedTotal: 0, faults: [], unattached: [],
    });
    expect(normStatus("x").available).toBe(false);
  });
});

describe("crumbs", () => {
  it("labels the root, known folders from the map and the rest from the segment", () => {
    const labels = { "workspaces/engineering": "Engineering", "workspaces/engineering/projects/billing-api": "Billing API" };
    const c = crumbs("workspaces/engineering/projects/billing-api", labels);
    expect(c.map((x) => x.label)).toEqual(["Knowledge", "Workspaces", "Engineering", "Projects", "Billing API"]);
    expect(c.map((x) => x.path)).toEqual(["", "workspaces", "workspaces/engineering", "workspaces/engineering/projects", "workspaces/engineering/projects/billing-api"]);
    expect(crumbs("", {})).toEqual([{ path: "", label: "Knowledge" }]);
  });
});

describe("freshness", () => {
  it("is never, current or stale around fifteen minutes", () => {
    expect(freshness({ commit: null, syncedAt: null }, NOW)).toBe("never");
    expect(freshness({ commit: "c", syncedAt: NOW - 14 * MIN }, NOW)).toBe("current");
    expect(freshness({ commit: "c", syncedAt: NOW - 16 * MIN }, NOW)).toBe("stale");
  });
});

describe("statusLine", () => {
  it("shows the server's reason when the feature is not available", () => {
    expect(statusLine(status({ available: false, reason: "Not enabled here." }), NOW)).toEqual({ text: "Not enabled here.", kind: "danger" });
  });
  it("says so when nothing is connected", () => {
    expect(statusLine(status({ connected: false }), NOW)).toEqual({ text: "No repository connected.", kind: "neutral" });
  });
  it("says syncing before anything else that follows", () => {
    expect(statusLine(status({ syncing: true, lastError: { at: NOW, message: "boom" } }), NOW)).toEqual({ text: "Syncing…", kind: "neutral" });
  });
  it("warns when the repository is unreachable, with the time", () => {
    const l = statusLine(status({ unreachableSince: NOW - MIN, lastError: { at: NOW, message: "boom" } }), NOW);
    expect(l.kind).toBe("warn");
    expect(l.text).toBe(`The repository has been unreachable since ${fmtTime(NOW - MIN)}. Showing what was last fetched.`);
  });
  it("shows an error newer than the last sync, or any error with no sync", () => {
    expect(statusLine(status({ lastSyncAt: NOW - 2 * MIN, lastError: { at: NOW - MIN, message: "bad credentials" } }), NOW)).toEqual({ text: "bad credentials", kind: "danger" });
    expect(statusLine(status({ lastSyncAt: null, lastError: { at: NOW, message: "no sync yet" } }), NOW)).toEqual({ text: "no sync yet", kind: "danger" });
  });
  it("ignores an error older than the last sync", () => {
    expect(statusLine(status({ lastSyncAt: NOW, lastError: { at: NOW - MIN, message: "old" } }), NOW).kind).toBe("ok");
  });
  it("counts faults and unattached folders together", () => {
    const l = statusLine(status({ lastSyncAt: NOW, faults: [{ folder: "a", message: "m" }], unattached: ["b", "c"] }), NOW);
    expect(l).toEqual({ text: "Synced, with 3 things to look at.", kind: "warn" });
    expect(statusLine(status({ lastSyncAt: NOW, unattached: ["b"] }), NOW).text).toBe("Synced, with 1 thing to look at.");
  });
  it("otherwise says up to date, with the time", () => {
    expect(statusLine(status({ lastSyncAt: NOW }), NOW)).toEqual({ text: `Up to date as of ${fmtTime(NOW)}.`, kind: "ok" });
  });
});

describe("repoBody", () => {
  const form = { url: "https://x/y.git", branch: "main", username: "u", auth: "token" as const, token: "", sshKey: "" };
  const had = (over: Partial<NonNullable<RepoStatus["repo"]>> = {}) => ({ url: "https://x/y.git", branch: "main", username: "u", auth: "token" as const, tokenSet: true, tokenHint: "…1234", sshKey: null, ...over });

  it("leaves the token out when empty and one is already set", () => {
    const b = repoBody(form, had());
    expect("token" in b).toBe(false);
    expect("sshKey" in b).toBe(false);
    expect(repoBody({ ...form, token: "ghp_new" }, had()).token).toBe("ghp_new");
  });
  it("clears the token when switching to an SSH key, and sends only the key", () => {
    const b = repoBody({ ...form, auth: "sshKey", token: "stale", sshKey: "KEY" }, had());
    expect(b.token).toBeNull();
    expect(b.sshKey).toBe("KEY");
  });
  it("sends no key and a null token for auth none", () => {
    const b = repoBody({ ...form, auth: "none", token: "stale", sshKey: "stale" }, had());
    expect(b.token).toBeNull();
    expect("sshKey" in b).toBe(false);
  });
  it("never sends both a token and an SSH key", () => {
    const b = repoBody({ ...form, token: "t", sshKey: "k" }, null);
    expect("sshKey" in b).toBe(false);
    expect(b.token).toBe("t");
  });
});

describe("entry paths", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("encodes each segment on its own and keeps the slashes", async () => {
    const calls: string[] = [];
    vi.resetModules();
    const win: Record<string, unknown> = { addEventListener() {}, removeEventListener() {} };
    win.parent = win;
    vi.stubGlobal("window", win);
    vi.stubGlobal("location", { search: "?host=http://127.0.0.1:7410/&token=tok_0123456789&account=acme&org=o_1&view=main" });
    vi.stubGlobal("document", { documentElement: { classList: { toggle() {} } } });
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ entry: null, stamp: {} }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const H = await import("./host");
    await H.boot();
    const P = await import("./portal");
    P.setAccount("acme");
    await P.knowledgeEntry("o", "org/a b/c#d.md");
    expect(calls.at(-1)).toMatch(/\/orgs\/o\/knowledge\/entries\/org\/a%20b\/c%23d\.md$/);
  });
});
