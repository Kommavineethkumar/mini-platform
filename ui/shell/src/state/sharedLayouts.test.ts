// @vitest-environment happy-dom
// Shareable layouts on the shell side (state/sharedLayouts.ts) against an in-process stand-in for the Portal's existing routes:
// conversations and messages (a layout to one person, proposals to a team) and the Dashboard's app settings (team layouts).
// Two people take turns at the same Mini: Vinny (a workspace admin) and Rahul (a member).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeBundle, fits, revOf, type LayoutBundle } from "@mini/types/layoutBundle";
import { LAYOUT_EDIT_KEY, emptyStore } from "@mini/types/layoutEdit";

type Msg = { id: string; seq: number; from: string; subject?: string; body: string; at: number };
type Conv = { id: string; kind: string; key: string; title?: string; scope?: { kind: string; id: string }; members: string[]; messages: Msg[] };
const host = vi.hoisted(() => ({
  me: "usr_v",
  convs: [] as Conv[],
  config: new Map<string, Record<string, unknown>>(),
  oldPortal: false,
  invoked: [] as { action: string; input: unknown }[],
  settings: [] as Record<string, unknown>[],
  calls: [] as string[],
  meanwhile: undefined as (() => void) | undefined,
}));
const NAMES: Record<string, string> = { "user:usr_v": "Vinny", "user:usr_r": "Rahul" };

vi.mock("../api/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/client")>();
  const portal = async (_a: string, method: string, path: string, body?: Record<string, any>) => {
    host.calls.push(`${method} ${path}`);
    const [route, query] = path.split("?");
    const parts = route.split("/");
    if (route === "orgs/acme/conversations" && method === "POST") {
      const members = [...new Set([`user:${host.me}`, ...(body!.members ?? [])])].sort();
      const key = body!.kind === "dm" ? `dm ${members.join(" ")}` : `ch ${body!.scope.kind}:${body!.scope.id}:${body!.title}`;
      let c = host.convs.find((x) => x.key === key);
      if (!c) { c = { id: `c${host.convs.length + 1}`, kind: body!.kind, key, title: body!.title, scope: body!.scope, members, messages: [] }; host.convs.push(c); }
      if (!c.members.includes(`user:${host.me}`)) c.members.push(`user:${host.me}`);
      return { conversation: { id: c.id, kind: c.kind, title: c.title, head: c.messages.length, names: NAMES } };
    }
    if (route === "orgs/acme/conversations" && method === "GET") {
      const kind = new URLSearchParams(query).get("kind");
      return { conversations: host.convs.filter((c) => c.members.includes(`user:${host.me}`) && (!kind || c.kind === kind)).map((c) => ({ id: c.id, kind: c.kind, head: c.messages.length })) };
    }
    if (parts[2] === "conversations" && parts.length === 4) return { conversation: { id: parts[3], names: NAMES } };
    if (parts[2] === "conversations" && parts[4] === "messages") {
      const c = host.convs.find((x) => x.id === parts[3])!;
      if (method === "POST") {
        if (new TextEncoder().encode(body!.body).length > 16 * 1024) throw new Error("A message is at most 16 KB.");
        c.messages.push({ id: `m${c.id}_${c.messages.length + 1}`, seq: c.messages.length + 1, from: `user:${host.me}`, subject: body!.subject, body: body!.body, at: Date.now() + c.messages.length });
        return {};
      }
      return { messages: c.messages };
    }
    if (route === "orgs/acme/people") return { people: [{ userId: "usr_v", name: "Vinny" }, { userId: "usr_r", name: "Rahul" }] };
    if (method === "GET" && path.endsWith("/apps/dev.mini.dashboard/config")) return configAt(parts[0] === "projects" ? ["workspace", "project"] : ["workspace"]);
    if (method === "PUT" && path.endsWith("/apps/dev.mini.dashboard/config")) {
      const values = body!.values as Record<string, unknown>;
      host.meanwhile?.(); host.meanwhile = undefined;
      if (host.oldPortal && "shellLayout" in values) throw new Error("'shellLayout' is not a setting of Dashboard.");
      if (host.me !== "usr_v") throw new Error("You do not have permission to do that.");
      const level = parts[0] === "projects" ? "project" : "workspace", here = configAt(level === "project" ? ["workspace", "project"] : ["workspace"]).values;
      for (const [k, was] of Object.entries((body!.base ?? {}) as Record<string, unknown>)) if (JSON.stringify(was) !== JSON.stringify(here[k] ?? null)) throw new real.HostError(409, { code: "conflict", message: "Changed", detail: { reason: "field_conflict", field: k, current: here[k] ?? null } } as never);
      host.config.set(level, { ...(host.config.get(level) ?? {}), ...structuredClone(values) });
      return {};
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const orgConfig = async () => configAt(["workspace", "project"]);
  function configAt(levels: string[]) {
    const values: Record<string, unknown> = { layout: { items: [] }, layoutMode: "suggested", shellLayout: {}, shellLayoutMode: "suggested" };
    const sources: Record<string, string> = {};
    for (const level of levels) for (const [k, v] of Object.entries(host.config.get(level) ?? {})) { values[k] = v; sources[k] = level; }
    return structuredClone({ values, sources });
  }
  const invoke = async (r: { action: string; input: unknown }) => {
    host.invoked.push(r);
    if (r.action === "dashboard.widgets.list.v1") return { status: "ok", output: { widgets: [], layout: { items: [{ widget: "builtin:clock", size: "s" }] } }, invocation: "i" };
    return { status: "ok", output: { queued: true }, invocation: "i" };
  };
  return {
    ...real,
    api: new Proxy(real.api, {
      get: (t, k) => (k === "portal" ? portal : k === "orgConfig" ? orgConfig : k === "invoke" ? invoke
        : k === "saveCoreSettings" ? async (s: Record<string, unknown>) => { host.settings.push(structuredClone(s)); return {}; } : Reflect.get(t, k)),
    }),
  };
});

import { saved as myLayout, teamLook } from "./layoutEdit";
import { SAVED_LAYOUTS_KEY, applySavedLayout, captureLayout, savedLayouts } from "./savedLayouts";
import {
  PORTAL_TOO_OLD, acceptProposal, applyBundle, followTeam, resetSharedLayoutsForTests, arrangementOf, bundleFor, captureCurrent, cloneTeam, decodeHere, following, keepMine, loadReceived, loadTeam, ownLayoutRev,
  parseArrangement, propose, proposals, publishTeam, readTeam, replacesWords, saveCopy, shareTo, sharedWithMe, targets, team, teamNow, teamTargets, wireSharedLayouts, type Bundle,
} from "./sharedLayouts";
import { apps, confirmDlg, contexts, layout, toasts, winW } from "./store";
import { emptyLayout } from "./layout";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const NOTES = "dev.mini.notes", TERM = "dev.mini.terminal", DASH = "dev.mini.dashboard";

function as(me: "usr_v" | "usr_r", wsRole = me === "usr_v" ? "admin" : "member") {
  host.me = me;
  contexts.value = {
    local: [],
    accounts: [{ id: "acct_1", portalUrl: "https://p", user: { id: me, email: `${me}@acme.test`, name: NAMES[`user:${me}`] }, orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Eng", role: wsRole, projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }] }],
    active: { account: "acct_1", org: "acme", workspace: "acct_1/ws_1", project: "prj_1" },
  } as never;
}
const look = { shell: { "shell.sidebar.widgets": { gap: 6 } }, apps: { [NOTES]: { "notes.list": { gap: 10 } } } };
const bundle = (name = "Release week"): Bundle => encodeBundle({ name, parts: { shell: look, arrangement: { name, kind: "bundle", mode: 2, weights: [1, 1], panes: [{ col: 0, appId: NOTES, viewId: "main" }, { col: 1, appId: TERM, viewId: "main" }] }, dashboard: { items: [{ widget: "builtin:clock" }] } } }) as Bundle;

beforeEach(() => {
  Object.assign(host, { me: "usr_v", convs: [], config: new Map(), oldPortal: false, invoked: [], settings: [], calls: [] });
  localStorage.clear();
  savedLayouts.value = [];
  myLayout.value = emptyStore();
  resetSharedLayoutsForTests();
  apps.value = [app(NOTES, "Notes"), app(TERM, "Terminal"), app(DASH, "Dashboard")];
  winW.value = 1400;
  as("usr_v");
  wireSharedLayouts();
});
afterEach(() => { contexts.value = null; apps.value = []; layout.value = emptyLayout(); toasts.value = []; confirmDlg.value = null; });

describe("the arrangement part", () => {
  it("golden: the v1 fixture's arrangement reads with the saved layouts' own rules, params stripped", () => {
    const f = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../sdk/js/test/fixtures/layout-bundle-v1.json"), "utf8"));
    const d = decodeHere(f.stored, (id) => f.installed.includes(id));
    if (!d.ok) throw new Error(d.message);
    expect(d.bundle.parts.arrangement).toEqual({
      name: "Release week", kind: "bundle", mode: 2, weights: [1.333, 0.667],
      panes: [{ col: 0, appId: NOTES, viewId: "main" }, { col: 1, appId: "dev.mini.canvas", viewId: "board" }],
      dock: { size: 220, span: "all" },
    });
    expect(d.dropped).toContain("1 pane skipped: dev.mini.canvas is not installed");
    expect(JSON.stringify(d.bundle)).not.toContain("secret.md");
  });
  it("a saved layout travels without its id, pin, times or params", () => {
    const s = { ...captureLayout({ mode: 1, items: [{ id: "n", appId: NOTES, viewId: "main", slot: "pane", params: { file: "/x" } }] } as never, 3, { id: "lay_1", name: "N", kind: "bundle", pinned: true, now: 5 }) };
    const a = arrangementOf(s);
    expect(a).not.toHaveProperty("id");
    expect(a).not.toHaveProperty("pinned");
    expect(JSON.stringify(a)).not.toContain("/x");
    expect(parseArrangement(a)?.value).toEqual(a);
  });
});

describe("who may publish where", () => {
  it("a workspace admin manages the workspace and its projects; a member neither", () => {
    expect(targets.value.map((t) => [t.level, t.id, t.canManage])).toEqual([["workspace", "ws_1", true], ["project", "prj_1", true]]);
    as("usr_r");
    expect(teamTargets(contexts.value).map((t) => t.canManage)).toEqual([false, false]);
    expect(teamTargets(null)).toEqual([]);
    as("usr_v");
    const tree = structuredClone(contexts.value)!;
    Object.assign(tree.accounts[0].orgs[0].workspaces[0].projects[0], { sharedFrom: "Studio" });
    expect(teamTargets({ ...tree, active: { ...tree.active, project: "prj_1" } }).map((t) => t.canManage)).toEqual([true, false]);
  });
});

describe("share to one person", () => {
  it("sends one direct message; the other person sees it under Shared with me, keeps a copy and applies it", async () => {
    const r = await shareTo({ userId: "usr_r", name: "Rahul" }, bundle(), ["shell", "arrangement", "dashboard"]);
    expect(r).toEqual({ ok: true, message: "Sent “Release week” to Rahul." });
    expect(host.convs).toHaveLength(1);
    expect(host.convs[0].messages[0].subject).toBe("mini.layout: Release week");

    as("usr_r");
    await loadReceived();
    expect(sharedWithMe.value).toHaveLength(1);
    const got = sharedWithMe.value[0];
    expect(got.sender).toBe("Vinny"); // the Portal's sender, not what the bundle says
    expect(got.decoded.ok).toBe(true);

    const copy = saveCopy(got.decoded)!;
    expect(copy.look).toEqual(look);
    expect(copy.dashboard).toEqual({ items: [{ widget: "builtin:clock" }] });
    expect(JSON.parse(localStorage.getItem(SAVED_LAYOUTS_KEY)!)[0].look).toEqual(look); // survives a reload
    expect(myLayout.value.shell).toEqual({}); // nothing of theirs changed

    await applyBundle(got.decoded);
    expect(layout.value.items.map((i) => i.appId)).toEqual([NOTES, TERM]);
    expect(myLayout.value.shell).toEqual(look.shell);
    expect(host.settings.at(-1)![LAYOUT_EDIT_KEY]).toMatchObject({ shell: look.shell });
    expect(host.invoked.at(-1)).toEqual({ action: "dashboard.layout.apply.v1", input: { name: "Release week", items: [{ widget: "builtin:clock" }] } });
    // Undo puts their own back
    const undo = toasts.value.find((t) => t.text.startsWith("Using the sidebar"))!;
    undo.onAction!();
    expect(myLayout.value.shell).toEqual({});
  });

  it("refuses what does not fit a message, naming the part, and never sends half", async () => {
    const big = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`shell.sidebar.s${i}`, { padding: { t: 1, r: 2, b: 3, l: 4 }, margin: { t: 1, b: 1 }, gap: 2, radius: 3 }]));
    const b = encodeBundle({ name: "Big", parts: { shell: { shell: big, apps: {} } } }) as Bundle;
    expect(fits(b, "message").ok).toBe(false);
    const r = await shareTo({ userId: "usr_r", name: "Rahul" }, b, ["shell"]);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Sidebar and top bar is the largest part/);
    expect(host.convs).toHaveLength(0);
  });

  it("a newer layout is shown with its reason and never applied", async () => {
    const dm = { id: "c1", kind: "dm", key: "dm user:usr_r user:usr_v", members: ["user:usr_r", "user:usr_v"], messages: [{ id: "m1", seq: 1, from: "user:usr_v", subject: "mini.layout: Next", body: `x\n\n${JSON.stringify({ format: "mini.layout", v: 9, name: "Next", parts: {} })}`, at: 1 }] };
    host.convs.push(dm);
    as("usr_r");
    await loadReceived();
    const r = sharedWithMe.value[0];
    expect(r.decoded).toMatchObject({ ok: false, reason: "newer" });
    expect(await applyBundle(r.decoded)).toBe(false);
    expect(layout.value.items).toEqual([]);
    expect(saveCopy(r.decoded)).toBeNull();
  });

  it("a copy is refused, never evicting one, when the saved layouts are full", () => {
    savedLayouts.value = Array.from({ length: 40 }, (_, i) => ({ id: `l${i}`, name: `L${i}`, kind: "structure", pinned: false, mode: 1, weights: [1], createdAt: 0, updatedAt: 0 }));
    expect(saveCopy({ ok: true, bundle: bundle(), dropped: [] })).toBeNull();
    expect(savedLayouts.value).toHaveLength(40);
  });
});

describe("team layout for a workspace or project", () => {
  it("a manager publishes; a member with no layout of their own follows a suggested one, and switches back with one click", async () => {
    const r = await publishTeam(targets.value[0], bundle(), "suggested");
    expect(r.ok).toBe(true);
    expect(host.config.get("workspace")).toMatchObject({ shellLayoutMode: "suggested", layout: { items: [{ widget: "builtin:clock" }] }, layoutMode: "suggested" });
    expect(host.config.get("workspace")!.shellLayout).not.toHaveProperty("parts.dashboard"); // the Dashboard part goes in its own setting

    as("usr_r");
    await loadTeam();
    expect(team.value).toMatchObject({ mode: "suggested", level: "workspace" });
    expect(following.value).toBe(true);
    expect(teamLook.value).toMatchObject({ follow: true, fixed: false, shell: look.shell });
    expect(layout.value.items).toEqual([]); // a suggested layout never closes or opens anyone's panes by itself
    followTeam();
    expect(layout.value.items.map((i) => i.appId)).toEqual([NOTES, TERM]); // only on their click
    keepMine();
    expect(following.value).toBe(false);
    expect(teamLook.value).toBeNull();
  });

  it("remembers the one this person published here, and never takes a teammate's for it", async () => {
    const [workspace, project] = targets.value;
    if (!workspace || !project) throw new Error("no targets");
    await publishTeam(workspace, bundle(), "suggested");
    await vi.waitFor(() => expect(ownLayoutRev.value).toBe(team.value?.rev));
    const mine = ownLayoutRev.value;
    expect(mine).toBeTruthy();
    // Someone else's layout is in force in the project: publishing to the workspace again does not make that one mine.
    host.config.set("project", { shellLayout: bundle("Theirs"), shellLayoutMode: "suggested" });
    await publishTeam(workspace, bundle("Mine again"), "suggested");
    await vi.waitFor(() => expect(team.value?.level).toBe("project"));
    await Promise.resolve();
    expect(ownLayoutRev.value).toBe(mine);
  });

  it("does not write over a team layout that somebody else published since it was shown", async () => {
    const [workspace] = targets.value;
    if (!workspace) throw new Error("no target");
    await publishTeam(workspace, bundle("First"), "suggested");
    const shown = await teamNow(workspace), theirs = () => host.config.set("workspace", { ...host.config.get("workspace"), shellLayout: bundle("Theirs") });
    expect(replacesWords(shown, ["shell"], "Eng")).toBe("This replaces “First”, the team layout Eng has now.");
    theirs();
    const r = await publishTeam(workspace, bundle("Mine"), "suggested", undefined, shown);
    expect(r).toMatchObject({ ok: false, message: "Somebody else changed the team layout of Eng just now, so nothing was published. It is “Theirs” now. Publish again to replace it with yours." });
    expect((host.config.get("workspace")?.shellLayout as LayoutBundle | undefined)?.name).toBe("Theirs");
    // Seen now, so the next press means it.
    expect((await publishTeam(workspace, bundle("Mine"), "suggested", undefined, r.now)).ok).toBe(true);
    // In the moment between looking and writing.
    host.meanwhile = theirs;
    expect((await publishTeam(workspace, bundle("Mine 2"), "suggested")).message).toContain("It is “Theirs” now.");
    expect((host.config.get("workspace")?.shellLayout as LayoutBundle | undefined)?.name).toBe("Theirs");
  });

  it("someone with their own layout keeps it until they switch", async () => {
    await publishTeam(targets.value[0], bundle(), "suggested");
    as("usr_r");
    myLayout.value = { ...emptyStore(), shell: { "shell.topband.left": { bold: true } } };
    await loadTeam();
    expect(following.value).toBe(false);
    expect(teamLook.value).toBeNull();
  });

  it("fixed: applied for everyone and read-only in the editor for the regions it covers", async () => {
    await publishTeam(targets.value[0], bundle(), "fixed");
    as("usr_r");
    myLayout.value = { ...emptyStore(), shell: { "shell.topband.left": { bold: true } } };
    await loadTeam();
    expect(teamLook.value).toMatchObject({ fixed: true });
    const { shellOverrides, fixedByTeam } = await import("./layoutEdit");
    expect(shellOverrides.value).toEqual({ "shell.topband.left": { bold: true }, ...look.shell }); // theirs plus the team's on top
    expect(fixedByTeam({ owner: "shell" }, "shell.sidebar.widgets")).toBe(true);
    expect(fixedByTeam({ owner: "shell" }, "shell.topband.left")).toBe(false);
  });

  it("fixed: its panes are applied once per team value, per workspace, so people can still move them", async () => {
    await publishTeam(targets.value[0], bundle(), "fixed");
    as("usr_r");
    await loadTeam();
    expect(layout.value.items.map((i) => i.appId)).toEqual([NOTES, TERM]);
    layout.value = emptyLayout();
    await loadTeam();
    expect(layout.value.items).toEqual([]); // the same value again: not re-applied
  });

  it("switching workspace drops the old team layout at once", async () => {
    await publishTeam(targets.value[0], bundle(), "fixed");
    await loadTeam();
    expect(team.value).not.toBeNull();
    contexts.value = { ...contexts.value!, active: { account: "acct_1", org: "acme", workspace: "acct_1/ws_2" } } as never;
    expect(team.value).toBeNull();
    expect(teamLook.value).toBeNull();
  });

  it("Revert to original also stops following a suggested team layout", async () => {
    await publishTeam(targets.value[0], bundle(), "suggested");
    as("usr_r");
    await loadTeam();
    expect(following.value).toBe(true);
    const { revertToOriginal } = await import("./layoutEdit");
    await revertToOriginal();
    expect(following.value).toBe(false);
    expect(teamLook.value).toBeNull();
  });

  it("project beats workspace", async () => {
    await publishTeam(targets.value[0], bundle("Workspace"), "suggested");
    await publishTeam(targets.value[1], bundle("Project"), "fixed");
    await loadTeam();
    expect(team.value).toMatchObject({ level: "project", mode: "fixed" });
    expect(team.value!.bundle.name).toBe("Project");
  });

  it("a member cannot publish; the Portal would refuse it anyway", async () => {
    as("usr_r");
    expect((await publishTeam(targets.value[0], bundle(), "fixed")).ok).toBe(false);
    expect(host.config.size).toBe(0);
  });

  it("an old Portal refuses shellLayout: the person is told, the Dashboard part still lands", async () => {
    host.oldPortal = true;
    const r = await publishTeam(targets.value[0], bundle(), "suggested");
    expect(r.ok).toBe(false);
    expect(r.message).toContain(PORTAL_TOO_OLD);
    expect(r.message).toContain("Dashboard");
    expect(host.config.get("workspace")).toMatchObject({ layout: { items: [{ widget: "builtin:clock" }] } });
  });

  it("a broken team value never locks anyone out", () => {
    const r = readTeam({ shellLayout: { format: "mini.layout", v: 99, parts: {} }, shellLayoutMode: "fixed" }, { shellLayout: "workspace" });
    expect(r.team).toBeNull();
    expect(r.error).toMatch(/newer Mini/);
    expect(readTeam({ shellLayout: {} }, {})).toEqual({ team: null, error: null }); // the default: no team layout
  });
});

describe("clone and propose", () => {
  it("a member copies the team layout, changes it and proposes it; a manager sees it and accepts", async () => {
    await publishTeam(targets.value[0], bundle("Team"), "suggested");
    as("usr_r");
    await loadTeam();
    const copy = cloneTeam()!;
    expect(copy.base).toEqual({ level: "workspace", id: "ws_1", rev: revOf(host.config.get("workspace")!.shellLayout) });
    expect(applySavedLayout(copy.id)).toBe(true);
    const r = await propose(copy);
    expect(r).toEqual({ ok: true, message: "Proposed “Team (my copy)” to Eng." });
    expect(host.convs[0]).toMatchObject({ kind: "channel", title: "Mini layouts", scope: { kind: "workspace", id: "ws_1" } });

    as("usr_v");
    await loadReceived();
    expect(proposals.value).toHaveLength(1);
    expect(proposals.value[0]).toMatchObject({ sender: "Rahul", target: { level: "workspace", id: "ws_1" } });
    const done = await acceptProposal(proposals.value[0]);
    expect(done?.ok).toBe(true);
    expect((host.config.get("workspace")!.shellLayout as LayoutBundle).name).toBe("Team (my copy)");
    expect(host.config.get("workspace")!.shellLayout).not.toHaveProperty("base"); // accept replaces; it is the team's now
  });

  it("a widget with something typed in it is named before it is proposed, and nothing goes on a no", async () => {
    const c1 = { id: "c1", title: "Late orders", template: "metric", source: { action: "tables.query.v1", input: { customer: "Asha" } }, map: { value: "$.n" }, refreshSec: 300 };
    await publishTeam(targets.value[0] as (typeof targets.value)[number], bundle("Team"), "suggested");
    as("usr_r");
    await loadTeam();
    const copy = { ...cloneTeam(), dashboard: { items: [{ widget: "custom:c1" }], customs: { c1 } } } as never;
    const no = propose(copy);
    await vi.waitFor(() => expect(confirmDlg.value?.list).toEqual(["Late orders: customer: Asha"]));
    confirmDlg.value?.cancel?.();
    expect(await no).toBeNull();
    expect(host.convs).toEqual([]);
    confirmDlg.value = null;
    const yes = propose(copy);
    await vi.waitFor(() => expect(confirmDlg.value).not.toBeNull());
    void confirmDlg.peek()?.run();
    expect((await yes)?.ok).toBe(true);
    expect(host.convs[0]?.messages[0]?.body).toContain("Asha");
    confirmDlg.value = null;
  });

  it("the manager is told when the team layout changed since the copy", async () => {
    await publishTeam(targets.value[0], bundle("Team"), "suggested");
    as("usr_r");
    await loadTeam();
    await propose(cloneTeam()!);
    as("usr_v");
    await loadTeam();
    await loadReceived();
    // Changed by another manager after this Mini last looked.
    host.config.set("workspace", { ...host.config.get("workspace"), shellLayout: encodeBundle({ name: "Team v2", parts: { shell: look } }) });
    const pending = acceptProposal(proposals.value[0]);
    await vi.waitFor(() => expect(confirmDlg.value?.title).toBe("The team layout changed since this copy"));
    confirmDlg.value!.cancel!();
    expect(await pending).toBeNull();
    expect((host.config.get("workspace")!.shellLayout as LayoutBundle).name).toBe("Team v2");
  });
});

describe("capturing what is on screen", () => {
  it("panes, My layout and the Dashboard, with the sender's name", async () => {
    myLayout.value = { ...emptyStore(), ...look };
    layout.value = { mode: 1, items: [{ id: "n", appId: NOTES, viewId: "main", slot: "pane", params: { file: "/secret" } }] } as never;
    const b = await captureCurrent("Now");
    expect(b.parts.shell).toEqual(look);
    expect(b.parts.dashboard).toEqual({ items: [{ widget: "builtin:clock", size: "s" }] });
    expect(b.from).toEqual({ user: "usr_v", name: "Vinny" });
    expect(JSON.stringify(b)).not.toContain("/secret");
    expect(bundleFor({ id: "x", name: "S", kind: "structure", pinned: false, mode: 1, weights: [1], createdAt: 0, updatedAt: 0, look }).parts).toEqual({ arrangement: { name: "S", kind: "structure", mode: 1, weights: [1] }, shell: look });
  });
  it("forwards custom widget definitions when applying a shared dashboard", async () => {
    const withCustom = encodeBundle({
      name: "Team Ops",
      parts: {
        dashboard: {
          items: [{ widget: "custom:c_kpi", size: "m" }],
          customs: {
            c_kpi: {
              id: "c_kpi",
              title: "Open Bugs",
              template: "metric",
              source: { action: "tables.query.v1", input: { table: "bugs" } },
              map: { value: "count" },
              refreshSec: 300,
            },
          },
        },
      },
    }) as Bundle;
    const applied = await applyBundle({ ok: true, bundle: withCustom, dropped: [] }, "Vinny");
    expect(applied).toBe(true);
    const applyCall = host.invoked.find((c) => c.action === "dashboard.layout.apply.v1");
    expect(applyCall?.input).toMatchObject({
      items: [{ widget: "custom:c_kpi", size: "m" }],
      customs: { c_kpi: { id: "c_kpi", title: "Open Bugs", template: "metric", source: { action: "tables.query.v1", input: { table: "bugs" } } } },
    });
  });
});
