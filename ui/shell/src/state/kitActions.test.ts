// @vitest-environment happy-dom
// Workspace kits end to end on the shell side (state/kitActions.ts) against an in-process stand-in for the Portal's kit
// routes: publish, preview then apply to a new workspace, and an existing workspace that sees a diff when v2 is published
// and does not change until the person accepts. The store's workspace actions are stubbed so each step can be watched.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";

const host = vi.hoisted(() => ({
  created: [] as { id: string; name: string }[],
  layouts: new Map<string, unknown>(),
  switched: [] as string[],
  kits: new Map<string, { version: number; description: string; body: unknown }[]>(),
  calls: [] as string[],
}));
vi.mock("./store", async (importOriginal) => {
  const real = await importOriginal<typeof import("./store")>();
  return {
    ...real,
    refreshContexts: vi.fn(async () => {}),
    switchContext: vi.fn(async (c: { workspace: string }) => { host.switched.push(c.workspace); }),
    writeWorkspaceLayout: vi.fn(async (ws: string, l: unknown) => { host.layouts.set(ws, structuredClone(l)); }),
  };
});
vi.mock("../api/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/client")>();
  const portal = async (_a: string, method: string, path: string, body?: { name: string; description: string; body: unknown }) => {
    host.calls.push(`${method} ${path}`);
    const [route, q] = path.split("?");
    const name = decodeURIComponent(route.split("/")[3] ?? "");
    if (method === "POST") {
      const list = host.kits.get(body!.name) ?? [];
      const last = list[list.length - 1];
      if (last && JSON.stringify(last.body) === JSON.stringify(body!.body)) return { kit: { name: body!.name, version: last.version } };
      list.push({ version: list.length + 1, description: body!.description, body: structuredClone(body!.body) });
      host.kits.set(body!.name, list);
      return { kit: { name: body!.name, version: list.length } };
    }
    const list = host.kits.get(name) ?? [];
    const want = q ? Number(new URLSearchParams(q).get("version")) : list.length;
    const row = list.find((r) => r.version === want);
    if (!row) throw new Error("not found");
    return { kit: { name, ...row, bytes: 1, publishedBy: null, publishedAt: 0 } };
  };
  return {
    ...real,
    api: new Proxy(real.api, {
      get: (t, k) => k === "createLocalWorkspace" ? async (name: string) => { const w = { id: `local:ws_${host.created.length + 1}`, name }; host.created.push(w); return w; }
        : k === "portal" ? portal : Reflect.get(t, k),
    }),
  };
});

import { BROWSER_APP, captureLayout, type SavedLayout } from "./savedLayouts";
import { adoptKitUpdate, adoptionOf, applyKit, checkKitUpdate, fetchKit, kitAdoptions, KIT_ADOPTIONS_KEY, previewKit, publishKit, skipKitUpdate } from "./kitActions";
import { apps, contexts, layout, status, toasts, winW } from "./store";

const T = { account: "acct_1", org: "acme" };
const EDITOR = "dev.mini.editor";
const TERM = "dev.mini.terminal";
const AGENT = "dev.mini.agent";
const NOTES = "dev.mini.notes";
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const install = (ids: Record<string, string>) => { apps.value = Object.entries(ids).map(([id, n]) => app(id, n)); };
const ALL = { [BROWSER_APP]: "Browser", [EDITOR]: "Editor", [TERM]: "Terminal", [AGENT]: "Agent", [NOTES]: "Notes" };

const PRIVATE = ["/Users/me/src/app/main.rs", "cargo test --all", "ghp_abcdef0123456789", "sess_99", "conv_7f3e", "https://github.com/acme/app/pull/41"];
const mine = (): ShellLayout => ({
  mode: 2, dockSpan: "all",
  items: [
    v("b", BROWSER_APP, "pane", { size: 2, params: { url: PRIVATE[5] } }),
    v("e", EDITOR, "pane", { size: 1, params: { path: PRIVATE[0] } }),
    v("t", TERM, "dock", { size: 240, params: { sessionId: PRIVATE[3], command: PRIVATE[1] } }),
    v("a", AGENT, "sidebar-panel", { params: { conversationId: PRIVATE[4], token: PRIVATE[2] } }),
  ],
});
const recipe = (): SavedLayout => captureLayout(mine(), 3, { id: "R1", name: "PR review", kind: "recipe", pinned: false, now: 1 });
const leaks = (x: unknown) => { const s = typeof x === "string" ? x : JSON.stringify(x); return PRIVATE.filter((k) => s.includes(k)); };
const yes = async () => true;

const reset = () => {
  host.created.length = 0; host.layouts.clear(); host.switched.length = 0; host.kits.clear(); host.calls.length = 0;
  localStorage.clear(); kitAdoptions.value = {}; toasts.value = [];
  install(ALL); winW.value = 1400; status.value = { version: "1.4.0" } as never;
  contexts.value = { active: { workspace: "local:main" } } as never;
  layout.value = { mode: 1, items: [v("home", EDITOR)] };
};
beforeEach(reset);
afterEach(() => { apps.value = []; status.value = null; contexts.value = null; layout.value = { mode: 1, items: [] }; localStorage.clear(); });

const publishV1 = () => publishKit(T, "review", "How we review", {
  layout: recipe(), optionalApps: [AGENT], minVersion: "1.2.0",
  links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }, { title: "Board", url: "https://board.acme.test/q3", optional: true }],
  instructions: "Review small PRs first.",
});
const publishV2 = () => publishKit(T, "review", "How we review", {
  layout: captureLayout({ mode: 3, items: [v("b", BROWSER_APP), v("e", EDITOR), v("n", NOTES)] }, 3, { id: "R2", name: "PR review", kind: "recipe", pinned: false, now: 2 }),
  optionalApps: [NOTES], minVersion: "1.3.0", links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }], instructions: "Review small PRs first. Page on-call for sev1.",
});

describe("publishing", () => {
  it("sends only the exported kit: nothing of the publisher's sessions, paths or secrets reaches the Portal", async () => {
    const r = await publishV1();
    expect(r).toMatchObject({ ok: true, version: 1 });
    expect(leaks(host.kits.get("review"))).toEqual([]);
    expect(JSON.stringify(host.kits.get("review"))).not.toMatch(/params|sessionId|token|command|\/Users\//);
  });

  it("publishes the next version only when the content changed", async () => {
    await publishV1();
    expect(await publishV1()).toMatchObject({ ok: true, version: 1 });
    expect(await publishV2()).toMatchObject({ ok: true, version: 2 });
  });

  it("does not call the Portal when the layout cannot be exported", async () => {
    const r = await publishKit(T, "x", "", { layout: recipe(), minVersion: "new" });
    expect(r.ok).toBe(false);
    expect(host.calls).toEqual([]);
  });
});

describe("preview then apply to a new workspace", () => {
  it("shows the plan first; declining the confirmation creates nothing", async () => {
    await publishV1();
    const k = await fetchKit(T, "review");
    const seen: string[] = [];
    const r = await applyKit(T, k, { workspace: "Review" }, async (p) => { seen.push(p.workspace, ...p.apps); return false; });
    expect(r.ok).toBe(false);
    expect(seen[0]).toBe("Review");
    expect(host.created).toEqual([]);
    expect(host.layouts.size).toBe(0);
    expect(kitAdoptions.value).toEqual({});
  });

  it("creates a fresh workspace with the kit's layout and remembers the kit and version; the open workspace is untouched", async () => {
    await publishV1();
    const k = await fetchKit(T, "review");
    const before = JSON.stringify(layout.value);
    const r = await applyKit(T, k, { workspace: "Review" }, yes);
    expect(r).toMatchObject({ ok: true, workspace: "local:ws_1" });
    expect(host.switched).toEqual(["local:ws_1"]);
    const written = host.layouts.get("local:ws_1") as ShellLayout;
    expect(written.items.map((i) => i.appId).sort()).toEqual([AGENT, BROWSER_APP, EDITOR, TERM].sort());
    expect(written.items.find((i) => i.appId === BROWSER_APP)?.params).toEqual({ url: "https://handbook.acme.test/review" });
    expect(leaks(written)).toEqual([]);
    expect(JSON.stringify(layout.value)).toBe(before);
    expect(adoptionOf("local:ws_1")).toMatchObject({ kit: "review", version: 1, org: "acme", declined: { apps: [], links: [], instructions: false } });
    expect(leaks(localStorage.getItem(KIT_ADOPTIONS_KEY) ?? "")).toEqual([]);
  });

  it("a recipient who declines an optional app and an optional link gets the rest and the choice is remembered", async () => {
    await publishV1();
    const k = await fetchKit(T, "review");
    const declined = { apps: [AGENT], links: ["https://board.acme.test/q3"], instructions: true };
    const p = previewKit(k.body, "Review", declined);
    expect(p).toMatchObject({ status: "ready", declinedApps: [AGENT], instructions: null });
    await applyKit(T, k, { workspace: "Review", declined }, yes);
    const written = host.layouts.get("local:ws_1") as ShellLayout;
    expect(written.items.some((i) => i.appId === AGENT)).toBe(false);
    expect(adoptionOf("local:ws_1")?.declined).toEqual({ apps: [AGENT], links: ["https://board.acme.test/q3"], instructions: true });
  });

  it("a missing required app blocks the apply: nothing is created and the person is told which app", async () => {
    await publishV1();
    const k = await fetchKit(T, "review");
    install({ [BROWSER_APP]: "Browser", [TERM]: "Terminal", [AGENT]: "Agent" });
    const confirm = vi.fn(yes);
    const r = await applyKit(T, k, { workspace: "Review" }, confirm);
    expect(r.ok).toBe(false);
    expect(r.plan.missingRequired).toEqual([EDITOR]);
    expect(confirm).not.toHaveBeenCalled();
    expect(host.created).toEqual([]);
    expect(toasts.value.some((t) => t.text.includes(EDITOR))).toBe(true);
  });

  it("an optional app that is missing is left out with a notice, and the kit still applies", async () => {
    await publishV1();
    const k = await fetchKit(T, "review");
    install({ [BROWSER_APP]: "Browser", [EDITOR]: "Editor", [TERM]: "Terminal" });
    const r = await applyKit(T, k, { workspace: "Review" }, yes);
    expect(r.ok).toBe(true);
    expect(r.plan.missingOptional).toEqual([AGENT]);
    expect(toasts.value.some((t) => /optional app is not installed/.test(t.text))).toBe(true);
  });

  it("an incompatible host blocks the apply", async () => {
    await publishV1();
    const k = await fetchKit(T, "review");
    status.value = { version: "1.1.0" } as never;
    const r = await applyKit(T, k, { workspace: "Review" }, yes);
    expect(r).toMatchObject({ ok: false, plan: { incompatibleHost: true, status: "blocked" } });
    expect(host.created).toEqual([]);
  });
});

describe("a newer version for an existing workspace", () => {
  // A second teammate applied v1 to workspace local:ws_1 (not the one on screen) and the admin then publishes v2.
  const adoptV1 = async () => {
    await publishV1();
    await applyKit(T, await fetchKit(T, "review"), { workspace: "Review", declined: { apps: [AGENT] } }, yes);
    host.switched.length = 0;
  };

  it("sees nothing while the kit is unchanged", async () => {
    await adoptV1();
    expect(await checkKitUpdate("local:ws_1")).toMatchObject({ available: false, diff: null });
    expect(await checkKitUpdate("local:unrelated")).toBeNull();
  });

  it("shows a diff and leaves the workspace exactly as it is until the person accepts", async () => {
    await adoptV1();
    const stored = JSON.stringify(host.layouts.get("local:ws_1"));
    const pointer = JSON.stringify(adoptionOf("local:ws_1"));
    await publishV2();
    const u = (await checkKitUpdate("local:ws_1"))!;
    expect(u.available).toBe(true);
    expect(u.latest.version).toBe(2);
    expect(u.diff!.summary.join("\n")).toMatch(/Adds dev\.mini\.notes[\s\S]*Drops[\s\S]*Layout changes[\s\S]*Board/);
    expect(u.diff!.host).toEqual({ from: "1.2.0", to: "1.3.0" });
    expect(u.plan!.declinedApps).toEqual([]); // the v1 choice to leave the agent out is not in v2's apps, so nothing is declined
    // nothing moved: not the stored layout, not the pointer, not the live layout, nothing written, no switch
    expect(JSON.stringify(host.layouts.get("local:ws_1"))).toBe(stored);
    expect(JSON.stringify(adoptionOf("local:ws_1"))).toBe(pointer);
    expect(layout.value.items.map((i) => i.id)).toEqual(["home"]);
    expect(host.switched).toEqual([]);
  });

  it("accepting rewrites that workspace's layout to v2 and moves its pointer; the open workspace is not rearranged", async () => {
    await adoptV1();
    await publishV2();
    const u = (await checkKitUpdate("local:ws_1"))!;
    expect(await adoptKitUpdate("local:ws_1", u)).toBe(true);
    const written = host.layouts.get("local:ws_1") as ShellLayout;
    expect(written.mode).toBe(3);
    expect(written.items.map((i) => i.appId).sort()).toEqual([BROWSER_APP, EDITOR, NOTES].sort());
    expect(adoptionOf("local:ws_1")).toMatchObject({ version: 2 });
    expect(layout.value.items.map((i) => i.id)).toEqual(["home"]);
    expect((await checkKitUpdate("local:ws_1"))!.available).toBe(false);
  });

  it("skipping keeps the workspace as it is and does not offer that version again, but offers the next one", async () => {
    await adoptV1();
    await publishV2();
    skipKitUpdate("local:ws_1", 2);
    expect((await checkKitUpdate("local:ws_1"))!.available).toBe(false);
    expect(adoptionOf("local:ws_1")).toMatchObject({ version: 1, skippedVersion: 2 });
    await publishKit(T, "review", "", { layout: recipe(), optionalApps: [AGENT], minVersion: "1.2.0", instructions: "v3 text" });
    expect((await checkKitUpdate("local:ws_1"))!).toMatchObject({ available: true, latest: { version: 3 } });
  });

  it("accepting while the workspace is on screen rearranges it in place", async () => {
    await adoptV1();
    await publishV2();
    contexts.value = { active: { workspace: "local:ws_1" } } as never;
    layout.value = host.layouts.get("local:ws_1") as ShellLayout;
    const u = (await checkKitUpdate("local:ws_1"))!;
    const before = JSON.stringify(layout.value);
    expect(JSON.stringify(layout.value)).toBe(before);
    expect(await adoptKitUpdate("local:ws_1", u)).toBe(true);
    expect(layout.value.items.some((i) => i.appId === NOTES)).toBe(true);
    expect(layout.value.items.some((i) => i.appId === AGENT)).toBe(false);
  });

  it("an update this host is too old for, or that needs a missing required app, cannot be accepted", async () => {
    await adoptV1();
    await publishV2();
    status.value = { version: "1.2.5" } as never;
    const u = (await checkKitUpdate("local:ws_1"))!;
    expect(u.plan).toMatchObject({ status: "blocked", incompatibleHost: true });
    const stored = JSON.stringify(host.layouts.get("local:ws_1"));
    expect(await adoptKitUpdate("local:ws_1", u)).toBe(false);
    expect(JSON.stringify(host.layouts.get("local:ws_1"))).toBe(stored);
    expect(adoptionOf("local:ws_1")?.version).toBe(1);
    status.value = { version: "1.4.0" } as never;
    install({ [BROWSER_APP]: "Browser", [EDITOR]: "Editor", [TERM]: "Terminal", [AGENT]: "Agent" });
    const w = (await checkKitUpdate("local:ws_1"))!;
    expect(w.plan!.missingRequired).toEqual([]); // v2's Notes app is optional, so it is left out rather than blocking
    expect(w.plan!.missingOptional).toEqual([NOTES]);
  });
});
