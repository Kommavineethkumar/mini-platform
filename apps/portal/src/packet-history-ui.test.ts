// @vitest-environment happy-dom
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessReviews } from "./sections/AccessReviews";
import { PacketHistory } from "./sections/PacketHistory";
import { Shared, SnapshotSheet } from "./sections/Shared";
import { ProjectHome } from "./sections/ProjectHome";
import { rollupProjects } from "./projects";
import type { MeWorkspace } from "./types";
import { ConfirmHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import { comparePacketEntries } from "./packetComparison";
import { packetOf } from "./collab";
import { projectPinParams } from "./projectScope";

const fx = vi.hoisted(() => ({ navParams: {} as Record<string, string>, projectWorkspaces: null as MeWorkspace[] | null, go: vi.fn(), membershipCallbacks: null as Set<() => void> | null, portalOrigin: "https://fixture.invalid" as string | undefined, orgRole: "member", role: "member", request: vi.fn(), fresh: vi.fn(), openView: vi.fn(), user: "reader", orgId: "org", account: "reader-account", active: new Set<(shown: boolean) => void>(), store: new Map<string, unknown>() }));
vi.mock("./session", () => ({ useSession: () => ({
  nav: { params: fx.navParams }, account: fx.account, portalOrigin: fx.portalOrigin, portalHost: "fixture.invalid", role: fx.role, me: { user: { id: fx.user } },
  org: { id: fx.orgId, role: fx.orgRole, workspaces: fx.projectWorkspaces ?? [{ id: "alpha", name: "Alpha workspace", projects: [] }, { id: "beta", name: "Beta workspace", projects: [] }] }, nameOf: () => "Author", go: fx.go,
}), useLive: (scopes: readonly string[], callback: () => void) => {
  if (scopes.includes("members") && scopes.includes("tree")) fx.membershipCallbacks?.add(callback);
} }));
vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: { request: fx.fresh, context: { workspace:"scope-workspace" },
    kv: {
      get: async (key: string, workspace?: string) => workspace === "scope-workspace" ? fx.store.get(key) : undefined,
      compareExchange: async (key: string, before: unknown, next: unknown, workspace?: string) => {
        if (workspace !== "scope-workspace" || JSON.stringify(fx.store.get(key)) !== JSON.stringify(before)) return false;
        if (next === undefined) fx.store.delete(key); else fx.store.set(key,next);
        return true;
      },
    },
    portal: { request: fx.request }, ui: { openView: fx.openView }, onActive: (fn: (shown: boolean) => void) => {
    fx.active.add(fn); fn(true); return () => { fx.active.delete(fn); };
  } },
}));

function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const root = document.createElement("div");
const packet = "stable-packet-fixture";
const history = `/projects/project/research-packets/${packet}`;
const snapshots = (rev: number) => ({
  snapshot: { id: `snap_${rev}`, title: "Research", kind: "report", orgId: "org", projectId: "project",
    createdBy: { id: "author", name: "Author" }, packetLineage: { packetId: packet, revision: rev } },
  content: JSON.stringify({ type: "research-packet", title: "Research", entries: [{ title: "Source", url: "https://example.test", excerpt: `Exact excerpt number ${rev}` }], revision: rev }),
});
const item = (n: number, readable: boolean) => ({ snapshotId: `snap_${n}`, revision: n, readable, publishedAt: 1_760_000_000_000 + n });
let unavailable: boolean, latestReadable: boolean, revokeRevisionOne: boolean;

beforeEach(() => {
  fx.navParams = {}; fx.projectWorkspaces = null; fx.portalOrigin = "https://fixture.invalid"; fx.membershipCallbacks = null; fx.go.mockReset();
  fx.role = "member";
  fx.orgRole = "member";
  unavailable = false; latestReadable = false; revokeRevisionOne = false; fx.user = "reader"; fx.orgId = "org"; fx.account = "reader-account"; fx.openView.mockClear();
  setAccount("reader-account"); fx.store.clear();
  fx.fresh.mockReset().mockImplementation(async (method: string, path: string, body?: unknown) => {
    const [, , , , account, ...route] = path.split("/");
    return fx.request(decodeURIComponent(account), method, `/${route.join("/")}`, body);
  });
  fx.request.mockReset().mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("History must never write.");
    if (path === history) {
      if (unavailable) throw { code: "not_found", status: 404, message: "History not available." };
      return { packetId: packet, revisions: latestReadable ? [item(2, true), item(1, true)] : [item(3, false), item(2, true)], nextBefore: latestReadable ? null : 2 };
    }
    if (path === `${history}?before=2`) return { packetId: packet, revisions: [item(1, true)], nextBefore: null };
    if (path === "/snapshots/snap_1") {
      if (revokeRevisionOne) throw { code: "not_found", status: 404, message: "Gone." };
      return snapshots(1);
    }
    if (path === "/snapshots/snap_2") return snapshots(2);
    if (path === "/snapshots/legacy") {
      const legacy = snapshots(1);
      return { ...legacy, snapshot: { ...legacy.snapshot, id: "legacy", packetLineage: undefined },
        content: JSON.stringify({ ...JSON.parse(legacy.content), packetLineage: legacy.snapshot.packetLineage }) };
    }
    return { snapshots: [] };
  });
});

afterEach(() => { render(null, root); clearPortalGetCache(); setAccount(""); });

function Viewer({ initial }: { initial: string }) {
  const [id, setId] = useState(initial);
  return h(SnapshotSheet, { key: JSON.stringify([fx.account, fx.orgId, id]), id, onOpen: setId, onClose: () => {}, onDelete: async () => false });
}
const waitText = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
// The snapshot filters: "Kind" is always in view, "Where" sits in the "More options" fold (still mounted).
const whereSelect = () => {
  const label = [...root.querySelectorAll("label")].find((l) => l.textContent === "Where");
  return label ? root.querySelector<HTMLSelectElement>(`select[id="${label.getAttribute("for")}"]`) : null;
};
async function click(label: string) {
  const btn = button(label);
  expect(btn, label).toBeDefined();
  await act(async () => { btn?.click(); });
}

it("does not publish an organization skill from its canceled editor", async () => {
  fx.role = "admin";
  fx.navParams = { tab: "skills" };
  fx.request.mockImplementation(async (_account, method, _path, body) =>
    method === "POST" ? { skill: { ...body, version: 1, publishedAt: 1 } } : { skills: [] });
  await act(async () => render(h(Shared, null), root));
  const editor = () => root.querySelector('[role="dialog"][aria-label="New team skill"]') ??
    [...root.querySelectorAll('[role="dialog"]')].find(d => d.textContent?.includes("New team skill"));
  const action = (label: string) => need([...need(editor(), "skill editor").querySelectorAll("button")]
    .find(b => b.textContent?.trim() === label), label);
  const open = async () => {
    await vi.waitFor(() => expect(button("New skill")?.disabled).toBe(false));
    await click("New skill");
    await act(() => {
      const name = need(need(editor(), "skill editor").querySelector("input"), "skill name");
      const body = need(need(editor(), "skill editor").querySelector("textarea"), "skill body");
      name.value = "fixture-skill";
      name.dispatchEvent(new Event("input", { bubbles: true }));
      body.value = "Use the reviewed release notes.";
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const posts = () => fx.request.mock.calls.filter(c => c[1] === "POST");
  await open();
  await act(async () => { const old = action("Publish v1"); action("Cancel").click(); old.click(); });
  expect(posts()).toEqual([]);
  await open();
  const instructions = need(need(editor(), "skill editor").querySelector("textarea"), "skill body");
  await act(async () => {
    const publish = action("Publish v1");
    instructions.value = "Use only the approved changelog.";
    instructions.dispatchEvent(new Event("input", { bubbles: true }));
    publish.click();
    publish.click();
  });
  expect(posts()).toHaveLength(1);
  expect(posts()[0]?.[3]).toMatchObject({ name: "fixture-skill", body: "Use only the approved changelog." });
});

it("publishes only finished team skill instructions, including before the final input event", async () => {
  fx.role = "admin";
  fx.navParams = { tab: "skills" };
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (method === "GET") return { skills: [] };
    expect([method, path]).toEqual(["POST", "/orgs/org/skills"]);
    return { skill: { ...body, version: 1, publishedAt: 1 } };
  });
  await act(() => render(h(Shared, null), root));
  await vi.waitFor(() => expect(button("New skill")?.disabled).toBe(false));
  await click("New skill");
  const editor = need(root.querySelector('[role="dialog"][aria-label="New team skill"]'), "skill editor");
  const name = need(editor.querySelector("input"), "skill name");
  const body = need(editor.querySelector("textarea"), "skill instructions");
  const publish = need([...editor.querySelectorAll("button")].find(b => b.textContent?.trim() === "Publish v1"), "Publish");
  await act(() => {
    name.value = "fixture-meeting-notes";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    body.value = "Original fixture text.";
    body.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const posts = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  await act(() => {
    body.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    body.value = "ka";
    body.dispatchEvent(new Event("input", { bubbles: true }));
    publish.click();
  });
  expect(posts(), "Do not publish team skill text while it is being composed").toEqual([]);
  const complete = "会議の要点をまとめる。";
  await act(() => {
    body.value = complete;
    body.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(posts()).toEqual([]);
    publish.click(); publish.click();
  });
  expect(posts()).toHaveLength(1);
  expect(posts()[0]?.[3]).toMatchObject({ name: "fixture-meeting-notes", body: complete });
});

it("records an access removal only with the finished reason and never after Cancel", async () => {
  const member = { userId: "member-a", name: "Fixture member", email: "member@example.test", role: "member" };
  const review = { id: "review-a", title: "Fixture access review", status: "open", scopeKind: "org", createdAt: 1, items: [member] };
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return {};
    return path === "/access-reviews/review-a" ? review : { reviews: [review] };
  });
  await act(async () => render(h(AccessReviews, { org: "org" }), root));
  const row = () => [...root.querySelectorAll("button")].find(b => b.textContent?.includes(review.title));
  await vi.waitFor(() => expect(row()).toBeDefined());
  await act(async () => { row()?.click(); });
  const openDecision = async () => {
    await vi.waitFor(() => expect(button("Remove")).toBeDefined());
    await click("Remove");
    const reason = need(root.querySelector("textarea"), "reason");
    await act(() => { reason.value = "Fixture moved to another team"; reason.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const posts = () => fx.request.mock.calls.filter(c => c[1] === "POST");
  await openDecision();
  await act(async () => { const old = need(button("Record removal"), "record"); need(button("Cancel"), "cancel").click(); old.click(); });
  expect(posts()).toEqual([]);
  await openDecision();
  const record = need(button("Record removal"), "record");
  const reason = need(root.querySelector("textarea"), "reason");
  await act(async () => {
    reason.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    reason.value = "Partial reason";
    reason.dispatchEvent(new Event("input", { bubbles: true }));
    record.click();
  });
  expect(posts()).toEqual([]);
  await act(async () => {
    reason.value = "Final reviewed reason";
    reason.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    record.click();
    record.click();
  });
  expect(posts()).toEqual([["reader-account", "POST", "/access-reviews/review-a/items/member-a/decide",
    { decision: "remove", note: "Final reviewed reason" }]]);
});

it.each(["review", "organisation"] as const)("does not open an access review for a different %s", async mismatch => {
  const review = { id: "review-a", orgId: "org", title: "Selected access review", status: "open", scopeKind: "org", createdAt: 1,
    items: [{ userId: "member-a", name: "Expected teammate", decision: "remove", note: "Moved teams" }] };
  const different = { ...review, id: mismatch === "review" ? "review-b" : review.id, orgId: mismatch === "organisation" ? "other" : review.orgId,
    title: "Other access review", items: [{ ...review.items[0], name: "Unrelated teammate" }] };
  let exact = false;
  fx.request.mockImplementation(async (_account, _method, path) =>
    path === "/access-reviews/review-a" ? (exact ? review : different) : { reviews: [review] });
  await act(() => render(h(AccessReviews, { org: "org" }), root));
  const row = () => [...root.querySelectorAll("button")].find(b => b.textContent?.includes(review.title));
  await vi.waitFor(() => expect(row()).toBeDefined());
  await act(() => row()?.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not return this access review."));
  expect(root.textContent).not.toContain("Unrelated teammate");
  expect(button("Close review")).toBeUndefined();
  expect(fx.request.mock.calls.some(([, method]) => method === "POST")).toBe(false);

  exact = true;
  await click("Try again");
  await vi.waitFor(() => expect(button("Close review")?.disabled).toBe(false));
});

it("does not finalize an access review when its sheet is dismissed before confirmation", async () => {
  const review = { id: "review-a", title: "Fixture access review", status: "open", scopeKind: "org", createdAt: 1, items: [
    { userId: "member-a", name: "Fixture member", decision: "remove", note: "Fixture moved to another team" },
  ] };
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { ...review, status: "closed" };
    return path === "/access-reviews/review-a" ? review : { reviews: [review] };
  });
  await act(async () => render(h("div", null, h(ConfirmHost, null), h(AccessReviews, { org: "org" })), root));
  const row = () => [...root.querySelectorAll("button")].find(b => b.textContent?.includes(review.title));
  await vi.waitFor(() => expect(row()).toBeDefined());
  const open = async () => {
    await act(async () => { row()?.click(); });
    await vi.waitFor(() => expect(button("Close review")?.disabled).toBe(false));
    await click("Close review");
  };
  const action = () => [...(root.querySelector('[role="dialog"][aria-label="Close this review?"]')
    ?.querySelectorAll("button") ?? [])].find(el => el.textContent?.trim() === "Close review");
  const posts = () => fx.request.mock.calls.filter(c => c[1] === "POST");
  await open();
  const dismiss = need(root.querySelector<HTMLButtonElement>('.mini-sheet button[aria-label="Close"]'), "dismiss sheet");
  const old = need(action(), "close confirmation");
  await act(async () => { dismiss.click(); old.click(); });
  expect(posts()).toEqual([]);
  await open();
  await act(async () => { need(action(), "fresh close confirmation").click(); });
  expect(posts()).toHaveLength(1);
  expect(posts()[0]?.[2]).toBe("/access-reviews/review-a/close");
});

function fixtureRequest() {
  const request = fx.request.getMockImplementation();
  if (!request) throw new Error("The packet request fixture is missing.");
  return request;
}

it("opens an exact older snapshot and never offers to open an unavailable one", async () => {
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Most recent");
  expect(root.textContent).toContain("Viewing revision 2");
  expect(root.textContent).toContain("Unavailable");
  expect(button("Open revision 3")).toBeUndefined();
  expect(root.textContent).toContain("Exact excerpt number 2");
  await click("Older revisions");
  await waitText("Open revision 1");
  expect(fx.request).toHaveBeenCalledWith("reader-account", "GET", `${history}?before=2`, undefined);
  await click("Open revision 1");
  await waitText("Exact excerpt number 1");
  expect(root.textContent).not.toContain("Exact excerpt number 2");
  expect(root.textContent).toContain("Viewing revision 1");
  expect(fx.request).toHaveBeenCalledWith("reader-account", "GET", "/snapshots/snap_1", undefined);
  expect(fx.request.mock.calls.every((c) => c[1] === "GET")).toBe(true);
});

it("returns just one newer packet page when Newer revisions is clicked twice before repaint", async () => {
  const original = fixtureRequest();
  fx.request.mockImplementation(async (...args) => args[2] === history
    ? { packetId: packet, revisions: [item(6, true), item(4, true)], nextBefore: 4 }
    : args[2] === `${history}?before=4`
      ? { packetId: packet, revisions: [item(3, true), item(2, true)], nextBefore: 2 }
      : original(...args));
  const onOpen = vi.fn();
  await act(() => render(h(PacketHistory, { account: "reader-account", project: "project",
    lineage: { packetId: packet, revision: 5 }, opened: "snap_5", onOpen }), root));
  await waitText("Open revision 6");
  await click("Older revisions");
  await waitText("Open revision 3");
  await click("Older revisions");
  await waitText("Open revision 1");

  const newer = need(button("Newer revisions"), "Newer revisions");
  await act(async () => { newer.click(); newer.click(); });
  await waitText("Open revision 3");
  expect(button("Open revision 6")).toBeUndefined();
  await click("Newer revisions");
  await waitText("Open revision 6");
  expect(button("Newer revisions")).toBeUndefined();
  expect(onOpen).not.toHaveBeenCalled();
  expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
    ["GET", history], ["GET", `${history}?before=4`], ["GET", `${history}?before=2`],
  ]);
});

it("keeps focused packet paging at the history heading without moving later focus", async () => {
  const original = fixtureRequest();
  let release!: (page: unknown) => void;
  const older = new Promise(resolve => { release = resolve; });
  const previous = { packetId: packet, revisions: [item(1, true)], nextBefore: null };
  fx.request.mockImplementation(async (...args) => args[2] === `${history}?before=2` ? older : original(...args));
  const onOpen = vi.fn();
  document.body.append(root);
  try {
    await act(() => render(h("div", {}, h("button", { type: "button" }, "Outside history"),
      h(PacketHistory, { account: "reader-account", project: "project", lineage: { packetId: packet, revision: 2 }, opened: "snap_2", onOpen })), root));
    await waitText("Older revisions");
    const heading = [...root.querySelectorAll("h3")].find(el => el.textContent === "Packet version history");
    const outside = need(button("Outside history"), "outside focus target");
    const page = async (label: string) => {
      const control = need(button(label), label);
      control.focus();
      expect(document.activeElement).toBe(control);
      await act(() => { control.click(); });
      expect(document.activeElement?.closest("h3")).toBe(heading);
    };
    await page("Older revisions");
    await vi.waitFor(() => expect(fx.request).toHaveBeenCalledWith("reader-account", "GET", `${history}?before=2`, undefined));
    expect(button("Open revision 1")).toBeUndefined();
    outside.focus();
    await act(async () => { release(previous); await older; });
    await waitText("Open revision 1");
    expect(document.activeElement).toBe(outside);

    await page("Newer revisions");
    await waitText("Older revisions");
    outside.focus();
    await act(() => { need(button("Older revisions"), "Older revisions").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
    await waitText("Open revision 1");
    expect(document.activeElement).toBe(outside);
    expect(onOpen).not.toHaveBeenCalled();
    expect(fx.openView).not.toHaveBeenCalled();
    expect(fx.request.mock.calls).toEqual([
      ["reader-account", "GET", history, undefined],
      ["reader-account", "GET", `${history}?before=2`, undefined],
    ]);
  } finally {
    release(previous);
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not infer a version history from lineage-shaped data embedded in a legacy body", async () => {
  await act(async () => { render(h(Viewer, { initial: "legacy" }), root); });
  await waitText("Exact excerpt number 1");
  expect(root.textContent).not.toContain("Packet version history");
  expect(fx.request.mock.calls.every((c) => !c[2].includes("/research-packets/"))).toBe(true);
});

it("does not offer stale open buttons after the history stops being available", async () => {
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Older revisions");
  unavailable = true;
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["snapshots"] } })); });
  await waitText("History not available.");
  expect(button("Older revisions")).toBeUndefined();
});

it("lets only the author of the newest readable version open a Browser revision draft", async () => {
  latestReadable = true;
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Most recent");
  expect(button("Revise this packet")).toBeUndefined();
  fx.user = "author";
  await act(async () => { render(null, root); render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Revise this packet");
  await click("Revise this packet");
  expect(fx.openView).toHaveBeenCalledWith({
    app: "dev.mini.browser", view: "main", slot: "pane", newInstance: true,
    params: { revisePacket: { account: "reader-account", projectId: "project", snapshotId: "snap_2", packetId: packet, revision: 2 } },
  });
  expect(fx.request.mock.calls.every((c) => c[1] === "GET")).toBe(true);
});

it("compares two explicitly chosen revisions from different pages and clears a revoked comparison", async () => {
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Older revisions");
  expect(button("Compare with revision 3")).toBeUndefined();
  expect(fx.request.mock.calls.some((c) => c[2] === "/snapshots/snap_1")).toBe(false);
  await click("Older revisions");
  await waitText("Compare with revision 1");
  const readsBefore = fx.request.mock.calls.length;
  await click("Compare with revision 1");
  await waitText("Excerpt changed");
  const comparison = () => root.querySelector('[aria-label="Packet revision comparison"]');
  expect(comparison()?.textContent).toContain("Before: Exact excerpt number 1");
  expect(comparison()?.textContent).toContain("After: Exact excerpt number 2");
  expect(comparison()?.querySelector("a")).toBeNull();
  expect(root.textContent).toContain("Viewing revision 2");
  expect(fx.request.mock.calls.slice(readsBefore).map(([account, method, path]) => [account, method, path])).toEqual([
    ["reader-account", "GET", "/snapshots/snap_1"], ["reader-account", "GET", "/snapshots/snap_2"],
  ]);
  revokeRevisionOne = true;
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["snapshots"] } })); });
  await waitText("Revision 1 is unavailable or could not be confirmed.");
  expect(comparison()?.textContent).not.toContain("Exact excerpt number 1");
  expect(comparison()?.textContent).not.toContain("Exact excerpt number 2");
  expect(fx.request.mock.calls.every((c) => c[1] === "GET")).toBe(true);
});

it("describes relative packet order changes even when a matched position stays the same", async () => {
  latestReadable = true;
  const request = fixtureRequest();
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && (path === "/snapshots/snap_1" || path === "/snapshots/snap_2")) {
      const revision = path.endsWith("1") ? 1 : 2;
      const letters = revision === 1 ? ["A", "B", "C"] : ["X", "B", "A"];
      return { ...snapshots(revision), content: JSON.stringify({
        type: "research-packet", title: "Research", revision,
        entries: letters.map(letter => ({ title: `Source ${letter}`, url: `https://fixture.test/${letter}` })),
      }) };
    }
    return request(account, method, path, body);
  });
  await act(() => render(h(Viewer, { initial: "snap_2" }), root));
  await waitText("Compare with revision 1");
  const before = fx.request.mock.calls.length;
  await click("Compare with revision 1");
  const comparison = () => root.querySelector('[aria-label="Packet revision comparison"]');
  await vi.waitFor(() => expect(comparison()?.querySelector('[aria-label="Changed entries"]')).not.toBeNull());
  const changed = [...(comparison()?.querySelectorAll('[aria-label="Changed entries"] > li') ?? [])];
  const line = (label: string) => changed.find(row => row.querySelector("b")?.textContent === label)?.querySelector("p")?.textContent;
  expect(line("Source B")).toBe("Relative order changed; still at position 2.");
  expect(line("Source A")).toBe("Order changed: position 1 → 3");
  expect(comparison()?.querySelector('[aria-label="Added entries"]')?.textContent).toContain("Source X");
  expect(comparison()?.querySelector('[aria-label="Removed entries"]')?.textContent).toContain("Source C");
  expect(fx.request.mock.calls.slice(before)).toEqual([
    ["reader-account", "GET", "/snapshots/snap_1", undefined], ["reader-account", "GET", "/snapshots/snap_2", undefined],
  ]);
  expect(fx.openView).not.toHaveBeenCalled();
});

it("rechecks the exact comparison on return even when the Portal event was missed", async () => {
  latestReadable = true;
  const request = fixtureRequest();
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (revokeRevisionOne && path === "/snapshots/snap_1") await held;
    return request(account, method, path, body);
  });
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Compare with revision 1");
  await click("Compare with revision 1");
  await waitText("Excerpt changed");
  revokeRevisionOne = true;
  const before = fx.request.mock.calls.length;
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const comparison = () => root.querySelector('[aria-label="Packet revision comparison"]');
  expect(comparison()?.textContent).not.toContain("Exact excerpt");
  expect(fx.request.mock.calls.slice(before).map(([account, method, path]) => [account, method, path])).toEqual([
    ["reader-account", "GET", "/snapshots/snap_1"], ["reader-account", "GET", "/snapshots/snap_2"],
  ]);
  finish();
  await waitText("Revision 1 is unavailable or could not be confirmed.");
  expect(comparison()?.textContent).not.toContain("Exact excerpt");
  expect(fx.openView).not.toHaveBeenCalled();
});

it("does not match ambiguous same-address excerpts and reports real order changes among matched entries", () => {
  const entries = (items: { url: string; title: string; excerpt?: string }[]) => {
    const packet = packetOf({ type: "research-packet", entries: items });
    if (!packet) throw new Error("The packet fixture could not be read.");
    return packet.entries;
  };
  const a = { url: "https://fixture.test/one", title: "Same title" };
  const b = { url: "https://fixture.test/two", title: "Same title" };
  const dup = { url: "https://fixture.test/duplicate", title: "Same title" };
  const old = entries([a, b, { ...dup, excerpt: "unchanged" }, { ...dup, excerpt: "not a match" }]);
  const current = entries([b, a, { ...dup, excerpt: "unchanged" }, { ...dup, excerpt: "a separate claim" }]);
  const compared = comparePacketEntries(old, current);
  expect(compared.changed.map((row) => [row.after.entry.url, row.reordered, row.changed])).toEqual([
    [b.url, true, []], [a.url, true, []],
  ]);
  expect(compared.added.map((r) => [r.entry.excerpt, r.ambiguous])).toEqual([["a separate claim", true]]);
  expect(compared.removed.map((r) => [r.entry.excerpt, r.ambiguous])).toEqual([["not a match", true]]);
  const identicalDuplicates = entries([dup, dup]);
  expect(comparePacketEntries(identicalDuplicates, identicalDuplicates)).toEqual({ added: [], removed: [], changed: [] });
  expect(comparePacketEntries(old, entries([{ url: "https://fixture.test/new", title: "First" },
    a, b, { ...dup, excerpt: "unchanged" }, { ...dup, excerpt: "not a match" }])).changed).toEqual([]);
});

it("does not compare a readable response from a different project or packet", async () => {
  latestReadable = true;
  const request = fixtureRequest();
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (path === "/snapshots/snap_1") {
      const reply = snapshots(1);
      return { ...reply, snapshot: { ...reply.snapshot, projectId: "different-project",
        packetLineage: { packetId: "different-packet-fixture", revision: 1 } } };
    }
    return request(account, method, path, body);
  });
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Compare with revision 1");
  await click("Compare with revision 1");
  await waitText("Revision 1 is unavailable or could not be confirmed.");
  const comparison = root.querySelector('[aria-label="Packet revision comparison"]');
  expect(comparison?.textContent).not.toContain("Exact excerpt number 1");
  expect(root.textContent).toContain("Viewing revision 2");
});

it("drops an in-flight comparison on account change and does not repeat it in the new account", async () => {
  latestReadable = true;
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const request = fixtureRequest();
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (account === "reader-account" && path === "/snapshots/snap_1") await waiting;
    return request(account, method, path, body);
  });
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Compare with revision 1");
  await click("Compare with revision 1");
  expect(root.querySelector('[aria-label="Packet revision comparison"]')).toBeTruthy();
  fx.account = "other-account";
  setAccount(fx.account);
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  finish();
  await waitText("Viewing revision 2");
  expect(root.querySelector('[aria-label="Packet revision comparison"]')).toBeNull();
  expect(root.textContent).not.toContain("Exact excerpt number 1");
  expect(fx.request.mock.calls.some(([account, , path]) => account === "other-account" && path === "/snapshots/snap_1")).toBe(false);
});

it("stops showing both excerpts when the loaded revision expires without an event from Portal", async () => {
  latestReadable = true;
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const request = fixtureRequest();
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (path === "/snapshots/snap_1") {
      const reply = snapshots(1);
      return { ...reply, snapshot: { ...reply.snapshot, expiresAt: now + 60_000 } };
    }
    return request(account, method, path, body);
  });
  try {
    await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
    await waitText("Compare with revision 1");
    await click("Compare with revision 1");
    await waitText("Before: Exact excerpt number 1");
    const reads = fx.request.mock.calls.length;
    clock.mockReturnValue(now + 60_001);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitText("Revision 1 expired. No comparison is shown.");
    const comparison = root.querySelector('[aria-label="Packet revision comparison"]');
    expect(comparison?.textContent).not.toContain("Exact excerpt");
    expect(root.textContent).toContain("Viewing revision 2");
    expect(fx.request.mock.calls).toHaveLength(reads);
  } finally { clock.mockRestore(); }
});

it("shows each unpaired duplicate's saved evidence under its own revision", async () => {
  latestReadable = true;
  const request = fixtureRequest();
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (path === "/snapshots/snap_1" || path === "/snapshots/snap_2") {
      const n = path.endsWith("1") ? 1 : 2;
      const reply = snapshots(n);
      return { ...reply, content: JSON.stringify({ ...JSON.parse(reply.content), entries: [
        { title: "Same title", url: "https://fixture.invalid/duplicate", kind: "quote", excerpt: "Shared unchanged excerpt" },
        { title: "Same title", url: "https://fixture.invalid/duplicate", kind: n === 1 ? "quote" : "claim",
          note: n === 1 ? "Former note" : "New note", excerpt: n === 1 ? "Removed quote" : "New separate claim" },
      ] }) };
    }
    return request(account, method, path, body);
  });
  await act(async () => { render(h(Viewer, { initial: "snap_2" }), root); });
  await waitText("Compare with revision 1");
  await click("Compare with revision 1");
  await waitText("Same address appears more than once.");
  const details = (label: string) => {
    const group = root.querySelector<HTMLDetailsElement>(`ul[aria-label="${label}"] details`);
    if (!group) throw new Error(`The ${label} details are missing.`);
    return group;
  };
  const added = details("Added entries"), removed = details("Removed entries");
  expect(added.open).toBe(false);
  expect(removed.open).toBe(false);
  expect(added.querySelector("summary")?.textContent).toContain("revision 2, entry 2");
  expect(removed.querySelector("summary")?.textContent).toContain("revision 1, entry 2");
  expect(added.querySelector("dl")?.textContent).toContain("New separate claim");
  expect(added.querySelector("dl")?.textContent).toContain("Unverified claim");
  expect(removed.querySelector("dl")?.textContent).toContain("Removed quote");
  expect(removed.querySelector("dl")?.textContent).toContain("Former note");
  expect(added.textContent).not.toContain("Removed quote");
  expect(removed.textContent).not.toContain("Shared unchanged excerpt");
  expect(root.querySelector('ul[aria-label="Changed entries"]')).toBeNull();
});

it.skipIf(!process.env.MINI_P92_FIXTURE)("compares published packets, then drops an unavailable revision on a real Portal", async () => {
  const f = JSON.parse(process.env.MINI_P92_FIXTURE ?? "{}") as Record<"base" | "first" | "second" | "reader" | "author" | "uid" | "org", string> & { expire?: boolean; details?: boolean };
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1") throw new Error("The packet fixture must use loopback.");
  const portal = async (method: "GET" | "DELETE", path: string, token: string) => {
    const url = new URL(`/portal/v1/${path.replace(/^\/+/, "")}`, base);
    const res = await fetch(url, { method, redirect: "error", headers: { Authorization: `Bearer ${token}` } });
    const payload = await res.json();
    if (!res.ok) throw { ...payload.error, status: res.status };
    return payload;
  };
  fx.user = f.uid;
  fx.orgId = f.org;
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    expect(account).toBe("reader-account");
    expect(method).toBe("GET");
    return portal("GET", path, f.reader);
  });
  await act(async () => { render(h(Viewer, { initial: f.second }), root); });
  await waitText("Compare with revision 1");
  await click("Compare with revision 1");
  await waitText("Excerpt changed");
  const comparison = () => root.querySelector('[aria-label="Packet revision comparison"]');
  expect(comparison()?.textContent).toContain("Before: Exact saved excerpt one");
  expect(comparison()?.textContent).toContain("After: Exact saved excerpt two");
  expect(comparison()?.querySelector("a")).toBeNull();
  if (f.details) {
    const added = comparison()?.querySelector('ul[aria-label="Added entries"] details');
    const removed = comparison()?.querySelector('ul[aria-label="Removed entries"] details');
    expect(added?.querySelector("summary")?.textContent).toContain("revision 2, entry 3");
    expect(added?.textContent).toContain("New same-address claim");
    expect(added?.textContent).toContain("Unverified claim");
    expect(removed?.querySelector("summary")?.textContent).toContain("revision 1, entry 3");
    expect(removed?.textContent).toContain("Retired same-address quote");
  }
  if (f.expire) {
    const calls = fx.request.mock.calls.length;
    await vi.waitFor(() => expect(comparison()?.textContent).toContain("Revision 1 expired. No comparison is shown."), { timeout: 8500 });
    expect(fx.request.mock.calls).toHaveLength(calls);
    await expect(portal("GET", `/snapshots/${f.first}`, f.reader)).rejects.toMatchObject({ status: 404 });
  } else {
    await act(async () => { fx.active.forEach(fn => { fn(false); }); });
    await portal("DELETE", `/orgs/${f.org}/snapshots/${f.first}`, f.author);
    const reads = fx.request.mock.calls.length;
    await act(async () => { fx.active.forEach(fn => { fn(true); }); });
    await vi.waitFor(() => expect(fx.request.mock.calls.slice(reads).map(([,method,path]) => [method,path])).toEqual([
      ["GET", `/snapshots/${f.first}`], ["GET", `/snapshots/${f.second}`],
    ]));
    await waitText("Revision 1 is unavailable or could not be confirmed.");
  }
  expect(comparison()?.textContent).not.toContain("Exact saved excerpt");
  expect(root.textContent).toContain("Viewing revision 2");
  expect(fx.openView).not.toHaveBeenCalled();
}, 12000);

it.skipIf(!process.env.MINI_P150_FIXTURE)("recovers a private packet correction after reopening on a real Portal", async () => {
  const f = JSON.parse(process.env.MINI_P150_FIXTURE ?? "{}") as Record<"base" | "snapshot" | "newer" | "reader" | "author" | "neighbor" | "uid" | "ownerId" | "neighborId" | "org" | "path", string>;
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1") throw new Error("Use a disposable loopback Portal.");
  const http = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(new URL(`/portal/v1${path}`, base), { method, redirect:"error",
      headers:{ Authorization:`Bearer ${token}`, "content-type":"application/json" }, body:body === undefined ? undefined : JSON.stringify(body) });
    const value = await res.json();
    if (!res.ok) throw { ...value.error, status:res.status };
    return value;
  };
  let posts = 0, responsePosts = 0, corruptReceipt = false;
  fx.request.mockImplementation(async (account, method, path, body) => {
    const value = await http(account === "reader-account" ? f.reader : account === "author-account" ? f.author : f.neighbor, method, path, body);
    if (method === "POST" && path.endsWith("/corrections")) {
      posts++;
      throw new Error("Fixture dropped a successful correction response.");
    }
    if (method === "POST" && path.endsWith("/response")) {
      responsePosts++;
      throw new Error("Fixture dropped the successful author response.");
    }
    if (corruptReceipt && path.includes("/correction-requests/")) return { ...value,
      correction: { ...value.correction, snapshotId:"wrong-snapshot" } };
    return value;
  });
  const show = async (account: string, user: string, snapshot = f.snapshot) => {
    fx.account = account; fx.user = user; fx.orgId = f.org; setAccount(account);
    await act(async () => { render(null,root); render(h(Viewer,{ initial:snapshot }),root); });
    await waitText("Read correction requests");
  };
  await show("reader-account", f.uid);
  await click("Read correction requests");
  await waitText("No correction requests on this revision.");
  await waitText("Review correction request");
  const note = "Please check the date in the release comparison.";
  const edit = need(root.querySelector("textarea"), "textarea");
  await act(async () => { edit.value = note; edit.dispatchEvent(new Event("input", { bubbles:true })); });
  await click("Review correction request");
  await waitText("about revision 1");
  expect(posts).toBe(0);
  await click("Send correction request");
  await waitText("Check the saved correction before sending again.");
  expect(posts).toBe(1);
  expect(fx.store.size).toBe(1);
  expect(JSON.stringify([...fx.store.values()])).not.toContain(note);

  await show("neighbor-account", f.neighborId);
  expect(button("Check saved correction")).toBeUndefined();
  await click("Read correction requests");
  await waitText("No correction requests on this revision.");
  expect(root.textContent).not.toContain(note);

  await show("reader-account", f.uid);
  await waitText("Check saved correction");
  corruptReceipt = true;
  await click("Check saved correction");
  await waitText("Check the saved correction before sending again.");
  expect(fx.store.size).toBe(1);
  corruptReceipt = false;
  await click("Check saved correction");
  await waitText("Correction request saved. The packet is unchanged.");
  expect(root.textContent).toContain(note);
  expect(fx.store.size).toBe(0);
  expect(posts).toBe(1);

  await show("author-account", f.ownerId);
  await click("Read correction requests");
  await waitText(note);
  expect(button("Review correction request")).toBeUndefined();
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(root.textContent).not.toContain(note);
  await click("Read correction requests");
  await waitText(note);
  await click("Acknowledge request");
  expect(responsePosts).toBe(0);
  await click("Confirm acknowledgment");
  await waitText("Mini could not confirm the response. Check the saved response before trying again.");
  expect(responsePosts).toBe(1);
  expect(button("Acknowledge request")).toBeUndefined();
  await click("Check saved response");
  await waitText("Acknowledged. This response did not edit the packet.");
  expect(responsePosts).toBe(1);
  await show("reader-account", f.uid);
  await click("Read correction requests");
  await waitText("Acknowledged. This response did not edit the packet.");
  expect(button("Acknowledge request")).toBeUndefined();
  await show("author-account", f.ownerId);
  await click("Read correction requests");
  await waitText("Acknowledged. This response did not edit the packet.");
  const original = await http(f.author, "GET", `/snapshots/${f.snapshot}`);
  await http(f.author, "POST", f.path, { baseRevision:1,submissionId:"p150-rendered-next-revision",
    title:"Research",entries:[{title:"Source", url:"https://fixture.test/next"}] });
  await click("Read correction requests");
  await waitText("This is an earlier revision.");
  expect(root.textContent).toContain(note);
  const newer = (await http(f.author,"GET",f.path)).revisions[0].snapshotId;
  await show("author-account", f.ownerId, newer);
  await click("Read correction requests");
  await waitText("No correction requests on this revision.");
  expect(root.textContent).not.toContain(note);
  expect((await http(f.author,"GET",`/snapshots/${f.snapshot}`)).content).toEqual(original.content);
  expect(posts).toBe(1);
  expect(responsePosts).toBe(1);
}, 15000);

it.skipIf(!process.env.MINI_P154_READ_FIXTURE)("opens one verified correction follow-up on a real Portal", async () => {
  const f = JSON.parse(process.env.MINI_P154_READ_FIXTURE ?? "{}") as Record<
    "base" | "original" | "followUp" | "latest" | "reader" | "author" | "neighbor" | "uid" | "ownerId" | "neighborId" | "org", string> & {authorFlow?:boolean; race?:"close-first" | "save-first" | ""};
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw new Error("Use a disposable loopback Portal.");
  let wrongSource = false, wrongTarget = false, hold = false, release = () => {};
  let posts = 0, closes = 0;
  let entered = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  const seen = new Promise<void>(resolve => { entered = resolve; });
  let delayed: {path:string; body:Record<string,unknown>} | undefined;
  const raw = async (token: string, method: string, path: string, body?:unknown) => {
    const res = await fetch(new URL(`/portal/v1${path}`, base), {
      method, redirect:"error", headers:{ Authorization:`Bearer ${token}`, "content-type":"application/json" },
      body:body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await res.json();
    if (!res.ok) throw { ...value.error, status:res.status };
    return value;
  };
  fx.request.mockImplementation(async (account, method, path, body) => {
    const token = account === "reader-account" ? f.reader : account === "author-account" ? f.author : f.neighbor;
    if (method !== "GET") {
      expect(f.authorFlow && method === "POST" && account === "author-account").toBe(true);
      if (path.endsWith("/follow-up")) {
        expect(body).toMatchObject({revision:1,snapshotId:f.original,targetRevision:2,targetSnapshotId:f.followUp});
        posts++;
        if (f.race) {
          expect(body.attemptId).toMatch(/^[a-f0-9-]{36}$/);
          if (posts === 1) { delayed = {path,body:structuredClone(body)}; throw new Error("First attempt has not reached Portal."); }
          expect(body.attemptId).not.toBe(delayed?.body.attemptId);
          return raw(token,method,path,body);
        }
        await raw(token,method,path,body);
        throw new Error("Portal saved the exact link; the response was lost.");
      }
      expect(f.race && delayed && path.endsWith(`/attempts/${delayed.body.attemptId}`)).toBe(true);
      closes++;
      if (f.race === "save-first") await raw(token,"POST",need(delayed, "delayed request").path,need(delayed, "delayed request").body);
      const closeResult = await raw(token,method,path,body);
      if (f.race === "close-first") throw new Error("Portal closed the exact attempt, but the response was lost.");
      return closeResult;
    }
    const value = await raw(token,method,path,body);
    if (!f.race && path.includes("/corrections?")) delete value.followUpAttemptsVersion;
    if (path.includes("/follow-up?")) {
      if (hold) { entered(); await pending; }
      if (wrongSource) return { ...value, snapshotId:f.latest };
      if (wrongTarget) return { ...value, followUp:{ ...value.followUp, targetRevision:3,targetSnapshotId:f.latest } };
    }
    return value;
  });
  const show = async (account: string, user: string) => {
    fx.account = account; fx.user = user; fx.orgId = f.org; setAccount(account);
    await act(async () => { render(null,root); render(h(Viewer,{initial:f.original}),root); });
    await waitText("Read correction requests");
    await click("Read correction requests");
  };
  const countChecks = () => fx.request.mock.calls.filter(([, , path]) => path.includes("/follow-up?")).length;
  const choose = async () => {
    await click("Choose follow-up revision");
    const choiceSelector = '[aria-label="Review follow-up revision"] select';
    await vi.waitFor(() => expect(root.querySelector(choiceSelector)).not.toBeNull());
    const select = root.querySelector<HTMLSelectElement>(choiceSelector);
    expect(select).toBeDefined();
    expect([...need(select, "follow-up select").options].map(o => o.value)).toEqual(["",f.latest,f.followUp]);
    await act(async () => { const sel = need(select, "follow-up select"); sel.value = f.followUp; sel.dispatchEvent(new Event("change",{bubbles:true})); });
    await waitText("correction on revision 1 to revision 2 for review");
    await click("Confirm follow-up");
  };
  try {
    if (f.authorFlow) {
      await show("author-account",f.ownerId);
      await waitText("Choose follow-up revision");
      await choose();

      await waitText("Check the saved follow-up before trying again");
      expect(posts).toBe(1);
      expect(fx.store.size).toBe(1);
      expect(JSON.stringify([...fx.store.values()])).not.toContain("Please check");
      if (f.race) {
        await vi.waitFor(() => expect(button("Check saved follow-up")?.disabled).toBe(false));
        await click("Check saved follow-up");
        await waitText("No follow-up is recorded");
        expect(closes).toBe(0);
        await click("Close pending follow-up");
        await waitText("If the link was already saved, it stays available.");
        expect(closes).toBe(0);
        await click("Confirm close follow-up");
        if (f.race === "close-first") {
          await waitText("Check the saved follow-up before trying again");
          expect(fx.store.size).toBe(1);
          await show("author-account",f.ownerId);
          await waitText("Acknowledged. This response did not edit the packet.");
          await vi.waitFor(() => expect(button("Check saved follow-up")?.disabled).toBe(false));
          await click("Check saved follow-up");
          await waitText("Follow-up attempt closed. You can review a new choice.");
          expect(fx.store.size).toBe(0);
          await expect(raw(f.author,"POST",need(delayed, "delayed request").path,need(delayed, "delayed request").body)).rejects.toMatchObject({status:409});
          await show("reader-account",f.uid);
          await waitText("Acknowledged. This response did not edit the packet.");
          await click("Read saved follow-up");
          await waitText("No follow-up revision has been recorded.");
          expect(button("Open follow-up revision 2")).toBeUndefined();
          await show("author-account",f.ownerId);
          await waitText("Choose follow-up revision");
          await choose();
          await waitText("Follow-up saved. The packet is unchanged.");
        } else {
          await waitText("Follow-up saved. The packet is unchanged.");
          expect(posts).toBe(1);
        }
        expect(closes).toBe(1);
        expect(fx.store.size).toBe(0);
      } else {
        await show("neighbor-account",f.neighborId);
        expect(button("Check saved follow-up")).toBeUndefined();
        await show("author-account",f.ownerId);
        await waitText("Acknowledged. This response did not edit the packet.");
        await vi.waitFor(() => expect(button("Check saved follow-up")?.disabled).toBe(false));
        wrongTarget = true;
        await click("Check saved follow-up");
        await waitText("Check the saved follow-up before trying again");
        expect(fx.store.size).toBe(1);
        expect(button("Open follow-up revision 2")).toBeUndefined();
        wrongTarget = false;
        await click("Check saved follow-up");
        await waitText("Follow-up saved. The packet is unchanged.");
        expect(posts).toBe(1);
        expect(fx.store.size).toBe(0);
      }
    }
    const priorChecks = countChecks();
    await show("reader-account",f.uid);
    await waitText("Acknowledged. This response did not edit the packet.");
    expect(countChecks()).toBe(priorChecks);
    expect(button("Choose follow-up revision")).toBeUndefined();
    wrongSource = true;
    await click("Read saved follow-up");
    await waitText("This follow-up is unavailable or could not be verified.");
    expect(button("Open follow-up revision 2")).toBeUndefined();
    wrongSource = false;
    await click("Read saved follow-up");
    await waitText("The author pointed to revision 2 for review.");
    expect(root.textContent).toContain("This does not confirm the correction was applied.");
    wrongTarget = true;
    await click("Open follow-up revision 2");
    await waitText("This follow-up is unavailable or could not be verified.");
    expect(root.textContent).toContain("Viewing revision 1");
    expect(root.textContent).not.toContain("A later version, not the follow-up");
    wrongTarget = false;
    await click("Read saved follow-up");
    await waitText("Open follow-up revision 2");
    await click("Open follow-up revision 2");
    await waitText("Revision the author wants reviewed");
    expect(root.textContent).toContain("Viewing revision 2");
    expect(fx.request).toHaveBeenCalledWith("reader-account","GET",`/snapshots/${f.followUp}`,undefined);
    expect(root.textContent).not.toContain("Private: please check this claim.");
    expect(root.textContent).not.toContain("A later version, not the follow-up");

    await show("author-account",f.ownerId);
    await waitText("Read saved follow-up");
    hold = true;
    await click("Read saved follow-up");
    await seen;
    setAccount("neighbor-account");
    await act(async () => { release(); });
    expect(button("Open follow-up revision 2")).toBeUndefined();
    await show("neighbor-account",f.neighborId);
    await waitText("No correction requests on this revision.");
    expect(button("Read saved follow-up")).toBeUndefined();
    expect(fx.request.mock.calls.filter(([,method]) => method !== "GET")).toHaveLength(f.race === "close-first" ? 3 : f.race === "save-first" ? 2 : f.authorFlow ? 1 : 0);
    expect(fx.openView).not.toHaveBeenCalled();
  } finally { release(); }
}, 15000);

it("keeps the Where and Only mine snapshot filters reachable inside More options", async () => {
  fx.request.mockImplementation(async () => ({ snapshots: [] }));
  await act(async () => { render(h(Shared, {}), root); });
  const fold = need(root.querySelector("#fold-shared-snapshot-filters"), "More options fold");
  expect(fold.textContent).toContain("More options");
  expect(fold.textContent).toContain("Only mine");
  expect(fold.contains(whereSelect())).toBe(true);
  expect([...root.querySelectorAll("label")].some(l => l.textContent === "Kind")).toBe(true);
});

it("keeps older snapshots and pending pages out of a different filter", async () => {
  const row = (title: string, n: number) => ({
    id: `snap_${n}`, title, kind: "report", createdAt: 1_760_000_000_000 - n, createdBy: { id: "author", name: "Author" },
  });
  let finish!: (value: { snapshots: ReturnType<typeof row>[] }) => void;
  const pending = new Promise<{ snapshots: ReturnType<typeof row>[] }>(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    expect(method).toBe("GET");
    const params = new URL(path, "http://fixture.invalid/").searchParams;
    if (params.has("before")) return pending;
    if (params.get("workspace") === "beta") return { snapshots: [row("Beta snapshot", 100)] };
    return { snapshots: Array.from({ length: 50 }, (_, n) => row(`Alpha snapshot ${n}`, n)) };
  });
  await act(async () => { render(h(Shared, {}), root); });
  await waitText("Alpha snapshot 0");
  const more = need(button("Show older snapshots"), "older snapshots button");
  await act(async () => { more.click(); more.click(); });
  const select = whereSelect()!;
  await act(async () => {
    select.value = "ws:beta";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitText("Beta snapshot");
  await act(async () => { finish({ snapshots: [row("Late Alpha page", 70)] }); await pending; });
  expect(root.textContent).not.toContain("Alpha snapshot");
  expect(root.textContent).not.toContain("Late Alpha page");
  expect(root.textContent).not.toContain("Older snapshots added to this list.");
  expect(root.textContent).not.toContain("No additional snapshots to show from this check.");
  expect(fx.request.mock.calls.filter(call => call[2].includes("before="))).toHaveLength(1);
});


it.each(["empty", "duplicate", "appended"] as const)("reports the accepted older snapshot page (%s)", async outcome => {
  const row = (n: number) => ({ id: `snap_${n}`, title: `Page snapshot ${n}`, kind: "report", createdAt: 1_760_000_000_000 - n,
    createdBy: { id: "author", name: "Author" } });
  const first = Array.from({ length: 50 }, (_, n) => row(n));
  const result = outcome === "appended" ? [row(50)] : outcome === "duplicate" ? [first[49]!] : [];
  let release!: (reply: { snapshots: ReturnType<typeof row>[] }) => void;
  const held = new Promise<{ snapshots: ReturnType<typeof row>[] }>(resolve => { release = resolve; });
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    expect(method).toBe("GET");
    return path.includes("before=") ? held : { snapshots: first };
  });
  const receipt = () => [...root.querySelectorAll('[role="status"]')].map(el => el.textContent);
  const wording = outcome === "appended" ? "Older snapshots added to this list." : "No additional snapshots to show from this check.";
  await act(() => { render(h(Shared, {}), root); });
  await waitText("Page snapshot 49");
  await click("Show older snapshots");
  expect(receipt()).not.toContain(wording);
  expect(button("Show older snapshots")?.disabled).toBe(true);
  await act(async () => { release({ snapshots: result }); await held; });
  await vi.waitFor(() => expect(button("Show older snapshots")).toBeUndefined());
  expect(receipt()).toContain(wording);
  expect(root.querySelectorAll('ul[aria-label="Shared snapshots"] > li')).toHaveLength(outcome === "appended" ? 51 : 50);
  expect(fx.request.mock.calls).toHaveLength(2);
  expect(fx.openView).not.toHaveBeenCalled();
});


it("keeps loaded snapshots visible and retries the failed history page", async () => {
  const row = (n: number) => ({
    id: `snap_${n}`, title: `History snapshot ${n}`, kind: "report", createdAt: 1_760_000_000_000 - n,
    createdBy: { id: "author", name: "Author" },
  });
  const pages: string[] = [];
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    expect(method).toBe("GET");
    const params = new URL(path, "http://fixture.invalid/").searchParams;
    if (!params.has("before")) return { snapshots: Array.from({ length: 50 }, (_, n) => row(n)) };
    pages.push(path);
    if (pages.length === 1) throw new Error("Older history temporarily unavailable");
    return { snapshots: [row(50)] };
  });
  await act(async () => { render(h(Shared, {}), root); });
  await waitText("History snapshot 0");
  await click("Show older snapshots");
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain("Could not load older snapshots"));
  expect(root.textContent).toContain("History snapshot 49");
  await click("Retry older snapshots");
  await waitText("History snapshot 50");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(pages).toHaveLength(2);
  expect(pages[0]).toBe(pages[1]);
});

it("dismisses an old snapshot delete review when the account changes", async () => {
  const own = { id: "before", title: "First account snapshot", kind: "report", createdAt: 1_760_000_000_000, createdBy: { id: "reader", name: "Reader" } };
  const next = { ...own, id: "next", title: "Second account snapshot" };
  fx.request.mockImplementation(async (account: string, method: string) =>
    method === "GET" ? { snapshots: [account === "reader-account" ? own : next] } : {});
  const show = () => act(async () => {
    render(h("div", {}, h(Shared, {}), h(ConfirmHost, {})), root);
  });
  const openDelete = async (title: string) => {
    const label = `Delete ${title}`;
    await vi.waitFor(() => expect(root.querySelector(`button[aria-label="${label}"]`)).toBeTruthy());
    await act(() => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click());
    await vi.waitFor(() => expect(button("Delete snapshot")).toBeTruthy());
  };
  await show();
  await openDelete(own.title);
  const oldConfirm = button("Delete snapshot")!;
  fx.account = "next-account";
  setAccount(fx.account);
  await show();
  await waitText(next.title);
  await act(async () => oldConfirm.click());
  expect(button("Delete snapshot")).toBeUndefined();
  expect(fx.request.mock.calls.filter(call => call[1] === "DELETE")).toHaveLength(0);
  await openDelete(next.title);
  await click("Delete snapshot");
  expect(fx.request.mock.calls.filter(call => call[1] === "DELETE").map(call => call.slice(0, 3)))
    .toEqual([["next-account", "DELETE", "/orgs/org/snapshots/next"]]);
});

function snapshotScenario(input: string) {
  const f = JSON.parse(input) as {
    base: string; org: string; project: string; author: { id: string; token: string }; peer: { id: string; token: string }; control: { id: string; token: string };
    existing?: { id: string; title: string; content: string };
  };
  const url = new URL(f.base);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.pathname !== "/portal/v1")
    throw new Error("Use the disposable loopback Portal runner.");
  const raw = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(f.base + path, { method, redirect: "error", signal: AbortSignal.timeout(4000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await res.json().catch(() => ({}));
    if (!res.ok) throw { ...value.error, status: res.status, message: value.error?.message ?? `Portal returned ${res.status}` };
    return value;
  };
  return { f, raw };
}

it.skipIf(!process.env.MINI_SNAPSHOT_DELETE_FIXTURE)("can revoke one exact snapshot on a disposable Portal", async () => {
  const { f, raw } = snapshotScenario(process.env.MINI_SNAPSHOT_DELETE_FIXTURE!);
  const make = (token: string, title: string) => raw(token, "POST", `/orgs/${f.org}/snapshots`,
    { title, kind: "report", projectId: f.project, content: title, visibility: "org" });
  const first = await make(f.author.token, "Keep first fixture report");
  const second = await make(f.peer.token, "Revoke second fixture report");
  expect((await raw(f.author.token, "GET", `/snapshots/${second.snapshot.id}`)).content).toBe("Revoke second fixture report");
  fx.orgId = f.org;
  fx.user = f.author.id;
  const writes: { account: string; path: string }[] = [];
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (method !== "GET") writes.push({ account, path });
    return raw(account === "reader-account" ? f.author.token : f.peer.token, method, path, body);
  });
  const show = () => act(async () => render(h("div", {}, h(Shared, {}), h(ConfirmHost, {})), root));
  const review = async (title: string) => {
    const selector = `button[aria-label="Delete ${title}"]`;
    await vi.waitFor(() => expect(root.querySelector(selector)).toBeTruthy());
    await act(() => root.querySelector<HTMLButtonElement>(selector)!.click());
    await vi.waitFor(() => expect(button("Delete snapshot")).toBeTruthy());
  };
  await show();
  await review("Keep first fixture report");
  const old = button("Delete snapshot")!;
  fx.account = "fixture-peer";
  fx.user = f.peer.id;
  setAccount(fx.account);
  await show();
  await act(() => old.click());
  expect(writes).toEqual([]);
  await review("Revoke second fixture report");
  await click("Delete snapshot");
  await vi.waitFor(() => expect(writes).toEqual([{ account: "fixture-peer", path: `/orgs/${f.org}/snapshots/${second.snapshot.id}` }]));
  await vi.waitFor(() => expect(root.textContent).not.toContain("Revoke second fixture report"));
  await expect(raw(f.author.token, "GET", `/snapshots/${second.snapshot.id}`)).rejects.toMatchObject({ status: 404 });
  expect((await raw(f.peer.token, "GET", `/snapshots/${first.snapshot.id}`)).content).toBe("Keep first fixture report");
}, 12000);

it.skipIf(!process.env.MINI_AGENT_ANSWER_READ_FIXTURE && !process.env.MINI_P428_RECIPIENT)("reads only the exact project Agent answer fixture", async () => {
  const joined = process.env.MINI_P428_RECIPIENT;
  const { f, raw } = snapshotScenario(joined ?? process.env.MINI_AGENT_ANSWER_READ_FIXTURE!);
  const title = f.existing?.title ?? "Reviewed Agent answer";
  const selectedAnswer = f.existing?.content ?? "REVIEWED-FIXTURE-ANSWER: the guide says to check the handover list.";
  let snapshotId: string;
  if (joined) {
    if (!f.existing?.id || !f.existing.title || !f.existing.content) throw new Error("The sender test must supply the saved answer.");
    snapshotId = f.existing.id;
  } else {
    // Standalone recipient contract only; the joined command must never create or replace the sender's saved answer.
    const seeded = await raw(f.author.token, "POST", `/orgs/${f.org}/snapshots`, {
      title, kind: "run", projectId: f.project, content: selectedAnswer, visibility: "org",
    });
    snapshotId = seeded.snapshot.id;
  }
  fx.orgId = f.org;
  fx.user = f.peer.id;
  fx.request.mockImplementation(async (account, method, path) => {
    expect(method).toBe("GET");
    return raw(account === "reader-account" ? f.peer.token : f.control.token, method, path);
  });
  const draw = () => act(async () => render(h(Shared, {}), root));
  await draw();
  await waitText(title);
  const open = () => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .filter(b => b.getAttribute("aria-label")?.startsWith(`${title}, Agent run`));
  expect(open()).toHaveLength(1);
  await act(() => open()[0].click());
  await waitText(selectedAnswer);
  expect(root.textContent).toContain("A read-only copy of what was shared");
  expect(fx.request.mock.calls.some(([account, method, path]) =>
    account === "reader-account" && method === "GET" && path === `/snapshots/${snapshotId}`)).toBe(true);

  fx.account = "outside-workspace";
  setAccount(fx.account);
  fx.user = f.control.id;
  await draw();
  await waitText("Nothing shared yet");
  expect(open()).toHaveLength(0);
  expect(root.textContent).not.toContain(selectedAnswer);
  expect(fx.request.mock.calls.some(([account, method, path]) =>
    account === "outside-workspace" && method === "GET" && path.startsWith(`/orgs/${f.org}/snapshots`))).toBe(true);
  await expect(raw(f.control.token, "GET", `/snapshots/${snapshotId}`)).rejects.toMatchObject({ status: 404 });
}, 12000);

it("does not reopen a dismissed snapshot launch when a list filter changes", async () => {
  fx.navParams = { tab: "snapshots", snapshot: "snap_2" };
  await act(async () => { render(h(Shared, {}), root); });
  await waitText("Exact excerpt number 2");
  const close = need(root.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]'), "snapshot close");
  await act(async () => { close.click(); });
  expect(root.textContent).not.toContain("Exact excerpt number 2");
  const location = need(whereSelect(), "Location filter");
  await act(async () => {
    location.value = "ws:alpha";
    location.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const exactReads = () => fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path === "/snapshots/snap_2");
  expect(exactReads()).toHaveLength(1);
  expect(root.textContent).not.toContain("Exact excerpt number 2");
  fx.navParams = { tab: "snapshots", snapshot: "snap_1" };
  await act(async () => { render(h(Shared, {}), root); });
  await waitText("Exact excerpt number 1");
});

it("opens a shared Team Board report as readable columns and shows only its saved notes", async () => {
  fx.navParams = { tab: "snapshots", snapshot: "saved-board" };
  const base = fixtureRequest();
  fx.request.mockImplementation(async (account, method, path) => path === "/snapshots/saved-board" ? {
    snapshot: { id: "saved-board", title: "Reviewed board", kind: "report", projectId: "project", createdBy: { id: "author", name: "Author" } },
    content: JSON.stringify({
      board: { id: "board", columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, view: "board",
      filter: { who: "everyone" }, counts: { shown: 2, total: 2 },
      tasks: [{ title: "No notes shared", column: "todo" }, { title: "Completed handoff", column: "done", notes: "A readable saved note." }],
    }),
  } : base(account, method, path));
  await act(async () => { render(h(Shared, {}), root); });
  await waitText("Reviewed board");
  const saved = need(root.querySelector('[aria-label="Shared board tasks"]'), "structured board snapshot");
  expect(saved.textContent).toContain("To do");
  expect(saved.textContent).toContain("Done");
  expect(saved.querySelectorAll("li")).toHaveLength(2);
  expect(saved.querySelector("li")?.textContent).toBe("No notes shared");
  expect(saved.textContent).toContain("A readable saved note.");
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

const boardReaderFixture = process.env.MINI_TEAMBOARD_SNAPSHOT_READER;
it.skipIf(!boardReaderFixture)("opens the saved Team Board snapshot as the intended teammate", async () => {
  const { f, raw } = snapshotScenario(boardReaderFixture ?? "{}");
  const { id, title, content: taskTitle } = need(f.existing, "the sender's saved snapshot");
  fx.orgId = f.org;
  fx.user = f.peer.id;
  fx.navParams = {};
  fx.request.mockImplementation(async (account, method, path) => {
    expect(method).toBe("GET");
    return raw(account === "reader-account" ? f.peer.token : f.control.token, method, path);
  });
  const draw = () => act(async () => { render(h(Shared, {}), root); });
  await draw();
  const open = () => [...root.querySelectorAll("button")].find(b => b.getAttribute("aria-label")?.startsWith(`${title}, Report`));
  await vi.waitFor(() => expect(open()).toBeTruthy());
  await act(async () => { need(open(), "exact report row").click(); });
  await waitText(taskTitle);
  const board = need(root.querySelector('[aria-label="Shared board tasks"]'), "the saved board columns");
  expect(board.textContent).toContain("To do");
  expect(board.textContent).toContain(taskTitle);
  expect(board.textContent).not.toContain("PRIVATE-FIXTURE-NOTE");
  expect(root.textContent).toContain("A read-only copy of what was shared");
  expect(fx.request.mock.calls.filter(([, , path]) => path === `/snapshots/${id}`)).toHaveLength(1);
  fx.account = "outside-account";
  fx.user = f.control.id;
  setAccount(fx.account);
  await draw();
  await waitText("Nothing shared yet");
  expect(open()).toBeUndefined();
  expect(root.textContent).not.toContain(taskTitle);
  expect(fx.request.mock.calls.some(([account, , path]) => account === "outside-account" && path === `/snapshots/${id}`)).toBe(false);
}, 10000);

it("starts one deliberately submitted access review and none from a canceled start form", async () => {
  fx.role = "admin";
  fx.orgRole = "admin";
  const { clearPortalGetCache } = await import("./portal");
  clearPortalGetCache(fx.account);
  const review = { id: "start-fixture", orgId: "org", title: "Quarterly fixture", status: "open", scopeKind: "org", createdAt: 1, items: [] };
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return review;
    return path === "/access-reviews/start-fixture" ? review : { reviews: [] };
  });
  await act(() => render(h(AccessReviews, { org: "org" }), root));
  await vi.waitFor(() => expect(button("Start access review")).toBeTruthy());
  await click("Start access review");
  const stale = need(button("Start review"), "start review");
  await act(() => { need(button("Cancel"), "cancel").click(); stale.click(); });
  const posts = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  expect(posts()).toEqual([]);
  await click("Start access review");
  const title = need(root.querySelector<HTMLInputElement>('input[placeholder="Optional, for example Q4 review"]'), "title");
  await act(() => { title.value = "Quarterly fixture"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  const fresh = need(button("Start review"), "start fresh review");
  await act(() => { fresh.click(); fresh.click(); });
  expect(posts()).toEqual([["reader-account", "POST", "/orgs/org/access-reviews", { scopeKind: "org", title: "Quarterly fixture" }]]);
  await waitText("Quarterly fixture");
  clearPortalGetCache(fx.account);
});

it.each([false, true])("keeps one exact retry for an unreadable teammate review list (closed: %s)", async closed => {
  const reviewList = "/orgs/org/snapshots?kind=note&project=project&limit=50";
  let reads = 0;
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  function ReviewFixture() {
    const [open, setOpen] = useState(true);
    return open ? h(SnapshotSheet, { id: "snap_1", onOpen: vi.fn(), onClose: () => setOpen(false), onDelete: async () => false }) : null;
  }
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path === "/snapshots/snap_1") {
      const found = snapshots(1);
      const body = JSON.parse(found.content);
      body.entries[0].kind = "quote";
      return { ...found, content: JSON.stringify(body) };
    }
    if (path === history) return { packetId: packet, revisions: [item(1, true)], nextBefore: null };
    if (path === reviewList) {
      if (++reads === 1) throw new Error("Temporary reviewer directory outage");
      await held;
      return { snapshots: [{ id: "teammate", title: "Review", kind: "note", orgId: "org", projectId: "project", createdBy: { id: "colleague", name: "Teammate" }, createdAt: 2 }] };
    }
    if (path === "/snapshots/teammate") return { snapshot: { id: "teammate", kind: "note", orgId: "org", projectId: "project", createdBy: { id: "colleague", name: "Teammate" } }, content: {
      type: "evidence-review", packetId: "snap_1", entry: 0, url: "https://example.test", verdict: "verified", note: "Checked the exact quote.",
    } };
    throw new Error("Unknown fixture route");
  });
  await act(() => render(h(ReviewFixture, null), root));
  await waitText("Could not load teammate reviews");
  expect(root.textContent).toContain("Exact excerpt number 1");
  expect(root.textContent).not.toContain("Not reviewed");
  const retry = need(button("Retry teammate reviews"), "retry reviews");
  try {
    if (closed) {
      await act(() => {
        need(root.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]'), "close packet").click();
        retry.click();
      });
      expect(reads, "Only the open packet may retry its teammate reviews").toBe(1);
      expect(root.textContent).not.toContain("Exact excerpt number 1");
      return;
    }
    await act(() => { retry.click(); retry.click(); });
    expect(reads, "Only the open packet may retry its teammate reviews once").toBe(2);
    expect(root.textContent).toContain("Checking teammate reviews");
  } finally { finish(); }
  await waitText("Checked the exact quote.");
  await act(() => retry.click());
  expect(fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path === "/snapshots/teammate")).toHaveLength(1);
  expect(root.textContent).not.toContain("Verified");
  expect(root.textContent).toContain("Teammate verified");
  expect(root.textContent).toContain("Review history may be incomplete");
  expect(root.textContent).toContain("Exact excerpt number 1");
  expect(fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path === reviewList)).toHaveLength(2);
});

it("caps packet review bodies and ignores other project or non-note snapshots from the generic directory", async () => {
  const reviewList = "/orgs/org/snapshots?kind=note&project=project&limit=50";
  const rows = [
    { id: "other-project", kind: "note", projectId: "other" },
    { id: "another-report", kind: "report", projectId: "project" },
    ...Array.from({ length: 51 }, (_, i) => ({ id: `note-${i}`, kind: "note", orgId: "org", projectId: "project", createdBy: { id: "colleague", name: "Teammate" }, createdAt: 100 - i })),
  ];
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path === "/snapshots/snap_1") {
      const found = snapshots(1), packet = JSON.parse(found.content);
      packet.entries[0].kind = "quote";
      return { ...found, content: JSON.stringify(packet) };
    }
    if (path === history) return { packetId: packet, revisions: [item(1, true)], nextBefore: null };
    if (path === reviewList) return { snapshots: rows };
    const id = path.split("/").pop();
    if (id === "note-2") throw new Error("This note is not available.");
    return { snapshot: rows.find(m => m.id === id), content: id === "note-0" ? {
      type: "evidence-review", packetId: "snap_1", entry: 0, url: "https://example.test", verdict: "disputed", note: "Exact visible dispute.",
    } : id === "note-1" ? {
      type: "evidence-review", packetId: "snap_2", entry: 0, url: "https://example.test", verdict: "verified", note: "Wrong revision result.",
    } : "Unrelated team note" };
  });
  await act(() => render(h(Viewer, { initial: "snap_1" }), root));
  await waitText("Exact visible dispute.");
  expect(root.textContent).toContain("Review history may be incomplete");
  expect(root.textContent).not.toContain("Wrong revision result.");
  expect(root.textContent).not.toMatch(/Not reviewed|Verified|Disputed/);
  expect(fx.request.mock.calls.filter(([, , path]) => path.startsWith("/snapshots/note-"))).toHaveLength(50);
  expect(fx.request.mock.calls.some(([, , path]) => ["/snapshots/other-project", "/snapshots/another-report", "/snapshots/note-50"].includes(path))).toBe(false);
});

it("does not retain a held note when the reviewer changes on the same Portal account", async () => {
  const note = { id: "held-note", kind: "note", orgId: "org", projectId: "project", createdBy: { id: "colleague", name: "Teammate" }, createdAt: 2 };
  let complete!: (value: unknown) => void;
  fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path === "/snapshots/snap_1") {
      if (fx.user !== "reader") throw { code: "not_found", status: 404, message: "Gone." };
      return snapshots(1);
    }
    if (path === history) return { packetId: packet, revisions: [item(1, true)], nextBefore: null };
    if (path === "/orgs/org/snapshots?kind=note&project=project&limit=50") return { snapshots: [note] };
    if (path === "/snapshots/held-note") return new Promise(resolve => { complete = resolve; });
    throw new Error("Unexpected fixture route");
  });
  await act(() => render(h(Viewer, { initial: "snap_1" }), root));
  await vi.waitFor(() => expect(complete).toBeDefined());
  fx.user = "another-reader";
  await act(() => render(h(Viewer, { initial: "snap_1" }), root));
  await waitText("This snapshot is gone");
  await act(async () => complete({ snapshot: note, content: {
    type: "evidence-review", packetId: "snap_1", entry: 0, url: "https://example.test", verdict: "verified", note: "Do not reuse this note.",
  } }));
  expect(root.textContent).not.toContain("Do not reuse this note.");
  expect(root.textContent).not.toContain("Exact excerpt number 1");
  expect(fx.request.mock.calls.filter(([, , path]) => path === "/snapshots/snap_1")).toHaveLength(2);
  expect(fx.fresh.mock.calls.find(([, path]) => path.endsWith("/snapshots/held-note"))?.[3]).toMatchObject({ cache: "no-store", signal: expect.objectContaining({ aborted: true }) });
});

it.each([false, true])("keeps stale snapshot contents hidden until a failed read is verified (switch: %s)", async switchReview => {
  const share = (id: string, title: string) => ({
    snapshot: { id, title, kind: "note", orgId: "org", createdBy: { id: "author", name: "Author" } },
    content: JSON.stringify({ text: title }),
  });
  const first = share("original", "Author's saved fixture note");
  const second = share("second", "Another fictional snapshot");
  let finish!: (value: typeof first) => void;
  const held = new Promise<typeof first>(resolve => { finish = resolve; });
  let originalReads = 0;
  fx.request.mockImplementation(async (account, method, path) => {
    expect(account).toBe("reader-account");
    expect(method).toBe("GET");
    if (path === "/snapshots/second") return second;
    if (path !== "/snapshots/original") throw new Error("Unexpected fixture route");
    originalReads++;
    if (originalReads === 1) return first;
    if (originalReads === 2) throw new Error("Fixture snapshot refresh unavailable");
    return held;
  });
  const show = (id: string) => render(h(SnapshotSheet, { id, onOpen: vi.fn(), onClose: vi.fn(), onDelete: vi.fn(async () => false) }), root);
  const copy = () => [...root.querySelectorAll("button")].find(btn => btn.getAttribute("aria-label") === "Copy contents" || btn.textContent?.trim() === "Copy contents");
  try {
    await act(() => show("original"));
    await waitText(first.snapshot.title);
    expect(copy()).toBeDefined();
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["snapshots"] } })); });
    await waitText("Fixture snapshot refresh unavailable");
    expect(root.textContent).not.toContain(first.snapshot.title);
    expect(copy()).toBeUndefined();
    const retry = button("Try again");
    if (!retry) throw new Error("Missing exact snapshot Retry");
    await act(() => { retry.click(); retry.click(); });
    expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
    expect(root.textContent).not.toContain(first.snapshot.title);
    expect(copy()).toBeUndefined();
    expect(originalReads).toBe(3);
    if (switchReview) {
      await act(() => show("second"));
      await waitText(second.snapshot.title);
    }
    await act(async () => { finish(first); await held; });
    if (switchReview) {
      expect(root.textContent).toContain(second.snapshot.title);
      expect(root.textContent).not.toContain(first.snapshot.title);
    } else await waitText(first.snapshot.title);
    expect(copy()).toBeDefined();
    expect(originalReads).toBe(3);
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally { finish(first); }
});

it("keeps an unsent team skill draft on incidental dismissal", async () => {
  fx.role = "admin";
  fx.navParams = { tab: "skills" };
  fx.request.mockResolvedValue({ skills: [] });
  await act(() => render(h(Shared, null), root));
  const editor = () => root.querySelector('[role="dialog"][aria-label="New team skill"]');
  await vi.waitFor(() => expect(button("New skill")?.disabled).toBe(false));
  await click("New skill");
  const field = need(editor()?.querySelector("textarea"), "markdown editor");
  const scrim = need(editor()?.previousElementSibling as HTMLElement | undefined, "skill backdrop");
  await act(() => {
    field.value = "Use this private release workflow.";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    scrim.click();
  });
  expect(editor()?.querySelector("textarea")).toBe(field);
  expect(editor()?.querySelector('[role="status"]')?.textContent).toContain("Unsaved skill changes");
  await act(() => editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click());
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(editor()?.querySelector("textarea")).toBe(field);
  expect(field.value).toBe("Use this private release workflow.");
  await click("Cancel");
  expect(editor()).toBeNull();
  await click("New skill");
  await act(() => editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click());
  expect(editor()).toBeNull();
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it.each(["confirmed", "unavailable", "outside this page"] as const)("checks the same scoped first page before opening a project pin (%s)", async outcome => {
  fx.projectWorkspaces = [{ id: "pilot", name: "Platform", role: "viewer", projects: [{ id: "atlas", name: "Atlas Review", role: "viewer" }] }];
  const scope = { account: fx.account, viewer: fx.user, org: fx.orgId, workspace: "pilot", project: "atlas" };
  const meta = { id: "first-pin", title: "Start here", kind: "report", visibility: "org", workspaceId: "pilot",
    projectId: "atlas", orgId: "org", expiresAt: Date.now() + 60_000, createdAt: Date.now(), pinnedAt: Date.now(), authorId: "author" };
  const params = projectPinParams({ scope, portal: "https://fixture.invalid", id: meta.id });
  fx.navParams = params;
  const listPath = "/api/v1/portal/reader-account/orgs/org/snapshots?project=atlas&limit=50";
  const bodyPath = "/api/v1/portal/reader-account/snapshots/first-pin";
  let finish!: (result: { snapshots: typeof meta[] }) => void, fail!: (error: Error) => void;
  const held = new Promise<{ snapshots: typeof meta[] }>((resolve, reject) => { finish = resolve; fail = reject; });
  fx.fresh.mockImplementation((_method, path) => path === listPath ? held
    : path === bodyPath ? Promise.resolve({ snapshot: meta, content: "Exact fixture report", readOnly: true })
    : Promise.reject(new Error("Unexpected request")));
  fx.request.mockResolvedValue({ snapshots: [] });
  await act(async () => render(h(Shared, null), root));
  await vi.waitFor(() => expect(fx.fresh).toHaveBeenCalledExactlyOnceWith("GET", listPath, undefined, { cache: "no-store", signal: expect.any(AbortSignal) }));
  expect(fx.request).not.toHaveBeenCalled();
  expect(whereSelect()?.value).toBe("p:atlas");
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => {
    if (outcome === "unavailable") fail(new Error("Could not load the fixture list"));
    else finish({ snapshots: outcome === "confirmed" ? [meta] : Array.from({ length: 50 }, (_, i) =>
      ({ ...meta, id: `item-${i}`, title: "Earlier item in the same project" })) });
    await held.catch(() => undefined);
  });
  if (outcome === "confirmed") {
    await waitText("Exact fixture report");
    expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([listPath, bodyPath]);
    const close = need(root.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]'), "Close snapshot");
    await act(() => close.click());
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  } else {
    await waitText("Couldn’t confirm the pinned item in this view.");
    expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([listPath]);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  }
  expect(whereSelect()?.value).toBe("p:atlas");
  expect(fx.request).not.toHaveBeenCalled();
  await act(async () => { render(null, root); render(h(Shared, null), root); });
  await vi.waitFor(() => expect(fx.request).toHaveBeenCalledExactlyOnceWith("reader-account", "GET", "/orgs/org/snapshots?project=atlas&limit=50", undefined));
  expect(fx.fresh.mock.calls.filter(([, path]) => path === bodyPath)).toHaveLength(outcome === "confirmed" ? 1 : 0);
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect(whereSelect()?.value).toBe("p:atlas");
});

it.each(["ordinary row", "membership refresh", "replaced navigation"] as const)("retires the held pinned body on %s", async event => {
  fx.projectWorkspaces = [{ id: "pilot", name: "Platform", role: "viewer", projects: [{ id: "atlas", name: "Atlas Review", role: "viewer" }] }];
  fx.membershipCallbacks = new Set();
  const scope = { account: fx.account, viewer: fx.user, org: fx.orgId, workspace: "pilot", project: "atlas" };
  const meta = { id: "first-pin", title: "Start here", kind: "report", visibility: "org", workspaceId: "pilot",
    projectId: "atlas", orgId: "org", expiresAt: Date.now() + 60_000, createdAt: Date.now(), pinnedAt: Date.now(), authorId: "author" };
  const other = { ...meta, id: "ordinary", title: "Another item" };
  fx.navParams = projectPinParams({ scope, portal: "https://fixture.invalid", id: meta.id });
  const list = "/api/v1/portal/reader-account/orgs/org/snapshots?project=atlas&limit=50";
  const pin = "/api/v1/portal/reader-account/snapshots/first-pin";
  const otherPath = "/api/v1/portal/reader-account/snapshots/ordinary";
  type Reply = { snapshot: typeof meta; content: string; readOnly: true };
  let finish!: (value: Reply) => void;
  const held = new Promise<Reply>(resolve => { finish = resolve; });
  fx.fresh.mockImplementation((_method, path) => path === list ? Promise.resolve({ snapshots: [meta, other] })
    : path === pin ? held
    : path === otherPath ? Promise.resolve({ snapshot: other, content: "Ordinary item remains open", readOnly: true })
    : Promise.reject(new Error("Unexpected request")));
  await act(async () => render(h(Shared, null), root));
  await vi.waitFor(() => expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([list, pin]));
  const signal: AbortSignal = fx.fresh.mock.calls[1]?.[3]?.signal;
  const close = need(root.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]'), "Close waiting pin");
  if (event === "ordinary row") {
    await act(() => close.click());
    const row = need(root.querySelector<HTMLButtonElement>('button[aria-label^="Another item,"]'), "ordinary project row");
    await act(() => row.click());
    await waitText("Ordinary item remains open");
  } else if (event === "membership refresh") {
    expect(fx.membershipCallbacks.size).toBeGreaterThan(0);
    await act(() => { for (const callback of [...fx.membershipCallbacks!]) callback(); });
  } else {
    fx.navParams = { ...fx.navParams };
    await act(async () => render(h(Shared, null), root));
  }
  expect(signal.aborted).toBe(true);
  await act(async () => { finish({ snapshot: meta, content: "Obsolete held content", readOnly: true }); await held; });
  expect(root.textContent).not.toContain("Obsolete held content");
  if (event === "ordinary row") {
    expect(root.textContent).toContain("Ordinary item remains open");
    expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([list, pin, otherPath]);
  } else {
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([list, pin]);
  }
  expect(whereSelect()?.value).toBe("p:atlas");
});

it("keeps a pin in scoped Shared without a body request when Portal origin has not been confirmed", async () => {
  fx.portalOrigin = undefined;
  fx.projectWorkspaces = [{ id: "pilot", name: "Platform", role: "viewer", projects: [{ id: "atlas", name: "Atlas Review", role: "viewer" }] }];
  fx.navParams = projectPinParams({ scope: { account: fx.account, viewer: fx.user, org: fx.orgId, workspace: "pilot", project: "atlas" }, id: "first-pin" });
  await act(async () => render(h(Shared, null), root));
  await waitText("Couldn’t confirm the pinned item in this view.");
  expect(fx.request).toHaveBeenCalledExactlyOnceWith("reader-account", "GET", "/orgs/org/snapshots?project=atlas&limit=50", undefined);
  expect(fx.fresh).not.toHaveBeenCalled();
  expect(whereSelect()?.value).toBe("p:atlas");
});

describe("project Shared entry", () => {
  const workspace = (allowed = ["atlas", "orion"]): MeWorkspace[] => [
    { id: "design", name: "Design", role: "", projects: allowed.map(id => ({ id, name: id === "atlas" ? "Atlas" : "Orion", role: "viewer" })) },
  ];
  const launch = (project = "atlas") => ({
    tab: "snapshots", snapshotAccount: "reader-account", snapshotOrg: "org", snapshotWorkspace: "design", snapshotProject: project,
  });
  const entry = (project: string) => ({
    id: project + "-packet", projectId: project, workspaceId: "design", orgId: "org", pinnedAt: null,
    kind: "report", title: "Release research", createdAt: 1_760_000_000_000, createdBy: { id: "author", name: "Author" },
  });
  const query = (path: string) => new URL(path, "http://fixture.invalid").searchParams;
  const listReads = () => fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path.startsWith("/orgs/org/snapshots?"));
  const bodies = () => fx.fresh.mock.calls.filter(([, path]) => path.includes("/snapshots/"));
  const listed = () => [...root.querySelectorAll('ul[aria-label="Shared snapshots"] > li')];
  const draw = () => act(() => render(h(Shared, {}), root));
  const answer = (project: string) => ({ snapshots: [entry(project)] });
  const show = () => fx.request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.includes("/portfolios")) return { portfolios: [] };
    if (path.includes("/document-reviews")) return { reviews: [] };
    if (path === "/snapshots/atlas-packet") return { snapshot: entry("atlas"), content: "Only Atlas's exact saved material", readOnly: true };
    // The service returns the full active metadata collection allowed to this viewer, regardless of project/cursor.
    return { snapshots: [entry("orion"), entry("atlas")].filter(s => fx.projectWorkspaces?.some(w => w.projects.some(p => p.id === s.projectId))) };
  });

  it("sends the identified Atlas project from Home and initially shows only its exact same-titled evidence", async () => {
    fx.projectWorkspaces = workspace();
    show();
    const row = need(rollupProjects({ workspaces: fx.projectWorkspaces, tasks: [], meId: fx.user, today: "2026-12-15" }).find(p => p.projectId === "atlas"), "Atlas project");
    await act(() => render(h(ProjectHome, { row, tasks: [], today: "2026-12-15" }), root));
    await waitText("Nothing pinned yet.");
    await click("All shared");
    expect(fx.go).toHaveBeenCalledExactlyOnceWith("shared", launch());
    const scopes = () => listReads().map(([account, , path]) => [account, query(path).get("project"), query(path).get("limit")]);
    fx.navParams = fx.go.mock.calls[0]![1];
    await draw();
    await waitText("Release research");
    expect(listed()).toHaveLength(1);
    expect(listed()[0]?.textContent).toContain("Design › Atlas");
    expect(whereSelect()?.value).toBe("p:atlas");
    expect(scopes()).toEqual([["reader-account", "atlas", "100"], ["reader-account", "atlas", "50"]]);
    expect(bodies()).toHaveLength(0);
    expect(root.querySelector('button[aria-label="Delete Release research"]')).toBeNull();
    const item = need(listed()[0]?.querySelector("button"), "confirmed Atlas snapshot");
    await act(() => item.click());
    await waitText("Only Atlas's exact saved material");
    expect(root.textContent).toContain("A read-only copy");
    expect(button("Share with a partner")).toBeUndefined();
    expect(button("Delete")).toBeUndefined();
    expect(bodies()).toEqual([["GET", "/api/v1/portal/reader-account/snapshots/atlas-packet", undefined, { cache: "no-store" }]]);
    expect(fx.openView).not.toHaveBeenCalled();
  });

  it("explains a confirmed project Shared empty state without widening the invitee's scope", async () => {
    fx.projectWorkspaces = workspace();
    fx.navParams = launch();
    fx.request.mockImplementation(async (_account, method) => {
      expect(method).toBe("GET");
      return { snapshots: [entry("orion")] };
    });
    await draw();
    await waitText("No shared items to show for this project");
    expect(root.textContent).not.toContain("Clear the filters");
    expect(listed()).toEqual([]);
    expect(whereSelect()?.value).toBe("p:atlas");
    expect(listReads().map(([, , path]) => query(path).get("project"))).toEqual(["atlas"]);
    expect(bodies()).toEqual([]);

    const onlyMine = need(root.querySelector<HTMLInputElement>('input[type="checkbox"]'), "Only mine");
    await act(() => { onlyMine.checked = true; onlyMine.dispatchEvent(new Event("change", { bubbles: true })); });
    await waitText("Nothing matches");
    expect(root.textContent).not.toContain("No shared items to show for this project");
    expect(whereSelect()?.value).toBe("p:atlas");
    expect(listReads().map(([, , path]) => [query(path).get("project"), query(path).get("mine")])).toEqual([["atlas", null], ["atlas", "1"]]);
    expect(bodies()).toEqual([]);
  });

  it("does not present a pending or failed project Shared list as a confirmed empty state", async () => {
    fx.projectWorkspaces = workspace();
    fx.navParams = launch();
    let complete!: (ok: boolean) => void;
    const hold = new Promise<boolean>(resolve => { complete = resolve; });
    fx.request.mockImplementationOnce(async (_account, method) => {
      expect(method).toBe("GET");
      if (!await hold) throw { code: "unavailable", status: 503, message: "Test share list unavailable." };
      return { snapshots: [] };
    }).mockResolvedValue({ snapshots: [] });
    try {
      await draw();
      expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
      expect(root.textContent).not.toContain("No shared items to show for this project");
      complete(false);
      await waitText("Test share list unavailable.");
      expect(root.textContent).not.toContain("No shared items to show for this project");
      await click("Try again");
      await waitText("No shared items to show for this project");
      expect(listReads().map(([, , path]) => query(path).get("project"))).toEqual(["atlas", "atlas"]);
      expect(bodies()).toEqual([]);
    } finally { complete(true); }
  });

  it.each(["returned", "outside", "background"] as const)("keeps keyboard location after a withdrawn project item closes (%s)", async focusCase => {
    fx.projectWorkspaces = workspace();
    fx.navParams = launch();
    let withdrawn = false;
    fx.request.mockImplementation(async (_account, method, path) => {
      expect(method).toBe("GET");
      if (path === "/snapshots/atlas-packet") {
        if (withdrawn) throw { code: "not_found", status: 404, message: "The fixture was withdrawn." };
        return { snapshot: entry("atlas"), content: "Saved Atlas material.", readOnly: true };
      }
      return { snapshots: withdrawn ? [entry("orion")] : [entry("atlas"), entry("orion")] };
    });
    const oldFocus = vi.spyOn(document, "hasFocus").mockReturnValue(focusCase !== "background");
    const outside = document.createElement("button");
    outside.textContent = "Independent control";
    document.body.append(root, outside);
    try {
      await draw();
      await waitText("Release research");
      const trigger = need(listed()[0]?.querySelector("button"), "initial project row");
      await act(() => { trigger.focus(); trigger.click(); });
      await waitText("Saved Atlas material.");
      withdrawn = true;
      await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["snapshots"] } })); });
      await waitText("This snapshot is gone, has expired, or is not shared with you.");
      expect(root.textContent).not.toContain("Saved Atlas material.");
      expect(trigger.isConnected).toBe(false);
      const listCount = listReads().length;
      const bodyCount = bodies().length;
      const close = need(root.querySelector<HTMLButtonElement>('button[aria-label="Close"]'), "reader close");
      if (focusCase === "outside") outside.focus();
      else close.focus();
      await act(() => close.click());
      await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')).toBeNull());
      const target = focusCase === "returned" ? root.querySelector('[aria-label="Project shared evidence"]') : focusCase === "outside" ? outside : document.body;
      expect(document.activeElement).toBe(target);
      expect(whereSelect()?.value).toBe("p:atlas");
      expect(listReads()).toHaveLength(listCount);
      expect(bodies()).toHaveLength(bodyCount);
    } finally { oldFocus.mockRestore(); outside.remove(); root.remove(); }
  });

  it("replaces the project on a second same-view link without showing older rows or asking Anywhere", async () => {
    fx.projectWorkspaces = workspace();
    let finish!: (r: ReturnType<typeof answer>) => void;
    const pending = new Promise<ReturnType<typeof answer>>(resolve => { finish = resolve; });
    fx.request.mockImplementation(async (_account, method, path) => {
      expect(method).toBe("GET");
      return query(path).get("project") === "atlas" ? pending : { snapshots: [entry("atlas"), entry("orion")] };
    });
    fx.navParams = launch();
    try {
      await draw();
      expect(whereSelect()?.value).toBe("p:atlas");
      fx.navParams = launch("orion");
      await draw();
      await waitText("Release research");
      expect(whereSelect()?.value).toBe("p:orion");
      await act(async () => { finish(answer("atlas")); await pending; });
      expect(listed()).toHaveLength(1);
      expect(listed()[0]?.textContent).toContain("Design › Orion");
      expect(listed()[0]?.textContent).not.toContain("Design › Atlas");
      expect(listReads().map(([, , path]) => query(path).get("project"))).toEqual(["atlas", "orion"]);
      expect(bodies()).toHaveLength(0);
    } finally { finish(answer("atlas")); }
  });

  it.each(["missing", "wrong workspace", "wrong org", "other account", "incomplete"] as const)("does not issue a global fallback query for a %s scoped launch", async why => {
    fx.projectWorkspaces = workspace();
    const params = launch();
    if (why === "missing") params.snapshotProject = "not-admitted";
    if (why === "wrong workspace") params.snapshotWorkspace = "somewhere";
    if (why === "wrong org") params.snapshotOrg = "old-org";
    if (why === "other account") params.snapshotAccount = "old-account";
    fx.navParams = why === "incomplete" ? { tab: "snapshots", snapshotProject: "atlas" } : params;
    show();
    await draw();
    expect(root.textContent).toContain(why === "missing" || why === "wrong workspace" ? "This project isn’t in your current Portal list yet." : "This project is no longer available here.");
    expect(listReads()).toEqual([]);
    expect(bodies()).toEqual([]);
  });

  it.each(["account", "revoked"] as const)("replaces scoped records with unavailable when %s changes, keeping global Shared deliberate", async changed => {
    fx.projectWorkspaces = workspace();
    fx.navParams = launch();
    show();
    await draw();
    await waitText("Release research");
    if (changed === "account") { fx.account = "current-account"; setAccount(fx.account); }
    else fx.projectWorkspaces = workspace(["orion"]);
    await draw();
    expect(root.textContent).toContain(changed === "revoked" ? "This project isn’t in your current Portal list yet." : "This project is no longer available here.");
    expect(listed()).toEqual([]);
    expect(listReads()).toHaveLength(1);
    expect(bodies()).toEqual([]);
    fx.navParams = {};
    await draw();
    await waitText("Release research");
    expect(listed()).toHaveLength(changed === "revoked" ? 1 : 2);
    expect(listReads().map(([, , path]) => query(path).get("project"))).toEqual(["atlas", null]);
  });


  it("checks the exact project after joining before any snapshot read, even when a sibling has the same name", async () => {
    const wrong = { id: "sibling", name: "Design", role: "member", projects: [{ id: "orion", name: "Atlas", role: "viewer" }] };
    fx.projectWorkspaces = [wrong];
    fx.navParams = launch();
    const read = vi.fn().mockRejectedValueOnce({ status: 503, message: "Fixture offline" })
      .mockResolvedValueOnce({ user: { id: "reader" }, orgs: [{ id: "org", workspaces: [wrong] }] })
      .mockResolvedValueOnce({ user: { id: "reader" }, orgs: [{ id: "org", workspaces: [wrong, ...workspace(["atlas"])] }] });
    fx.request.mockImplementation(async (account, method, path) => {
      expect(account).toBe("reader-account");
      expect(method).toBe("GET");
      if (path === "/me") return read();
      if (path === "/snapshots/atlas-packet") return { snapshot: entry("atlas"), content: "Exact Atlas material", readOnly: true };
      if (path.startsWith("/orgs/org/snapshots?")) return { snapshots: [entry("orion"), entry("atlas")] };
      throw new Error(path);
    });
    await draw();
    expect(listReads()).toEqual([]);
    expect(fx.fresh).not.toHaveBeenCalled();
    await click("Check project access");
    await waitText("Could not check project access.");
    expect(listReads()).toEqual([]);
    await click("Check project access");
    await waitText("This project is no longer available here.");
    expect(listReads()).toEqual([]);
    expect(bodies()).toEqual([]);
    await act(() => {
      const check = need(button("Check project access"), "recovery control");
      check.click(); check.click();
    });
    await waitText("Release research");
    expect(whereSelect()?.value).toBe("p:atlas");
    expect(whereSelect()?.selectedOptions[0]?.textContent).toBe("Design › Atlas");
    expect(listed()).toHaveLength(1);
    expect(listReads().map(([, , path]) => query(path).get("project"))).toEqual(["atlas"]);
    expect(read).toHaveBeenCalledTimes(3);
    const scopes = fx.fresh.mock.calls.filter(([, path]) => path.endsWith("/me"));
    expect(scopes).toHaveLength(3);
    for (const call of scopes) expect(call).toEqual(["GET", "/api/v1/portal/reader-account/me", undefined, { cache: "no-store", signal: expect.any(AbortSignal) }]);
    expect(bodies()).toEqual([]);
    await act(() => need(listed()[0]?.querySelector("button"), "atlas evidence").click());
    await waitText("Exact Atlas material");
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain("Design › Atlas");
    expect(bodies()).toHaveLength(1);
    expect(button("Share with a partner")).toBeUndefined();
  });

  it("does not accept a different viewer or a confirmation returned after the project changes", async () => {
    fx.projectWorkspaces = [];
    fx.navParams = launch();
    const response = { user: { id: "reader" }, orgs: [{ id: "org", workspaces: workspace(["atlas"]) }] };
    let deliver!: (value: typeof response) => void;
    const late = new Promise<typeof response>(resolve => { deliver = resolve; });
    fx.fresh.mockResolvedValueOnce({ ...response, user: { id: "other-reader" } }).mockReturnValueOnce(late);
    try {
      await draw();
      await click("Check project access");
      await waitText("Could not check project access.");
      expect(listReads()).toEqual([]);
      await click("Check project access");
      await waitText("Checking project access…");
      fx.navParams = launch("orion");
      await draw();
      expect(fx.fresh.mock.calls[1]?.[3]?.signal.aborted).toBe(true);
      await act(async () => { deliver(response); await late; });
      expect(listReads()).toEqual([]);
      expect(bodies()).toEqual([]);
      expect(root.textContent).toContain("This project isn’t in your current Portal list yet.");
    } finally { deliver(response); await late; }
  });

  it("excludes unscoped rows and derives the older cursor only from the selected project's last row", async () => {
    fx.projectWorkspaces = workspace();
    fx.navParams = launch();
    const total = Array.from({ length: 50 }, (_, n) => ({
      ...entry("atlas"), id: `atlas-${n}`, title: `Atlas evidence ${n}`, createdAt: 1_760_000_000_000 - n,
    }));
    const unrelated = { ...entry("orion"), createdAt: 1_730_000_000_000 };
    const noProject = { ...entry("atlas"), id: "no-project", title: "Not proven to be part of Atlas", projectId: null, createdAt: 1_700_000_000_000 };
    fx.request.mockImplementation(async (_account, method) => {
      expect(method).toBe("GET");
      return { snapshots: [...total, unrelated, noProject] }; // unchanged on before: this service is unpaged
    });
    await draw();
    await waitText("Atlas evidence 49");
    expect(listed()).toHaveLength(50);
    expect(root.textContent).not.toContain("Not proven to be part of Atlas");
    const older = need(button("Show older snapshots"), "older project evidence");
    await act(() => older.click());
    await waitText("No additional snapshots to show from this check.");
    expect(listReads().map(([, , path]) => query(path).get("before"))).toEqual([null, "1759999999951"]);
    expect(listReads().every(([, , path]) => query(path).get("project") === "atlas")).toBe(true);
    expect(button("Show older snapshots")).toBeUndefined();
    expect(listed()).toHaveLength(50);
    expect(bodies()).toEqual([]);
  });

  it("applies the same project filter to genuinely older responses before making any row actionable", async () => {
    fx.projectWorkspaces = workspace();
    fx.navParams = launch();
    const total = Array.from({ length: 50 }, (_, n) => ({
      ...entry("atlas"), id: `atlas-${n}`, title: `Atlas evidence ${n}`, createdAt: 1_760_000_000_000 - n,
    }));
    fx.request.mockImplementation(async (_account, method, path) => {
      expect(method).toBe("GET");
      return query(path).has("before")
        ? { snapshots: [{ ...entry("atlas"), id: "older-atlas", title: "Older Atlas" }, { ...entry("orion"), title: "Older wrong project" }] }
        : { snapshots: total };
    });
    await draw();
    await waitText("Atlas evidence 49");
    await click("Show older snapshots");
    await waitText("Older Atlas");
    expect(listed()).toHaveLength(51);
    expect(root.textContent).not.toContain("Older wrong project");
    expect(bodies()).toEqual([]);
  });

  it("does not show a mismatched fresh snapshot body even if the exact clicked id came back", async () => {
    fx.projectWorkspaces = workspace();
    fx.navParams = launch();
    fx.request.mockImplementation(async (_account, method, path) => {
      expect(method).toBe("GET");
      if (path === "/snapshots/atlas-packet") return {
        snapshot: { ...entry("orion"), id: "atlas-packet" }, content: "No title or body from a reassigned project.", readOnly: true,
      };
      return answer("atlas");
    });
    await draw();
    await waitText("Release research");
    await act(() => need(listed()[0]?.querySelector("button"), "exact Atlas row").click());
    await waitText("not shared with you");
    expect(root.textContent).not.toContain("No title or body from a reassigned project.");
    expect(bodies()).toHaveLength(1);
  });

  it("lets someone who follows the project link deliberately clear Where without auto-opening a body", async () => {
    fx.projectWorkspaces = workspace();
    fx.navParams = { ...launch(), snapshot: "not-an-invitation-to-open-a-body" };
    show();
    await draw();
    await waitText("Release research");
    expect(listed()).toHaveLength(1);
    const where = need(whereSelect(), "project Where");
    await act(() => { where.value = ""; where.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(listed()).toHaveLength(2));
    expect(listReads().map(([, , path]) => query(path).get("project"))).toEqual(["atlas", null]);
    expect(bodies()).toEqual([]);
  });
});
