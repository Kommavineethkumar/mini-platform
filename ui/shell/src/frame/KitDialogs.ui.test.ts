// @vitest-environment happy-dom
// Workspace kits on screen (frame/KitDialogs.tsx): publish (what is included, what is stripped), browse and preview (missing
// app, incompatible host, optional items the person declines), apply to a new workspace, and the update dialog (diff first,
// Adopt or Keep current, declined items stay declined). The Portal is an in-process stand-in; the store's workspace actions
// are stubbed so what the dialogs did can be watched.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type VNode } from "preact";

const saveLayout = vi.hoisted(() => vi.fn());
const host = vi.hoisted(() => ({
  created: [] as { id: string; name: string }[],
  layouts: new Map<string, unknown>(),
  switched: [] as string[],
  kits: new Map<string, { version: number; description: string; body: unknown }[]>(),
  reads: [] as [string, string, RequestInit | undefined][],
  hold: null as Promise<void> | null,
  posts: [] as { name: string; description: string; body: unknown }[],
}));
vi.mock("../state/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/store")>();
  return {
    ...real,
    refreshContexts: vi.fn(async () => {}),
    switchContext: vi.fn(async (c: { workspace: string }) => { host.switched.push(c.workspace); }),
    writeWorkspaceLayout: vi.fn(async (ws: string, l: unknown) => { host.layouts.set(ws, structuredClone(l)); }),
  };
});
vi.mock("../api/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/client")>();
  const portal = async (_a: string, method: string, path: string, body?: { name: string; description: string; body: unknown }, init?: RequestInit) => {
    const [route, q] = path.split("?");
    const parts = route.split("/");
    const name = decodeURIComponent(parts[parts.indexOf("kits") + 1] ?? "");
    if (method === "POST") {
      if (body == null) throw new Error("a kit POST needs a body");
      host.posts.push(structuredClone(body));
      const list = host.kits.get(body.name) ?? [];
      const last = list[list.length - 1];
      if (last && JSON.stringify(last.body) === JSON.stringify(body.body)) return { kit: { name: body.name, version: last.version } };
      list.push({ version: list.length + 1, description: body.description, body: structuredClone(body.body) });
      host.kits.set(body.name, list);
      return { kit: { name: body.name, version: list.length } };
    }
    if (!name) {
      return { kits: [...host.kits].map(([n, l]) => ({ name: n, ...l[l.length - 1], body: undefined, bytes: 1, publishedBy: { name: "Dana" }, publishedAt: 0 })) };
    }
    host.reads.push([_a, path, init]);
    await host.hold;
    const list = host.kits.get(name) ?? [];
    const want = Number(new URLSearchParams(q ?? "").get("version")) || list.length;
    const row = list.find((r) => r.version === want);
    if (!row) throw new Error("not found");
    return { kit: { name, ...row, bytes: 1, publishedBy: null, publishedAt: 0 } };
  };
  return {
    ...real,
    api: new Proxy(real.api, {
      get: (t, k) => k === "createLocalWorkspace" ? async (name: string) => { const w = { id: `local:ws_${host.created.length + 1}`, name }; host.created.push(w); return w; }
        : k === "portal" ? portal : k === "saveLayout" ? saveLayout : Reflect.get(t, k),
    }),
  };
});

import { BROWSER_APP, captureLayout } from "../state/savedLayouts";
import { adoptionOf, kitAdoptions, KIT_ADOPTIONS_KEY, publishKit, applyKit, fetchKit } from "../state/kitActions";
import { kitBrowseOpen, kitPublishOpen, kitUpdateFor } from "../state/kitUi";
import { KitBrowseDialog, KitPublishDialog, KitUpdateDialog, KIT_NEVER_CARRIES } from "./KitDialogs";
import { apps, contexts, flushSave, layout, status, toasts, winW } from "../state/store";
import type { ViewItem } from "../state/layout";

const T = { account: "acct_1", org: "acme" };
const EDITOR = "dev.mini.editor";
const TERM = "dev.mini.terminal";
const AGENT = "dev.mini.agent";
const NOTES = "dev.mini.notes";
const BOARD = "dev.mini.teamboard";
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const install = (ids: Record<string, string>) => { apps.value = Object.entries(ids).map(([id, n]) => app(id, n)); };
const ALL = { [BROWSER_APP]: "Browser", [EDITOR]: "Editor", [TERM]: "Terminal", [AGENT]: "Agent", [NOTES]: "Notes" };
const PRIVATE = ["/Users/me/src/app/main.rs", "cargo test --all", "ghp_abcdef0123456789", "sess_99"];
const root = document.createElement("div");

const tree = (role: string, workspace = "local:main") => {
  contexts.value = {
    local: [], active: { account: T.account, org: T.org, workspace },
    accounts: [{ id: T.account, portalUrl: "http://portal.test", user: { id: "u", email: "a@b.c", name: "A" }, orgs: [{ id: T.org, name: "Acme", role, workspaces: [] }] }],
  } as never;
};
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const text = () => dialog()?.textContent ?? "";
const button = (label: RegExp | string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")]
  .find((b) => (typeof label === "string" ? (b.textContent ?? "").trim() === label : label.test(`${b.textContent} ${b.getAttribute("aria-label") ?? ""}`)));
const click = async (label: RegExp | string) => {
  const b = button(label);
  if (!b) throw new Error(`no button ${String(label)} in: ${text()}`);
  b.click(); await settle();
};
const checkbox = (label: RegExp) => [...document.body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  .find((c) => label.test(c.getAttribute("aria-label") ?? c.closest("label")?.textContent ?? ""));
const toggle = async (label: RegExp) => {
  const c = checkbox(label);
  if (!c) throw new Error(`no checkbox ${String(label)} in: ${text()}`);
  c.click(); await settle();
};
const fill = async (label: RegExp, value: string) => {
  const el = [...document.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=checkbox]), textarea")]
    .find((i) => label.test(i.getAttribute("aria-label") ?? document.body.querySelector(`label[for="${i.id}"]`)?.textContent ?? ""));
  if (!el) throw new Error(`no field ${String(label)} in: ${text()}`);
  el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); await settle();
};
const mount = async (vnode: VNode<any>) => { render(vnode, root); await settle(); };

const work = () => captureLayout({
  mode: 2, dockSpan: "all",
  items: [
    v("b", BROWSER_APP, "pane", { size: 2, params: { url: "https://github.com/acme/app/pull/41" } }),
    v("e", EDITOR, "pane", { size: 1, params: { path: PRIVATE[0] } }),
    v("t", TERM, "dock", { size: 240, params: { sessionId: PRIVATE[3], command: PRIVATE[1] } }),
    v("a", AGENT, "sidebar-panel", { params: { token: PRIVATE[2] } }),
  ],
}, 3, { id: "R1", name: "PR review", kind: "recipe", pinned: false, now: 1 });

const publishV1 = () => publishKit(T, "review", "How we review", {
  layout: work(), optionalApps: [AGENT], minVersion: "1.2.0",
  links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }, { title: "Board", url: "https://board.acme.test/q3", optional: true }],
  instructions: "Review small PRs first.",
});
const boardKit = () => captureLayout({
  mode: 2,
  items: [v("board", BOARD), v("portfolio", BOARD, "pane", { viewId: "portfolio" })],
}, 3, { id: "R3", name: "Delivery review", kind: "recipe", pinned: false, now: 3 });
const boardInstall = (portfolioSlots: string[]) => ({
  id: BOARD, enabled: true, manifest: { name: "Board", views: [
    { id: "main", title: "Board", slots: ["pane"] },
    ...(portfolioSlots.length ? [{ id: "portfolio", title: "Portfolio", slots: portfolioSlots }] : []),
  ] },
}) as never;
const publishV2 = () => publishKit(T, "review", "How we review", {
  layout: captureLayout({ mode: 3, items: [v("b", BROWSER_APP), v("e", EDITOR), v("n", NOTES)] }, 3, { id: "R2", name: "PR review", kind: "recipe", pinned: false, now: 2 }),
  optionalApps: [NOTES], minVersion: "1.3.0", links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }], instructions: "Review small PRs first. Page on-call for sev1.",
});

beforeEach(() => {
  document.body.appendChild(root);
  host.created.length = 0; host.layouts.clear(); host.switched.length = 0; host.kits.clear(); host.posts.length = 0; host.reads.length = 0; host.hold = null;
  localStorage.clear(); kitAdoptions.value = {}; toasts.value = [];
  saveLayout.mockReset().mockImplementation(async (ws: string, saved: unknown) => { host.layouts.set(ws, structuredClone(saved)); });
  kitPublishOpen.value = false; kitBrowseOpen.value = false; kitUpdateFor.value = null;
  install(ALL); winW.value = 1400; status.value = { version: "1.4.0" } as never;
  tree("admin");
  layout.value = { mode: 2, items: [v("home", EDITOR, "pane", { params: { path: PRIVATE[0] } }), v("web", BROWSER_APP, "pane", { params: { url: "https://x.test/secret?token=abc" } })] };
});
afterEach(() => {
  render(null, root); root.remove();
  apps.value = []; status.value = null; contexts.value = null; layout.value = { mode: 1, items: [] }; localStorage.clear();
});

describe("publish dialog", () => {
  it("shows what is included and that sessions, paths and secrets are stripped, then publishes exactly that", async () => {
    await mount(h(KitPublishDialog, {}));
    expect(dialog()?.getAttribute("aria-label") ?? dialog()?.getAttribute("aria-labelledby")).toBeTruthy();
    expect(text()).toContain("Included in the kit");
    expect(text()).toContain("Editor");
    expect(text()).toContain("Browser");
    expect(text()).toContain(KIT_NEVER_CARRIES);
    await fill(/Kit name/, "Design Review");
    await fill(/Team instructions/, "Review small PRs first.");
    await click("Publish kit");
    expect(host.posts).toHaveLength(1);
    expect(host.posts[0].name).toBe("design-review");
    const sent = JSON.stringify(host.posts[0]);
    for (const p of [PRIVATE[0], "token=abc", "x.test"]) expect(sent).not.toContain(p);
    expect(sent).not.toMatch(/sessionId|params|\/Users\//);
    expect(sent).toContain("Review small PRs first.");
    expect(kitPublishOpen.value).toBe(false);
    expect(toasts.value.some((t) => /Published/.test(t.text))).toBe(true);
  });

  it("shows the version Portal will assign, read-only, and sends no version of its own (ACC-11)", async () => {
    await publishV1();
    await mount(h(KitPublishDialog, {}));
    const version = () => document.body.querySelector<HTMLElement>("[data-kit-version]");
    expect(version()).toBeNull();
    await fill(/Kit name/, "review");
    expect(version()?.textContent).toContain("Version 2");
    expect(version()?.textContent).toMatch(/takes no version from Mini/);
    expect(version()?.querySelector("input")).toBeNull();
    await fill(/Kit name/, "starter");
    expect(version()?.textContent).toContain("Version 1");
    await click("Publish kit");
    const sent = host.posts[host.posts.length - 1] as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(["body", "description", "name"]);
    expect(toasts.value.some((t) => /version 1/.test(t.text))).toBe(true);
  });

  it("marks an app teammates may leave out as optional in the published kit", async () => {
    await mount(h(KitPublishDialog, {}));
    await fill(/Kit name/, "starter");
    await toggle(/Editor: teammates may leave it out/);
    await click("Publish kit");
    const body = host.posts[0].body as { apps: { appId: string; required?: boolean }[] };
    expect(body.apps.find((a) => a.appId === EDITOR)?.required).toBe(false);
    expect(body.apps.find((a) => a.appId === BROWSER_APP)?.required).not.toBe(false);
  });

  it("does not offer publishing to a member who is not an admin", async () => {
    tree("member");
    await mount(h(KitPublishDialog, {}));
    expect(text()).toContain("Only an owner or admin");
    await fill(/Kit name/, "starter");
    expect(button("Publish kit")?.disabled).toBe(true);
    expect(host.posts).toHaveLength(0);
  });

  it("will not publish without a name, and refuses instructions that carry a path, without sending anything", async () => {
    await mount(h(KitPublishDialog, {}));
    expect(button("Publish kit")?.disabled).toBe(true);
    await fill(/Kit name/, "starter");
    await fill(/Team instructions/, "Open /Users/me/src/app/main.rs first");
    // Instructions that look like they carry a path are not sent; the dialog says so before anything is published.
    expect(dialog()?.querySelector('[role="note"]')?.textContent ?? "").toMatch(/instructions/i);
    expect(host.posts).toHaveLength(0);
    await click("Publish kit");
    expect(host.posts).toHaveLength(1);
    expect(JSON.stringify(host.posts[0])).not.toMatch(/\/Users\/|main\.rs/);
  });
});

describe("browse and preview", () => {
  it("lists the organisation's kits and opens a preview with the arrangement, apps, links and instructions", async () => {
    await publishV1();
    await mount(h(KitBrowseDialog, {}));
    expect(text()).toContain("review");
    expect(text()).toContain("How we review");
    await click(/Preview kit review/);
    expect(text()).toContain("Preview “review”");
    expect(text()).toContain("Handbook");
    expect(text()).toContain("Review small PRs first.");
    expect(button("Create workspace")?.disabled).toBe(false);
    expect(host.created).toHaveLength(0);
  });

  it("says so when the organisation has no kits yet", async () => {
    await mount(h(KitBrowseDialog, {}));
    expect(text()).toContain("No kits yet");
  });

  it("blocks Create when a required app is missing and names it; nothing is created", async () => {
    await publishV1();
    install({ [BROWSER_APP]: "Browser", [TERM]: "Terminal", [AGENT]: "Agent" });
    await mount(h(KitBrowseDialog, {}));
    await click(/Preview kit review/);
    expect(text()).toContain("cannot be applied");
    expect(text()).toMatch(/dev\.mini\.editor/);
    expect(button("Create workspace")?.disabled).toBe(true);
    expect(host.created).toHaveLength(0);
  });

  it.each([
    { description: "is missing", slots: [] },
    { description: "cannot open in a pane", slots: ["full-page"] },
  ])("does not create a partial kit when an enabled Board's required view $description", async ({ slots }) => {
    apps.value = [boardInstall(["pane"])];
    await publishKit(T, "delivery", "", { layout: boardKit() });
    apps.value = [boardInstall(slots)];
    tree("member");
    await mount(h(KitBrowseDialog, {}));
    await click(/Preview kit delivery/);
    expect(text()).toContain("This kit needs Portfolio from Board, but your installed copy can’t open it here.");
    expect(button("Create workspace")?.disabled).toBe(true);
    await click("Create workspace");
    expect(host.created).toEqual([]);
    expect(host.layouts.size).toBe(0);
    expect(host.switched).toEqual([]);
    expect(kitAdoptions.value).toEqual({});
    expect(host.posts).toHaveLength(1);

    await click("Back");
    apps.value = [boardInstall(["pane"])];
    await click(/Preview kit delivery/);
    await click("Create workspace");
    expect(host.created).toHaveLength(1);
    const ws = host.created[0].id;
    expect((host.layouts.get(ws) as { items: ViewItem[] }).items.map((i) => [i.appId, i.viewId, i.slot]))
      .toEqual([[BOARD, "main", "pane"], [BOARD, "portfolio", "pane"]]);
    expect(host.switched).toEqual([ws]);
    expect(adoptionOf(ws)).toMatchObject({ kit: "delivery", version: 1 });
    expect(host.posts).toHaveLength(1);
  });

  it("blocks Create when the installed views cannot all fit in their required panes", async () => {
    apps.value = [boardInstall(["pane"])];
    await publishKit(T, "delivery", "", { layout: boardKit() });
    tree("member");
    winW.value = 480;
    await mount(h(KitBrowseDialog, {}));
    await click(/Preview kit delivery/);
    expect(text()).toContain("This window cannot fit all the views this kit needs.");
    expect(button("Create workspace")?.disabled).toBe(true);
    await click("Create workspace");
    expect(host.created).toEqual([]);
    expect(host.layouts.size).toBe(0);
    expect(host.switched).toEqual([]);
    expect(kitAdoptions.value).toEqual({});
  });

  it("blocks Create when this host is older than the kit needs", async () => {
    await publishV1();
    status.value = { version: "1.1.0" } as never;
    await mount(h(KitBrowseDialog, {}));
    await click(/Preview kit review/);
    expect(text()).toContain("needs Mini 1.2.0");
    expect(button("Create workspace")?.disabled).toBe(true);
  });

  it("an optional app that is not installed is left out, with a notice, and the kit still applies", async () => {
    await publishV1();
    install({ [BROWSER_APP]: "Browser", [EDITOR]: "Editor", [TERM]: "Terminal" });
    await mount(h(KitBrowseDialog, {}));
    await click(/Preview kit review/);
    expect(text()).toContain("Not installed here");
    expect(button("Create workspace")?.disabled).toBe(false);
  });

  it("creates a new workspace with the optional items the person declined left out, remembers the declines, and leaves the open workspace alone", async () => {
    await publishV1();
    const before = JSON.stringify(layout.value);
    await mount(h(KitBrowseDialog, {}));
    await click(/Preview kit review/);
    await toggle(/Include Agent/);
    await toggle(/Keep Board/);
    await toggle(/Keep the team's instructions/);
    await click("Create workspace");
    expect(host.created).toHaveLength(1);
    const ws = host.created[0].id;
    const written = layout.value;
    expect(written.items.map((i) => i.appId)).not.toContain(AGENT);
    expect(host.switched).toEqual([ws]);
    expect(JSON.stringify(layout.value)).toBe(before);
    expect(adoptionOf(ws)).toMatchObject({ kit: "review", version: 1, declined: { apps: [AGENT], links: ["https://board.acme.test/q3"], instructions: true } });
    expect(kitBrowseOpen.value).toBe(false);
  });

  it("Back returns to the list without creating anything", async () => {
    await publishV1();
    await mount(h(KitBrowseDialog, {}));
    await click(/Preview kit review/);
    await click("Back");
    expect(dialog()?.getAttribute("aria-label")).toBe("Team kits");
    expect(host.created).toHaveLength(0);
  });
});

describe("update dialog", () => {
  const adoptV1 = async (declinedApps: string[] = []) => {
    await publishV1();
    const k = await fetchKit(T, "review");
    const r = await applyKit(T, k, { workspace: "From kit", declined: { apps: declinedApps } }, async () => true);
    if (!r.ok || !r.workspace) throw new Error("apply failed");
    contexts.value = { ...contexts.peek()!, active: { workspace: r.workspace } };
    return r.workspace;
  };

  it("shows the diff first, and the workspace is unchanged until Adopt", async () => {
    const ws = await adoptV1();
    await publishV2();
    const before = layout.value;
    await mount(h(KitUpdateDialog, { workspace: ws }));
    expect(text()).toContain("Version 2 is available");
    expect(text()).toContain("stays exactly as it is until you adopt it");
    expect(text()).toMatch(/dev\.mini\.notes/);
    expect(layout.value).toBe(before);
    expect(adoptionOf(ws)?.version).toBe(1);
    await click(/Adopt version 2/);
    expect(adoptionOf(ws)?.version).toBe(2);
    expect(layout.value).not.toBe(before);
    expect(kitUpdateFor.value).toBe(null);
  });

  it.each(["layout write", "adoption pointer"] as const)("does not confirm a save when the active kit %s fails", async (failure) => {
    const ws = await adoptV1();
    await publishV2();
    await mount(h(KitUpdateDialog, { workspace: ws }));
    const originalLayout = layout.value;
    const savedLayout = host.layouts.get(ws);
    const savedVersion = () => JSON.parse(localStorage.getItem(KIT_ADOPTIONS_KEY) ?? "{}")[ws]?.version;
    expect(savedVersion()).toBe(1);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = localStorage.setItem;
    if (failure === "adoption pointer") Object.defineProperty(localStorage, "setItem", {
      configurable: true,
      value: (key: string, value: string) => {
        if (key === KIT_ADOPTIONS_KEY) throw new Error("Storage is full");
        setItem(key, value);
      },
    });
    if (failure === "layout write") saveLayout.mockRejectedValueOnce(new Error("Write rejected"));
    try {
      await click("Adopt version 2");
      expect(layout.value).not.toBe(originalLayout);
      expect(adoptionOf(ws)?.version).toBe(2);
      expect(saveLayout).not.toHaveBeenCalled();
      expect(toasts.value.map(t => t.text)).toContain("Applied version 2 of “review” in this window. Saving hasn’t been confirmed.");
      expect(toasts.value.map(t => t.text)).not.toContain("Updated to version 2 of “review”.");

      flushSave();
      await settle();
      expect(saveLayout).toHaveBeenCalledExactlyOnceWith(ws, expect.any(Object));
      if (failure === "layout write") {
        expect(host.layouts.get(ws)).toBe(savedLayout);
        expect(savedVersion()).toBe(2);
      } else {
        expect(host.layouts.get(ws)).not.toEqual(savedLayout);
        expect(savedVersion()).toBe(1);
      }
    } finally {
      if (failure === "adoption pointer") Object.defineProperty(localStorage, "setItem", { configurable: true, value: setItem });
      warn.mockRestore();
    }
  });

  it("refuses a superseded preview and only applies after the member reviews the new version", async () => {
    const ws = await adoptV1();
    await publishV2();
    kitUpdateFor.value = ws;
    await mount(h(KitUpdateDialog, { workspace: ws }));
    const before = layout.value;
    await publishKit(T, "review", "A new team release", { layout: work() });
    host.reads.length = 0;

    await click("Adopt version 2");
    expect(layout.value).toBe(before);
    expect(adoptionOf(ws)?.version).toBe(1);
    expect(host.reads).toEqual([[T.account, "orgs/acme/kits/review", { cache: "no-store" }]]);
    expect(button("Adopt version 3")).toBeUndefined();
    expect(text()).toContain("Review the latest kit before adopting it.");

    await click("Try again");
    expect(text()).toContain("Version 3 is available");
    expect(adoptionOf(ws)?.version).toBe(1);
    await click("Adopt version 3");
    expect(adoptionOf(ws)?.version).toBe(3);
    expect(layout.value).not.toBe(before);
  });

  it.each(["retracted", "different body", "different name"] as const)("refuses an unavailable review: %s", async (change) => {
    const ws = await adoptV1();
    await publishV2();
    await mount(h(KitUpdateDialog, { workspace: ws }));
    const before = layout.value;
    const versions = host.kits.get("review")!;
    if (change === "retracted") host.kits.delete("review");
    else if (change === "different body") versions[1].body = versions[0].body;
    else Object.assign(versions[1], { name: "another-kit" });
    await click("Adopt version 2");
    expect(layout.value).toBe(before);
    expect(adoptionOf(ws)?.version).toBe(1);
    expect(button("Try again")).toBeDefined();
  });

  it("cannot adopt from an old review notification after switching workspaces", async () => {
    const ws = await adoptV1();
    await publishV2();
    tree("member", "local:other");
    const before = layout.value;
    const saved = host.layouts.get(ws);
    kitUpdateFor.value = ws;
    await mount(h(KitUpdateDialog, { workspace: ws }));
    host.reads.length = 0;
    await click("Adopt version 2");
    expect(text()).toContain("Switch back to the kit’s workspace");
    expect(host.reads).toEqual([]);
    expect(host.layouts.get(ws)).toBe(saved);
    expect(layout.value).toBe(before);
    expect(adoptionOf(ws)?.version).toBe(1);
  });

  it.each(["close", "switch workspace", "replace adoption"] as const)("does not apply a held read after %s", async (change) => {
    const ws = await adoptV1();
    await publishV2();
    tree("member", ws);
    kitUpdateFor.value = ws;
    await mount(h(KitUpdateDialog, { workspace: ws }));
    const before = layout.value;
    const stored = host.layouts.get(ws);
    let resolve!: () => void;
    host.hold = new Promise<void>((r) => { resolve = r; });
    host.reads.length = 0;

    button("Adopt version 2")!.click();
    button("Adopt version 2")!.click();
    expect(host.reads).toEqual([[T.account, "orgs/acme/kits/review", { cache: "no-store" }]]);
    if (change === "close") {
      kitUpdateFor.value = null;
      render(null, root);
    } else if (change === "switch workspace") tree("member", "local:other");
    else kitAdoptions.value = { [ws]: { ...adoptionOf(ws)!, skippedVersion: 2 } };
    resolve();
    await settle();

    expect(layout.value).toBe(before);
    expect(host.layouts.get(ws)).toBe(stored);
    expect(adoptionOf(ws)?.version).toBe(1);
  });

  it("Keep current changes nothing and the skipped version is not offered again", async () => {
    const ws = await adoptV1();
    await publishV2();
    const stored = JSON.stringify(host.layouts.get(ws));
    await mount(h(KitUpdateDialog, { workspace: ws }));
    await click("Keep current");
    expect(JSON.stringify(host.layouts.get(ws))).toBe(stored);
    expect(adoptionOf(ws)).toMatchObject({ version: 1, skippedVersion: 2 });
    render(null, root);
    await mount(h(KitUpdateDialog, { workspace: ws }));
    expect(text()).toContain("You kept version 1");
    expect(button(/Adopt version/)).toBeUndefined();
  });

  it("an item the person declined stays declined after adopting a newer version", async () => {
    const ws = await adoptV1([AGENT]);
    await publishV2();
    await mount(h(KitUpdateDialog, { workspace: ws }));
    expect(text()).toContain("Still left out, as you chose");
    expect(text()).toContain("Agent");
    await click(/Adopt version 2/);
    expect(adoptionOf(ws)?.declined.apps).toEqual([AGENT]);
    const written = layout.value;
    expect(written.items.map((i) => i.appId)).not.toContain(AGENT);
  });

  it("an update this host cannot apply shows why and cannot be adopted", async () => {
    const ws = await adoptV1();
    await publishV2();
    status.value = { version: "1.2.5" } as never;
    await mount(h(KitUpdateDialog, { workspace: ws }));
    expect(text()).toContain("cannot be applied");
    expect(button(/Adopt version 2/)?.disabled).toBe(true);
    expect(adoptionOf(ws)?.version).toBe(1);
  });

  it("says when the workspace is up to date, and when it was not made from a kit", async () => {
    const ws = await adoptV1();
    await mount(h(KitUpdateDialog, { workspace: ws }));
    expect(text()).toContain("Up to date");
    render(null, root);
    tree("member", "local:plain");
    await mount(h(KitUpdateDialog, { workspace: "local:plain" }));
    expect(text()).toContain("not made from a kit");
  });

  it("does not save or record adoption when a kit's required view disappeared after the update preview", async () => {
    const ws = await adoptV1();
    apps.value = [...apps.value, boardInstall(["pane"])];
    await publishKit(T, "review", "", { layout: boardKit() });
    await mount(h(KitUpdateDialog, { workspace: ws }));
    expect(button(/Adopt version 2/)?.disabled).toBe(false);
    const before = host.layouts.get(ws);
    apps.value = apps.value.map((a) => a.id === BOARD ? boardInstall([]) : a);
    await click(/Adopt version 2/);
    expect(host.layouts.get(ws)).toEqual(before);
    expect(adoptionOf(ws)?.version).toBe(1);
    expect(host.created).toHaveLength(1);
    expect(host.switched).toEqual([ws]);
    expect(host.posts).toHaveLength(2);
  });

  it("is keyboard-reachable: Escape closes it and nothing is adopted", async () => {
    const ws = await adoptV1();
    await publishV2();
    kitUpdateFor.value = ws;
    await mount(h(KitUpdateDialog, { workspace: ws }));
    dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(kitUpdateFor.value).toBe(null);
    expect(adoptionOf(ws)?.version).toBe(1);
  });
});

describe("dialog accessibility", () => {
  it("every dialog is a labelled modal with buttons that have names", async () => {
    await publishV1();
    for (const el of [h(KitPublishDialog, {}), h(KitBrowseDialog, {})]) {
      await mount(el);
      const d = dialog()!;
      expect(d.getAttribute("aria-modal") ?? document.body.querySelector('[aria-modal="true"]')?.getAttribute("aria-modal")).toBe("true");
      expect(d.getAttribute("aria-label") ?? d.getAttribute("aria-labelledby")).toBeTruthy();
      for (const b of d.querySelectorAll("button")) expect((b.textContent ?? "").trim() || b.getAttribute("aria-label")).toBeTruthy();
      render(null, root);
    }
  });
});

