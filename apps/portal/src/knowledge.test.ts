import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canSave, crumbs, entryFolderLabel, shouldPoll, entryTags, entryUrlPath, freshness, mergeLabels, normEntry, normHits, normStatus, normTree, parentPath, repoBody, repoForm, safeLink, searchTerm, staleNote, statusLine,
  ACCESS_NOTE, refreshedLine, treeChanges,
  type RepoStatus,
} from "./knowledge";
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

  it("reads the server's connected answer, which has no connected key, as connected", () => {
    const t = normTree({
      path: "",
      folders: [{ path: "org", label: "Organisation", scope: { kind: "org", id: "o_1", name: "Acme" }, canPropose: false, canApprove: false, fault: false }],
      entries: [],
      stamp: { commit: "abc", syncedAt: 5 },
    });
    expect(t.connected).toBe(true);
    expect(t.folders.map((f) => f.path)).toEqual(["org"]);
  });

  it("answers not connected when told so, and for null, a string, a number and an array", () => {
    for (const raw of [{ connected: false }, null, "oops", 7, []]) {
      expect(normTree(raw)).toMatchObject({ connected: false, folders: [], entries: [] });
    }
  });

  it("treats an unknown folder scope kind as no scope", () => {
    const t = normTree({ folders: [{ path: "x", label: "X", scope: { kind: "galaxy", id: "1", name: "n" } }, { path: "workspaces/e", label: "E", scope: { kind: "workspace", id: "w", name: "Eng" }, canPropose: true }] });
    expect(t.folders[0]?.scope).toBeNull();
    expect(t.folders[1]).toMatchObject({ scope: { kind: "workspace", id: "w", name: "Eng" }, canPropose: true, canApprove: false, fault: false });
  });
});

describe("normTree folders", () => {
  it("keeps every field of a full folder", () => {
    const t = normTree({ folders: [{ path: "workspaces/eng/projects/api", label: "Billing API", scope: { kind: "project", id: "p_1", name: "Billing" }, canPropose: true, canApprove: true, fault: true }] });
    expect(t.folders).toEqual([{ path: "workspaces/eng/projects/api", label: "Billing API", scope: { kind: "project", id: "p_1", name: "Billing" }, canPropose: true, canApprove: true, fault: true }]);
  });
  it("labels a folder with no label by its last path segment", () => {
    expect(normTree({ folders: [{ path: "workspaces/eng" }, { path: "org", label: "" }] }).folders.map((f) => f.label)).toEqual(["eng", "org"]);
  });
  it("drops a folder with no path", () => {
    expect(normTree({ folders: [{ label: "Orphan" }, { path: "org" }, "junk", null] }).folders.map((f) => f.path)).toEqual(["org"]);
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

  it("reads every field of a full answer", () => {
    const s = normStatus({
      available: true,
      reason: "r",
      connected: true,
      syncing: true,
      repo: { url: "https://h/r.git", branch: "dev", username: "bob", auth: "ssh", tokenSet: true, tokenHint: "…9f", sshKey: "ssh-ed25519 AAA" },
      indexedCommit: "c0ffee",
      lastSyncAt: 1111,
      lastError: { at: 2222, message: "denied" },
      unreachableSince: 3333,
      counts: { entries: 7, folders: 4 },
      skipped: [{ path: "big.md", reason: "too_large" }],
      skippedTotal: 9,
      faults: [{ folder: "workspaces/x", message: "two owners" }],
      unattached: ["workspaces/y", "workspaces/z"],
    });
    expect(s).toEqual({
      available: true,
      reason: "r",
      connected: true,
      syncing: true,
      repo: { url: "https://h/r.git", branch: "dev", username: "bob", auth: "sshKey", tokenSet: true, tokenHint: "…9f", sshKey: "ssh-ed25519 AAA" },
      indexedCommit: "c0ffee",
      lastSyncAt: 1111,
      lastError: { at: 2222, message: "denied" },
      unreachableSince: 3333,
      counts: { entries: 7, folders: 4 },
      skipped: [{ path: "big.md", reason: "too_large" }],
      skippedTotal: 9,
      faults: [{ folder: "workspaces/x", message: "two owners" }],
      unattached: ["workspaces/y", "workspaces/z"],
    });
  });
  it("reads each auth value the server sends, ssh as the form's sshKey, and turns an unknown one into none", () => {
    expect(normStatus({ repo: { auth: "token" } }).repo?.auth).toBe("token");
    expect(normStatus({ repo: { auth: "ssh" } }).repo?.auth).toBe("sshKey");
    expect(normStatus({ repo: { auth: "none" } }).repo?.auth).toBe("none");
    expect(normStatus({ repo: { auth: "kerberos" } }).repo?.auth).toBe("none");
  });
  it("treats an array as no repo and no error", () => {
    expect(normStatus({ repo: [], lastError: [] })).toMatchObject({ repo: null, lastError: null });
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
  // Each fixture also satisfies every later branch, so moving a branch down changes the result.
  const all = {
    available: true, connected: true, syncing: true, unreachableSince: NOW - MIN, lastSyncAt: NOW - 2 * MIN,
    lastError: { at: NOW, message: "boom" }, faults: [{ folder: "a", message: "m" }], unattached: ["b"],
  };
  it("shows the server's reason when the feature is not available", () => {
    expect(statusLine(status({ ...all, available: false, connected: false, reason: "Not enabled here." }), NOW)).toEqual({ text: "Not enabled here.", kind: "danger" });
  });
  it("says so when nothing is connected", () => {
    expect(statusLine(status({ ...all, connected: false }), NOW)).toEqual({ text: "No repository connected.", kind: "neutral" });
  });
  it("says syncing before the unreachable, error and fault lines", () => {
    expect(statusLine(status(all), NOW)).toEqual({ text: "Syncing…", kind: "neutral" });
  });
  it("warns when the repository is unreachable, with the time, before the error line", () => {
    const l = statusLine(status({ ...all, syncing: false }), NOW);
    expect(l.kind).toBe("warn");
    expect(l.text).toBe(`The repository has been unreachable since ${fmtTime(NOW - MIN)}. Showing what was last fetched.`);
  });
  it("shows an error newer than the last sync before the fault count", () => {
    expect(statusLine(status({ ...all, syncing: false, unreachableSince: null }), NOW)).toEqual({ text: "boom", kind: "danger" });
  });
  it("shows an error when there has been no sync at all", () => {
    expect(statusLine(status({ ...all, syncing: false, unreachableSince: null, lastSyncAt: null }), NOW)).toEqual({ text: "boom", kind: "danger" });
  });
  it("ignores an error older than the last sync", () => {
    const l = statusLine(status({ ...all, syncing: false, unreachableSince: null, lastSyncAt: NOW + MIN, faults: [], unattached: [] }), NOW);
    expect(l).toEqual({ text: `Last recorded sync ${fmtTime(NOW + MIN)}.`, kind: "ok" });
  });
  it("says the sync failed when the error has no message", () => {
    for (const message of ["", "   "]) {
      expect(statusLine(status({ ...all, syncing: false, unreachableSince: null, lastError: { at: NOW, message } }), NOW)).toEqual({ text: "The last sync failed.", kind: "danger" });
    }
  });
  it("counts faults and unattached folders together", () => {
    const l = statusLine(status({ lastSyncAt: NOW, faults: [{ folder: "a", message: "m" }], unattached: ["b", "c"] }), NOW);
    expect(l).toEqual({ text: "Synced, with 3 things to look at.", kind: "warn" });
    expect(statusLine(status({ lastSyncAt: NOW, unattached: ["b"] }), NOW).text).toBe("Synced, with 1 thing to look at.");
    expect(statusLine(status({ lastSyncAt: NOW, faults: [{ folder: "a", message: "m" }] }), NOW).text).toBe("Synced, with 1 thing to look at.");
  });
  it("otherwise says when the last sync was recorded, without claiming a later check", () => {
    expect(statusLine(status({ lastSyncAt: NOW }), NOW)).toEqual({ text: `Last recorded sync ${fmtTime(NOW)}.`, kind: "ok" });
    // A scheduled sync that finds nothing new leaves `lastSyncAt` alone, so the line keeps the older time as it is.
    const old = NOW - 3 * 24 * 60 * MIN;
    expect(statusLine(status({ lastSyncAt: old }), NOW)).toEqual({ text: `Last recorded sync ${fmtTime(old)}.`, kind: "ok" });
  });
  it("shows that the first sync is pending when there is no sync time", () => {
    expect(statusLine(status({ lastSyncAt: null }), NOW)).toEqual({ text: "Waiting for the first sync.", kind: "neutral" });
  });
});

describe("repoBody", () => {
  const form = { url: "https://x/y.git", branch: "main", username: "u", auth: "token" as const, token: "", sshKey: "" };

  it("leaves the token out when empty and one is already set", () => {
    const b = repoBody(form);
    expect("token" in b).toBe(false);
    expect("sshKey" in b).toBe(false);
    expect(repoBody({ ...form, token: "ghp_new" }).token).toBe("ghp_new");
  });
  it("clears the token when switching to an SSH key, and sends only the key", () => {
    const b = repoBody({ ...form, auth: "sshKey", token: "stale", sshKey: "KEY" });
    expect(b.token).toBeNull();
    expect(b.sshKey).toBe("KEY");
  });
  it("sends no key and a null token for auth none", () => {
    const b = repoBody({ ...form, auth: "none", token: "stale", sshKey: "stale" });
    expect(b.token).toBeNull();
    expect("sshKey" in b).toBe(false);
  });
  it("leaves the key out and clears the token for auth sshKey with an empty key field", () => {
    const b = repoBody({ ...form, auth: "sshKey", sshKey: "" });
    expect("sshKey" in b).toBe(false);
    expect(b.token).toBeNull();
  });
  it("leaves a blank branch or username out so the server can default them", () => {
    for (const blank of ["", "   "]) {
      const b = repoBody({ ...form, branch: blank, username: blank });
      expect("branch" in b).toBe(false);
      expect("username" in b).toBe(false);
    }
  });
  it("trims url, branch and username", () => {
    expect(repoBody({ ...form, url: "  https://x/y.git ", branch: " dev ", username: " bob " })).toMatchObject({ url: "https://x/y.git", branch: "dev", username: "bob" });
  });
  it("never sends the sign-in kind: the server works it out", () => {
    for (const auth of ["token", "sshKey", "none"] as const) expect("auth" in repoBody({ ...form, auth, sshKey: "k" })).toBe(false);
  });
  it("never sends both a token and an SSH key", () => {
    const b = repoBody({ ...form, token: "t", sshKey: "k" });
    expect("sshKey" in b).toBe(false);
    expect(b.token).toBe("t");
  });
});

describe("entryUrlPath", () => {
  it("drops empty, dot and dot-dot segments", () => {
    for (const p of ["/a//b/", "a/./b", "a/../b"]) expect(entryUrlPath(p)).toBe("a/b");
  });
  it("encodes each segment and keeps the slash", () => {
    expect(entryUrlPath("org/a b/c%d&e#f.md")).toBe("org/a%20b/c%25d%26e%23f.md");
  });
});

describe("requests", () => {
  afterEach(() => vi.unstubAllGlobals());
  const BASE = "http://127.0.0.1:7410/api/v1/portal/acme/orgs/o/knowledge";
  async function boot(): Promise<{ P: typeof import("./portal"); calls: string[] }> {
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
    return { P, calls };
  }

  it("encodes each entry path segment on its own and keeps the slashes", async () => {
    const { P, calls } = await boot();
    await P.knowledgeEntry("o", "org/a b/c#d.md");
    expect(calls.at(-1)).toBe(`${BASE}/entries/org/a%20b/c%23d.md`);
  }, 30_000); // the first to import the app, which takes seconds on a busy computer
  it("cannot be steered to another route by a dot or empty segment", async () => {
    const { P, calls } = await boot();
    await P.knowledgeEntry("o", "a/../b");
    expect(calls.at(-1)).toBe(`${BASE}/entries/a/b`);
    await P.knowledgeEntry("o", "/a//b/");
    expect(calls.at(-1)).toBe(`${BASE}/entries/a/b`);
  });
  it("sends the tree path as one encoded query value, and none when empty", async () => {
    const { P, calls } = await boot();
    await P.knowledgeTree("o", "org/a b&c%d");
    expect(calls.at(-1)).toBe(`${BASE}/tree?path=org%2Fa%20b%26c%25d`);
    await P.knowledgeTree("o", "");
    expect(calls.at(-1)).toBe(`${BASE}/tree`);
  });
  it("sends the search text as one encoded query value, and none when empty", async () => {
    const { P, calls } = await boot();
    await P.knowledgeSearch("o", "a/b c&d%");
    expect(calls.at(-1)).toBe(`${BASE}/search?q=a%2Fb%20c%26d%25`);
    await P.knowledgeSearch("o", "");
    expect(calls.at(-1)).toBe(`${BASE}/search`);
  });
});

describe("parentPath", () => {
  it("drops the last segment and answers the root for a top-level name", () => {
    expect(parentPath("workspaces/acme/runbook.md")).toBe("workspaces/acme");
    expect(parentPath("org/a.md")).toBe("org");
    expect(parentPath("org")).toBe("");
    expect(parentPath("")).toBe("");
    expect(parentPath("/org/a.md/")).toBe("org");
  });
});

describe("safeLink", () => {
  it("links only web addresses", () => {
    expect(safeLink("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeLink("  http://example.com ")).toBe("http://example.com");
    expect(safeLink("HTTPS://example.com")).toBe("HTTPS://example.com");
  });
  it("refuses everything else, including script and data addresses", () => {
    for (const u of ["javascript:alert(1)", "data:text/html,hi", "//example.com", "ftp://example.com", "example.com", "https://", "", "https://a b", " javascript:https://x"]) expect(safeLink(u)).toBeNull();
    expect(safeLink(null)).toBeNull();
  });
});

describe("searchTerm", () => {
  it("trims, and gives nothing to search for when empty or too long", () => {
    expect(searchTerm("  runbook ")).toBe("runbook");
    expect(searchTerm("   ")).toBeNull();
    expect(searchTerm("")).toBeNull();
    expect(searchTerm("a".repeat(200))).toBe("a".repeat(200));
    expect(searchTerm("a".repeat(201))).toBeNull();
  });
});

describe("mergeLabels", () => {
  it("adds the folders seen, keeps the earlier ones and does not change its input", () => {
    const before = { org: "Organisation" };
    const after = mergeLabels(before, [{ path: "workspaces/acme", label: "Acme" }, { path: "workspaces", label: "Workspaces" }]);
    expect(after).toEqual({ org: "Organisation", "workspaces/acme": "Acme", workspaces: "Workspaces" });
    expect(before).toEqual({ org: "Organisation" });
  });
  it("lets a later label win", () => {
    expect(mergeLabels({ org: "Old" }, [{ path: "org", label: "New" }])).toEqual({ org: "New" });
  });
});

describe("staleNote", () => {
  it("shows an older sync timestamp without inferring that the index is stale", () => {
    const at = NOW - 20 * MIN;
    expect(staleNote({ commit: "c", syncedAt: at }, NOW)).toBe(`Last recorded sync ${fmtTime(at)}.`);
    expect(staleNote({ commit: "c", syncedAt: NOW - 5 * MIN }, NOW)).toBeNull();
    expect(staleNote({ commit: null, syncedAt: null }, NOW)).toBeNull();
  });
});

describe("entryTags", () => {
  const head = { share: "client", state: "reviewed" } as const;
  it("names what a reader should know about an entry", () => {
    expect(entryTags(head)).toEqual([]);
    expect(entryTags({ ...head, share: "portal" })).toEqual(["Stays on the portal"]);
    expect(entryTags({ ...head, state: "captured" })).toEqual(["Captured, not reviewed"]);
    expect(entryTags({ share: "portal", state: "captured" })).toEqual(["Stays on the portal", "Captured, not reviewed"]);
  });
});

describe("repoForm", () => {
  it("starts empty with no stored repository", () => {
    expect(repoForm(null)).toEqual({ url: "", branch: "", username: "", auth: "token", token: "", sshKey: "" });
  });
  it("starts from the stored repository and never holds a token", () => {
    const repo = { url: "https://git.example/x.git", branch: "main", username: "bot", auth: "sshKey", tokenSet: true, tokenHint: "…abcd", sshKey: "id_ed25519" } as const;
    expect(repoForm(repo)).toEqual({ url: repo.url, branch: "main", username: "bot", auth: "sshKey", token: "", sshKey: "id_ed25519" });
    expect(repoForm({ ...repo, auth: "none", sshKey: null }).sshKey).toBe("");
  });
});

describe("canSave", () => {
  const form = { url: "https://git.example/x.git", branch: "", username: "", auth: "token", token: "", sshKey: "" } as const;
  it("needs an address and a portal that can reach git", () => {
    expect(canSave(form, true)).toBe(true);
    expect(canSave({ ...form, url: "   " }, true)).toBe(false);
    expect(canSave(form, false)).toBe(false);
  });
  it("needs a key file name when the sign-in is an SSH key", () => {
    expect(canSave({ ...form, auth: "sshKey", sshKey: "" }, true)).toBe(false);
    expect(canSave({ ...form, auth: "sshKey", sshKey: "  " }, true)).toBe(false);
    expect(canSave({ ...form, auth: "sshKey", sshKey: "id_ed25519" }, true)).toBe(true);
    expect(canSave({ ...form, auth: "none", sshKey: "" }, true)).toBe(true);
  });
});

describe("shouldPoll", () => {
  const on = { manage: true, syncing: true, failed: false, visible: true };
  it("polls only while all four conditions hold", () => {
    expect(shouldPoll(on)).toBe(true);
    expect(shouldPoll({ ...on, manage: false })).toBe(false);
    expect(shouldPoll({ ...on, syncing: false })).toBe(false);
    expect(shouldPoll({ ...on, failed: true })).toBe(false);
    expect(shouldPoll({ ...on, visible: false })).toBe(false);
  });
});

describe("entryFolderLabel", () => {
  it("names the folder of an entry from the labels, else by its path, else Knowledge", () => {
    expect(entryFolderLabel("workspaces/acme/a.md", { "workspaces/acme": "Acme" })).toBe("Acme");
    expect(entryFolderLabel("workspaces/acme/a.md", {})).toBe("workspaces/acme");
    expect(entryFolderLabel("a.md", {})).toBe("Knowledge");
  });
});

describe("treeChanges (PTL-10)", () => {
  const head = (path: string, updatedAt = 1, title = path) => ({ path, title, kind: "note" as const, share: "portal" as const, state: "reviewed" as const, pin: null, url: null, author: "", updatedAt });
  const tree = (entries: ReturnType<typeof head>[], path = "org", connected = true) => ({ connected, path, entries });
  it("counts added, removed and updated entries of the same folder", () => {
    const before = tree([head("org/a.md"), head("org/b.md"), head("org/c.md")]);
    const after = tree([head("org/a.md"), head("org/b.md", 2), head("org/c.md", 1, "Renamed"), head("org/d.md")]);
    expect(treeChanges(before, after)).toBe(3);
    expect(treeChanges(before, tree([head("org/a.md")]))).toBe(2);
    expect(treeChanges(before, before)).toBe(0);
  });
  it("says nothing across folders or while disconnected", () => {
    expect(treeChanges(tree([]), tree([], "workspaces/eng"))).toBeNull();
    expect(treeChanges(tree([], "org", false), tree([]))).toBeNull();
  });
  it("words the result and the access rule", () => {
    expect(refreshedLine(0)).toBe("Refreshed just now: nothing changed in this folder.");
    expect(refreshedLine(1)).toBe("Refreshed just now: 1 entry changed in this folder.");
    expect(refreshedLine(3)).toBe("Refreshed just now: 3 entries changed in this folder.");
    expect(ACCESS_NOTE).toContain("ACCESS files");
  });
});
