import { describe, expect, it } from "vitest";
import type { CatalogEntry, ContextsTree, SettingDef } from "@mini/types";
import type { InstallReview } from "../../api/client";
import { acceptedIds, agentAccess, buildSettings, entryByline, entryStatus, filterCatalog, grantUntil, initialValues, installedNote, installedStatus, installSource, matchesQuery, noticesOf, reviewLines, scopeFilterOptions, settingsChanged, sourceFrom } from "../library/logic";
import { validateFolderPath, validatePackagePath } from "../library/paths";
import { publishOutcome } from "../library/publish";

const tree: ContextsTree = {
  local: [{ id: "local:ws_1", name: "Planning" }],
  accounts: [{ id: "acct_1", portalUrl: "https://acme.test", user: { id: "u", email: "e", name: "n" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [] }] }] }],
  active: { workspace: "local:ws_1" },
};
const e = (o: Partial<CatalogEntry>): CatalogEntry => ({ packageId: "dev.mini.notes", version: "1.0.0", name: "Notes", publisher: "Mini", description: "Quick notes", category: "productivity", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o });

describe("catalog", () => {
  const list = [
    e({}),
    e({ packageId: "dev.acme.board", name: "Team board", publisher: "Acme", scopeKind: "org", scopeId: "org_1", source: "portal:acct_1", availability: "required", installed: true }),
    e({ packageId: "dev.acme.dash", name: "Dashboards", publisher: "Acme", scopeKind: "workspace", scopeId: "ws_1", source: "portal:acct_1", updateAvailable: true, installed: true }),
    e({ packageId: "dev.x.pg", name: "Postgres", publisher: "Community", source: "portal:acct_1", scopeKind: "public", description: "Query a database" }),
  ];
  it("maps sources to install requests", () => {
    expect(sourceFrom("local")).toBe("local");
    expect(sourceFrom("portal:acct_1")).toBe("acct_1");
    expect(installSource(list[1]!)).toEqual({ kind: "catalog", from: "acct_1", packageId: "dev.acme.board", version: "1.0.0" });
  });
  it("filters by scope", () => {
    expect(scopeFilterOptions(tree).map((o) => o.value)).toEqual(["all", "global", "org:org_1"]);
    expect(filterCatalog(list, { tab: "apps", scope: "global", query: "", tree }).map((x) => x.name)).toEqual(["Notes", "Postgres"]);
    expect(filterCatalog(list, { tab: "apps", scope: "org:org_1", query: "", tree }).map((x) => x.name)).toEqual(["Team board", "Dashboards"]);
    expect(filterCatalog(list, { tab: "apps", scope: "all", query: "", tree })).toHaveLength(4);
  });
  it("filters updates and search", () => {
    expect(filterCatalog(list, { tab: "updates", scope: "all", query: "", tree }).map((x) => x.name)).toEqual(["Dashboards"]);
    expect(filterCatalog(list, { tab: "apps", scope: "all", query: "database", tree }).map((x) => x.name)).toEqual(["Postgres"]);
    expect(matchesQuery({ name: "Notes" }, "  ")).toBe(true);
    expect(matchesQuery({ name: "Notes" }, "zzz")).toBe(false);
  });
  it("shows the right status and byline", () => {
    expect(entryStatus(list[1]!, tree)).toEqual({ kind: "progress", text: "Required by Acme" });
    expect(entryStatus(list[2]!, tree)?.text).toBe("Update available");
    expect(entryStatus(list[0]!, tree)).toBeUndefined();
    expect(entryStatus(e({ installed: true }), tree)?.text).toBe("Installed");
    const blocked = { version: "1.0.0", blockedAt: 5 };
    expect(entryStatus({ ...e({ installed: true, updateAvailable: true }), blocked }, tree)).toEqual({ kind: "danger", text: "Blocked" });
    expect(entryStatus({ ...e({ installed: false }), blocked }, tree)).toBeUndefined();
    expect(entryStatus({ ...e({ installed: true }), blocked: null }, tree)?.text).toBe("Installed");
    expect(entryByline(list[0]!, tree)).toBe("Made by Mini");
    expect(entryByline(list[1]!, tree)).toBe("Acme · org");
  });
  it("says an entry comes with Mini from its source, never from the publisher it declares", () => {
    expect(entryByline(e({ source: "portal:acct_1", publisher: "Mini", scopeKind: "public" }), tree)).toBe("Mini · portal");
    // An app a person shares says who shares it, not the kind of place it is in.
    expect(entryByline(e({ source: "portal:acct_1", publisher: "Asha", scopeKind: "workspace" }), tree)).toBe("Shared by Asha");
    expect(entryByline(e({ source: "portal:acct_1", publisher: "Asha", scopeKind: "project" }), tree)).toBe("Shared by Asha");
    expect(entryByline(e({ source: "local", publisher: "Whoever" }), tree)).toBe("Whoever · comes with Mini");
  });
  it("labels a host-version block separately from a reserved name", () => {
    const scope = { kind: "workspace", id: "ws" };
    const row = { id: "acme.demo", scope, enabled: false, source: "local", required: false, notices: [{ kind: "host_range", scope, keepSlot: true, message: "Needs a newer Mini" }] };
    expect(installedStatus(row as never)).toEqual({ kind: "warn", text: "Incompatible Mini version" });
    expect(installedStatus({ ...row, enabled: true, scope: { kind: "user" } } as never)).toEqual({ kind: "ok", text: "On" });
    expect(installedStatus({ ...row, notices: [{ ...row.notices[0], keepSlot: false }] } as never)).toEqual({ kind: "neutral", text: "Disabled" });
  });
  it("shows an install the host turned off for using a reserved name", () => {
    const row = { id: "dev.mini.island", enabled: false, source: "portal:acct_1", required: false, notices: [{ kind: "reserved_namespace", message: "Island was turned off." }] };
    expect(noticesOf(row as never)).toHaveLength(1);
    expect(installedStatus(row as never)).toEqual({ kind: "warn", text: "Turned off: reserved name" });
    expect(noticesOf({ id: "x", enabled: true } as never)).toEqual([]);
    expect(installedStatus({ id: "x", enabled: false, source: "local", required: false } as never).text).toBe("Disabled");
  });
  it("says when the installed copy was rolled back by the org's rollout, or its version was blocked (LIB-23)", () => {
    const app = { id: "dev.mini.notes", version: "0.9.2", source: "portal:acct_1", enabled: true } as never;
    const portal = e({ source: "portal:acct_1", installed: true, version: "0.9.2" });
    const rolled = { ...portal, rollout: { id: "r1", stage: "rolledBack", fromVersion: "0.9.2", toVersion: "1.0.0", rollBack: true } };
    expect(installedNote(app, rolled)).toEqual({ status: { kind: "warn", text: "Rolled back to 0.9.2" }, line: "Stopped. 1.0.0 was rolled back by your organisation. You can stay on 0.9.2 until an admin allows it." });
    // a stopped rollout leaves installs alone; a copy on another version was not rolled back; another source is another package
    expect(installedNote(app, { ...rolled, rollout: { ...rolled.rollout, stage: "stopped", rollBack: false } })).toBeUndefined();
    expect(installedNote({ ...(app as object), version: "1.0.0" } as never, rolled)).toBeUndefined();
    expect(installedNote(app, { ...rolled, source: "local" })).toBeUndefined();
    expect(installedNote(app, undefined)).toBeUndefined();
    // a block of the installed version comes first, and names no one
    const blocked = installedNote(app, { ...rolled, blocked: { version: "0.9.2", blockedAt: Date.UTC(2026, 11, 3) } })!;
    expect(blocked.status).toEqual({ kind: "danger", text: "Blocked" });
    expect(blocked.line).toMatch(/^0\.9\.2 was blocked by the portal operator on .+\. It keeps working, but can’t be reinstalled\. Ask your admin for the reason\.$/);
    expect(installedNote(app, { ...portal, blocked: { version: "1.0.0" } })).toBeUndefined();
  });
});

describe("install review", () => {
  const review: InstallReview = {
    reviewId: "rv_1", app: { id: "a", name: "A", version: "2", publisher: "P" }, scope: { kind: "user" },
    capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "net.fetch", autoGranted: false, reason: "sync" }, { id: "host.pty", autoGranted: false }],
  };
  it("marks new permissions on update", () => {
    const lines = reviewLines(review, { capabilities: [{ id: "storage.kv" }, { id: "net.fetch" }] });
    expect(lines.map((l) => l.isNew)).toEqual([false, false, true]);
    expect(reviewLines(review).every((l) => !l.isNew)).toBe(true);
  });
  it("confirms automatic permissions plus the ones left on", () => {
    const lines = reviewLines(review);
    expect(acceptedIds(lines)).toEqual(["storage.kv", "net.fetch", "host.pty"]);
    lines[1]!.accepted = false;
    expect(acceptedIds(lines)).toEqual(["storage.kv", "host.pty"]);
  });
});

describe("settings form", () => {
  const defs: SettingDef[] = [
    { key: "sort", type: "enum", title: "Sort", options: ["recent", "title"], default: "recent" },
    { key: "limit", type: "number", title: "Limit", default: 10 },
    { key: "name", type: "string", title: "Name" },
    { key: "auto", type: "boolean", title: "Auto" },
    { key: "token", type: "secret", title: "Token" },
  ];
  it("starts from saved values, then defaults; never prefills secrets", () => {
    const v = initialValues(defs, { limit: 25, token: "shh" });
    expect(v).toEqual({ sort: "recent", limit: "25", name: "", auto: false, token: "" });
  });
  it("builds a payload and validates numbers and enums", () => {
    const v = initialValues(defs, {});
    const ok = buildSettings(defs, { ...v, name: "x", limit: "3.5", auto: true, token: "abc" });
    expect(ok.errors).toEqual({});
    expect(ok.payload).toEqual({ sort: "recent", limit: 3.5, name: "x", auto: true, token: "abc" });
    const bad = buildSettings(defs, { ...v, limit: "ten", sort: "nope" });
    expect(bad.errors).toEqual({ limit: "Enter a number.", sort: "Pick one of the options." });
  });
  it("only sends a secret when typed, and empty numbers fall back to the default", () => {
    const v = initialValues(defs, {});
    const r = buildSettings(defs, { ...v, limit: "" });
    expect("token" in r.payload).toBe(false);
    expect(r.payload.limit).toBe(10);
  });
  it("detects changes", () => {
    const a = initialValues(defs, {});
    expect(settingsChanged(defs, a, { ...a })).toBe(false);
    expect(settingsChanged(defs, a, { ...a, name: "x" })).toBe(true);
  });
});

describe("misc library", () => {
  it("explains agent access by side effect", () => {
    expect(agentAccess("none").text).toBe("Allowed");
    expect(agentAccess("local").kind).toBe("warn");
    expect(agentAccess("destructive").kind).toBe("danger");
  });
  it("describes grant expiry", () => {
    expect(grantUntil(undefined)).toBe("Always");
    expect(grantUntil(1000, 2000)).toBe("Expired");
    expect(grantUntil(Date.now() + 60_000)).toMatch(/^Until \d{1,2}:\d\d(?:\s[AP]M)?$/);
  });
  it("validates paths", () => {
    expect(validatePackagePath("")).toMatch(/Enter/);
    expect(validatePackagePath("/tmp/a.zip")).toMatch(/minipkg/);
    expect(validatePackagePath("a.minipkg")).toMatch(/full path/);
    expect(validatePackagePath("/tmp/a.minipkg")).toBeUndefined();
    expect(validatePackagePath("~/a.MINIPKG")).toBeUndefined();
    expect(validateFolderPath("src")).toMatch(/full path/);
    expect(validateFolderPath("~/app")).toBeUndefined();
  });
  it("reads publish results", () => {
    expect(publishOutcome({ listing: { status: "pending" } }).status).toBe("pending");
    expect(publishOutcome({ status: "approved" }).status).toBe("approved");
    expect(publishOutcome({ status: "rejected", note: "no" }).text).toContain("no");
    expect(publishOutcome(null).status).toBe("unknown");
  });
});
