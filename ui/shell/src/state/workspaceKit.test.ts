// @vitest-environment happy-dom
// Workspace kits (state/workspaceKit.ts): exporting a saved recipe as a kit, planning what applying it does, and diffing versions.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { BROWSER_APP, captureLayout, type SavedLayout } from "./savedLayouts";
import { compareVersions, diffKits, exportKit, kitUrl, planKit, type KitBody, type KitEnv } from "./workspaceKit";

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const EDITOR = "dev.mini.editor";
const TERM = "dev.mini.terminal";
const AGENT = "dev.mini.agent";

// One person's real workspace: a PR in the Browser, a local file, a terminal with a command and a session, an agent with a token.
const PRIVATE = ["https://github.com/acme/app/pull/41", "/Users/me/src/app/main.rs", "cargo test --all", "ghp_abcdef0123456789", "conv_7f3e", "sess_99", "history", "~/notes", "C:\\Users\\me"];
const mine = (): ShellLayout => ({
  mode: 2, dockSpan: "all",
  items: [
    v("b", BROWSER_APP, "pane", { size: 2, params: { url: PRIVATE[0], tabId: "t1" } }),
    v("e", EDITOR, "pane", { size: 1, params: { path: PRIVATE[1], draft: { text: "x" } } }),
    v("t", TERM, "dock", { size: 240, params: { sessionId: PRIVATE[5], command: PRIVATE[2], history: [PRIVATE[6]] } }),
    v("a", AGENT, "sidebar-panel", { params: { conversationId: PRIVATE[4], token: PRIVATE[3] } }),
  ],
});
const recipe = (): SavedLayout => captureLayout(mine(), 3, { id: "R1", name: "PR review", kind: "recipe", pinned: false, now: 1 });
const leaks = (x: unknown) => { const s = JSON.stringify(x); return PRIVATE.filter((k) => s.includes(k.replace(/\\/g, "\\\\")) || s.includes(k)); };

const env = (installed: string[], hostVersion = "1.4.0"): KitEnv => ({
  maxCols: 3, canDock: () => true, available: (a) => installed.includes(a), reuse: () => undefined, makeId: (() => { let n = 0; return () => `n${++n}`; })(),
  hostVersion,
  installed: (a) => installed.includes(a) ? { name: a, views: [{ id: "main", title: "Main", slots: ["pane", "dock", "sidebar-panel"] }] } : undefined,
});
const ALL = [BROWSER_APP, EDITOR, TERM, AGENT];
const kitV1 = (): KitBody => exportKit({
  layout: recipe(), optionalApps: [AGENT], minVersion: "1.2.0",
  links: [{ title: "Team handbook", url: "https://handbook.acme.test/review" }, { title: "Board", url: "https://board.acme.test/q3", optional: true }],
  instructions: "Review small PRs first.",
}).kit!;

describe("exporting a kit", () => {
  it("serializes only apps, layout, links and instructions: no session, path, command, URL param or secret", () => {
    const x = exportKit({ layout: recipe(), optionalApps: [AGENT], links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }], instructions: "Review small PRs first." });
    expect(x.problems).toEqual([]);
    const wire = JSON.stringify(x.kit);
    expect(leaks(x.kit)).toEqual([]);
    expect(wire).not.toMatch(/params|sessionId|conversationId|token|command|history|\/Users\/|ghp_|github\.com/);
    expect(x.kit).toMatchObject({
      format: 1,
      apps: [{ appId: BROWSER_APP, required: true }, { appId: EDITOR, required: true }, { appId: TERM, required: true }, { appId: AGENT, required: false }],
      layout: { mode: 2, dock: { span: "all", appId: TERM, viewId: "main" }, sidePanel: { appId: AGENT, viewId: "main" } },
      links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }],
      instructions: "Review small PRs first.",
    });
    expect(Object.keys(x.kit!).sort()).toEqual(["apps", "format", "instructions", "layout", "links"]);
  });

  it("ignores everything on a tampered recipe except whitelisted fields", () => {
    const bad = { ...recipe(), panes: [{ col: 0, appId: BROWSER_APP, viewId: "main", params: { url: PRIVATE[0] } }, { col: 1, appId: PRIVATE[1], viewId: "main" }], token: PRIVATE[3] } as unknown as SavedLayout;
    const x = exportKit({ layout: bad });
    expect(leaks(x.kit)).toEqual([]);
    expect(x.kit!.layout.panes).toEqual([{ col: 0, appId: BROWSER_APP, viewId: "main" }]);
    expect(x.dropped.length).toBeGreaterThan(0);
  });

  it("refuses links that carry a credential, a query, a local file or a user name, and instructions that look private", () => {
    const x = exportKit({
      layout: recipe(),
      links: [
        { title: "ok", url: "https://handbook.acme.test/review" },
        { title: "token", url: "https://handbook.acme.test/x?token=abc" },
        { title: "login", url: "https://me:pw@handbook.acme.test/x" },
        { title: "file", url: "file:///etc/passwd" },
        { title: "js", url: "javascript:alert(1)" },
        { title: "key", url: "https://handbook.acme.test/sk-live-12345" },
      ],
      instructions: "Use my key ghp_abcdef0123456789 and open /Users/me/src",
    });
    expect(x.kit!.links).toEqual([{ title: "ok", url: "https://handbook.acme.test/review" }]);
    expect(x.kit!.instructions).toBeUndefined();
    expect(x.dropped.join(" ")).toMatch(/instructions/);
    expect(JSON.stringify(x.kit)).not.toMatch(/token|me:pw|passwd|javascript|ghp_|sk-live/);
  });

  it("leaves out instructions with a key of any of the common services or a sign-in in an address", () => {
    const mix = "a1B2c3D4e5F6g7H8".repeat(3), of = (instructions: string) => exportKit({ layout: recipe(), instructions });
    for (const said of [`github${"_pat_"}${mix}`, `gl${"pat-"}${mix}`, `AI${"za"}${mix.slice(0, 35)}`, `xo${"xp-"}${mix}`, `sk${"_live_"}${mix}`, `ey${"J"}${mix}.${mix}`, "Open postgres://app:sunshine@db.example/main"]) {
      expect(of(`Use ${said} here`).kit!.instructions, said).toBeUndefined();
    }
    for (const said of ["Password: ask Ada, and never write it down", "Open https://handbook.acme.test:8443/@ada first"]) expect(of(said).kit!.instructions).toBe(said);
  });

  it("reports why nothing can be exported", () => {
    expect(exportKit({ layout: { ...recipe(), panes: [], dock: undefined, sidePanel: undefined } }).problems[0]).toMatch(/no apps/);
    expect(exportKit({ layout: recipe(), minVersion: "new" }).problems[0]).toMatch(/minimum version/);
    expect(exportKit({ layout: recipe(), instructions: "x".repeat(9000) }).kit).toBeNull();
  });
});

describe("kit URLs and versions", () => {
  it("accepts a plain web address only", () => {
    expect(kitUrl("https://a.test/x#frag")).toBe("https://a.test/x");
    for (const bad of ["http://", "ftp://a.test", "https://u:p@a.test", "https://a.test/?q=1", "not a url", "javascript:1"]) expect(kitUrl(bad)).toBeNull();
  });
  it("compares dotted versions numerically", () => {
    expect(compareVersions("1.4.0", "1.10.0")).toBe(-1);
    expect(compareVersions("1.10", "1.9.9")).toBe(1);
    expect(compareVersions("1.2.0-beta.1", "1.2")).toBe(0);
  });
});

describe("planning a kit for a new workspace", () => {
  it("previews a ready plan: a fresh layout with the kit's apps, its first link in the Browser, its instructions", () => {
    const p = planKit(kitV1(), { workspace: " Review " }, env(ALL));
    expect(p).toMatchObject({ workspace: "Review", status: "ready", problems: [], missingRequired: [], missingOptional: [], incompatibleHost: false, url: "https://handbook.acme.test/review", instructions: "Review small PRs first." });
    expect(p.apps).toEqual(ALL);
    expect(p.layout.items.filter((i) => i.params !== undefined)).toEqual([expect.objectContaining({ appId: BROWSER_APP, params: { url: "https://handbook.acme.test/review" } })]);
    expect(leaks(p)).toEqual([]);
  });

  it("blocks when a required app is not installed, and says which", () => {
    const p = planKit(kitV1(), { workspace: "Review" }, env([BROWSER_APP, TERM, AGENT]));
    expect(p.status).toBe("blocked");
    expect(p.missingRequired).toEqual([EDITOR]);
    expect(p.problems.join(" ")).toContain(EDITOR);
  });

  it("leaves out an optional app that is not installed and still applies", () => {
    const p = planKit(kitV1(), { workspace: "Review" }, env([BROWSER_APP, EDITOR, TERM]));
    expect(p.status).toBe("ready");
    expect(p.missingOptional).toEqual([AGENT]);
    expect(p.apps).not.toContain(AGENT);
    expect(p.layout.items.some((i) => i.appId === AGENT)).toBe(false);
  });

  it("blocks on a host older than the kit needs", () => {
    const p = planKit(kitV1(), { workspace: "Review" }, env(ALL, "1.1.9"));
    expect(p).toMatchObject({ status: "blocked", incompatibleHost: true });
    expect(p.problems[0]).toMatch(/1\.2\.0.*1\.1\.9/);
    expect(planKit(kitV1(), { workspace: "Review" }, env(ALL, "1.2.0")).incompatibleHost).toBe(false);
  });

  it("honours an optional app, an optional link and the instructions the person declines; a required app cannot be declined", () => {
    const p = planKit(kitV1(), { workspace: "Review", declined: { apps: [AGENT], links: ["https://board.acme.test/q3"], instructions: true } }, env(ALL));
    expect(p).toMatchObject({ status: "ready", declinedApps: [AGENT], declinedLinks: ["https://board.acme.test/q3"], instructions: null, declinedInstructions: true });
    expect(p.apps).not.toContain(AGENT);
    expect(p.links.map((l) => l.url)).toEqual(["https://handbook.acme.test/review"]);
    const r = planKit(kitV1(), { workspace: "Review", declined: { apps: [EDITOR] } }, env(ALL));
    expect(r.status).toBe("blocked");
    expect(r.problems.join(" ")).toMatch(/required/);
    expect(r.declinedApps).toEqual([]);
  });

  it("needs a workspace name", () => {
    expect(planKit(kitV1(), { workspace: "  " }, env(ALL)).problems).toContain("Give the new workspace a name.");
  });

  it("never plans a command: a kit has no way to run anything", () => {
    const p = planKit(kitV1(), { workspace: "Review" }, env(ALL));
    expect(p).not.toHaveProperty("command");
    expect(JSON.stringify(p.layout)).not.toMatch(/command|cargo/);
  });
});

describe("diffing kit versions", () => {
  const v2 = (): KitBody => {
    const k = kitV1();
    return {
      ...k,
      host: { minVersion: "1.3.0" },
      apps: [...k.apps.filter((a) => a.appId !== AGENT), { appId: "dev.mini.notes", required: false }, { appId: AGENT, required: true }],
      layout: { ...k.layout, mode: 3, weights: [1, 1, 1] },
      links: [{ title: "Runbook", url: "https://runbook.acme.test/" }],
      instructions: "Review small PRs first. Page on-call for sev1.",
    };
  };

  it("lists what changes, line by line", () => {
    const d = diffKits(kitV1(), v2());
    expect(d.changed).toBe(true);
    expect(d.apps).toEqual({ added: ["dev.mini.notes"], removed: [], nowRequired: [AGENT], nowOptional: [] });
    expect(d.host).toEqual({ from: "1.2.0", to: "1.3.0" });
    expect(d.layout.changed).toBe(true);
    expect(d.links.added.map((l) => l.title)).toEqual(["Runbook"]);
    expect(d.links.removed.map((l) => l.title)).toEqual(["Team handbook", "Board"]);
    expect(d.instructions).toBe("changed");
    expect(d.summary.join("\n")).toMatch(/Adds dev\.mini\.notes[\s\S]*Layout changes[\s\S]*Runbook[\s\S]*instructions changed/);
  });

  it("is empty for the same kit, and treats an unknown previous version as all new", () => {
    expect(diffKits(kitV1(), kitV1())).toMatchObject({ changed: false, summary: [] });
    expect(diffKits(null, kitV1()).apps.added).toEqual(ALL);
  });
});
