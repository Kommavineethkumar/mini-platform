import { describe, expect, it, vi } from "vitest";
import { Store, type Kv } from "../src/store";
import { DOC_KEY } from "../src/core/doc";
import { INBOX_KEY, queueSpec } from "../src/core/inbox";
import { NO_POLICY, chooseDoc, parsePolicy, parseTeamLayout, resolveInline, teamDoc } from "../src/core/orgPolicy";
import type { HostApi } from "../src/client";
import type { Doc, WidgetDecl } from "../src/core/types";

const decl = (appId: string, id: string, title: string): WidgetDecl => ({ appId, appName: appId, id, title, action: `${appId}.${id}.v1`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60 });
const pinned = decl("dev.mini.notes", "pinned", "Pinned notes");

describe("reading the policy", () => {
  it("takes the dashboard area; anything unpublished or odd means the person decides", () => {
    expect(parsePolicy(null)).toEqual(NO_POLICY);
    expect(parsePolicy({ org: "o1", policy: {} })).toEqual({ org: "o1", startPage: "person", inlineApprovals: "person" });
    expect(parsePolicy({ org: "o1", policy: { dashboard: { startPage: "dashboard", inlineApprovals: "off" } } })).toEqual({ org: "o1", startPage: "dashboard", inlineApprovals: "off" });
    expect(parsePolicy({ org: "o1", policy: { dashboard: { startPage: "elsewhere", inlineApprovals: 3 } } })).toEqual({ org: "o1", startPage: "person", inlineApprovals: "person" });
  });

  it("inline approvals: the org's on/off wins, otherwise the person's setting (on unless they turned it off)", () => {
    expect(resolveInline("on", false)).toEqual({ on: true, lockedByOrg: true });
    expect(resolveInline("off", true)).toEqual({ on: false, lockedByOrg: true });
    expect(resolveInline("person", undefined)).toEqual({ on: true, lockedByOrg: false });
    expect(resolveInline("person", true)).toEqual({ on: true, lockedByOrg: false });
    expect(resolveInline("person", false)).toEqual({ on: false, lockedByOrg: false });
  });
});

describe("the team layout", () => {
  const values = { layout: { items: [{ widget: "builtin:needs-you", size: "xl" }, "app:dev.mini.notes:pinned", { widget: "builtin:nope" }, { widget: "builtin:needs-you" }, { widget: "app:gone.app:thing" }] }, layoutMode: "fixed" };

  it("keeps the widgets it understands, once each, in order", () => {
    const t = parseTeamLayout(values)!;
    expect(t.mode).toBe("fixed");
    expect(t.items.map((i) => i.ref)).toEqual([{ t: "builtin", id: "needs-you" }, { t: "app", app: "dev.mini.notes", widget: "pinned" }, { t: "app", app: "gone.app", widget: "thing" }]);
    expect(t.items[0].size).toBe("xl");
    expect(parseTeamLayout({ layout: { items: [] } })).toBeNull();
    expect(parseTeamLayout({})).toBeNull();
    expect(parseTeamLayout(null)).toBeNull();
    expect(parseTeamLayout({ layout: { items: ["builtin:clock"] } })!.mode).toBe("suggested");
  });

  it("becomes a dashboard: sizes that the widget allows, an app's widget only if it is installed here", () => {
    const d = teamDoc(parseTeamLayout(values)!, [pinned]);
    expect(d.items.map((i) => [i.ref.t === "builtin" ? i.ref.id : (i.ref as any).widget, i.size])).toEqual([["needs-you", "xl"], ["pinned", "m"]]);
    expect(d.edited).toBe(false);
    expect(teamDoc(parseTeamLayout(values)!, []).items.length).toBe(1);
    // the same widget keeps the same id, so a rebuild does not reload everything
    expect(teamDoc(parseTeamLayout(values)!, [pinned]).items.map((i) => i.id)).toEqual(d.items.map((i) => i.id));
  });

  it("chooseDoc: fixed is always the team's; suggested yields to the person's own changes", () => {
    const team = parseTeamLayout({ layout: { items: ["builtin:clock"] } })!;
    const mine: Doc = { v: 1, items: [{ id: "a", ref: { t: "builtin", id: "links" }, size: "m" }], customs: {}, edited: true, seeded: [] };
    const untouched: Doc = { ...mine, edited: false };
    expect(chooseDoc(mine, team, [])).toMatchObject({ fixed: false, fromTeam: false, doc: mine });
    expect(chooseDoc(untouched, team, [])).toMatchObject({ fixed: false, fromTeam: true });
    expect(chooseDoc(null, team, [])).toMatchObject({ fixed: false, fromTeam: true });
    expect(chooseDoc(mine, { ...team, mode: "fixed" }, [])).toMatchObject({ fixed: true, fromTeam: true });
    expect(chooseDoc(mine, null, [])).toEqual({ doc: mine, fixed: false, fromTeam: false });
  });
});

// ---------------------------------------------------------------- the store

function memoryKv(initial: Record<string, unknown> = {}): Kv & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(initial));
  return { data, async get(k) { return structuredClone(data.get(k) ?? null); }, async set(k, v) { data.set(k, structuredClone(v)); }, async delete(k) { data.delete(k); } };
}
function host(over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: [pinned], source: "widgets" }; },
    async actions() { return []; },
    async invokeRead(action) { return { kind: "metric", value: 7, title: action }; },
    async invokePerson() { return {}; },
    async activity() { return []; },
    async requests() { return { ok: false, reason: "forbidden", message: "no" }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "",
    openView: vi.fn(),
    async askAgent() { return "intent"; },
    toast: vi.fn(),
    ...over,
  };
}
const orgHost = (values: Record<string, unknown>, dash: Record<string, unknown> = {}) =>
  host({ policy: async () => ({ org: "org_1", policy: { dashboard: dash } }), orgConfig: async () => ({ values, stale: false }) });
const make = (h: HostApi, kv: Kv, settings?: Record<string, unknown>) => new Store({ host: h, kv, saveDelayMs: 0, settings, clock: { now: () => 1, setTimer: () => ({}) as unknown, clearTimer: () => {} } as never });
const ids = (s: Store) => s.doc.value!.items.map((i) => (i.ref.t === "builtin" ? i.ref.id : i.ref.t === "app" ? i.ref.widget : i.ref.t === "action" ? i.ref.action : i.ref.id));

describe("Store with an organisation", () => {
  it("outside an org nothing changes: the default dashboard, saved as before, Approve and Deny on", async () => {
    const kv = memoryKv();
    const s = make(host(), kv);
    await s.load();
    expect(s.doc.value!.items.length).toBe(5);
    expect(s.policy.value).toEqual(NO_POLICY);
    expect(s.inline.value).toEqual({ on: true, lockedByOrg: false });
    expect(s.fixed.value).toBe(false);
    await s.flush();
    expect(kv.data.has(DOC_KEY)).toBe(true);
    s.dispose();
  });

  it("a suggested team layout is where a member starts, is not saved as theirs, and gives way to their own edit", async () => {
    const kv = memoryKv();
    const h = orgHost({ layout: { items: ["builtin:needs-you", "app:dev.mini.notes:pinned"] }, layoutMode: "suggested" });
    const s = make(h, kv);
    await s.load();
    expect(ids(s)).toEqual(["needs-you", "pinned"]);
    expect(s.fixed.value).toBe(false);
    await s.flush();
    expect(kv.data.has(DOC_KEY), "an untouched team dashboard is not the member's own").toBe(false);
    s.resize(s.doc.value!.items[0].id, "xl");
    await s.flush();
    expect((kv.data.get(DOC_KEY) as Doc).edited).toBe(true);
    s.dispose();
    // next time they see their own, even though the org still suggests the other
    const again = make(h, kv);
    await again.load();
    expect(again.doc.value!.items[0].size).toBe("xl");
    // "reset" goes back to the team's and forgets the saved one
    again.resetToDefault(); await again.flush();
    expect(ids(again)).toEqual(["needs-you", "pinned"]);
    expect(kv.data.has(DOC_KEY)).toBe(false);
    again.dispose();
  });

  it("keeps a member's own change on screen when the organisation is read again", async () => {
    const kv = memoryKv();
    const s = make(orgHost({ layout: { items: ["builtin:needs-you", "builtin:clock"] }, layoutMode: "suggested" }), kv);
    await s.load();
    const first = s.doc.value?.items[0];
    s.remove(first?.id ?? "");
    expect(ids(s)).toEqual(["clock"]);
    await s.portalChanged();
    expect(ids(s)).toEqual(["clock"]);
    s.dispose();
  });

  it("retains pending edits when a reset cannot be persisted", async () => {
    const kv = memoryKv();
    const s = make(orgHost({ layout: { items: ["builtin:clock"] } }), kv);
    await s.load();
    s.rename(s.doc.value!.items[0].id, "unsaved");
    kv.delete = async () => { throw Error("disk full"); };
    s.resetToDefault(); await s.flush();
    expect(s.doc.value!.items[0].title).toBe("unsaved");
    expect(s.toastText.value).toMatch(/reset/);
    await s.flush();
    expect(JSON.stringify(kv.data.get(DOC_KEY))).toContain("unsaved");
    s.dispose();
  });

  it("a fixed team layout cannot be changed, saved over or added to by the Agent", async () => {
    const kv = memoryKv({ [DOC_KEY]: { v: 1, items: [{ id: "a", ref: { t: "builtin", id: "links" }, size: "m" }], customs: {}, edited: true, seeded: [] } });
    const h = orgHost({ layout: { items: ["builtin:needs-you", "builtin:clock"] }, layoutMode: "fixed" });
    const s = make(h, kv);
    s.editing.value = true;
    await s.load();
    expect(ids(s)).toEqual(["needs-you", "clock"]);
    expect(s.fixed.value).toBe(true);
    expect(s.editing.value).toBe(false);
    const before = JSON.stringify(s.doc.value);
    s.remove(s.doc.value!.items[0].id);
    s.resize(s.doc.value!.items[0].id, "xl");
    s.reorder(s.doc.value!.items.map((i) => i.id).reverse());
    s.replaceDoc({ ...s.doc.value!, items: [] });
    s.resetToDefault();
    expect(JSON.stringify(s.doc.value)).toBe(before);
    expect(s.toastText.value).toContain("organisation");
    await s.flush();
    expect((kv.data.get(DOC_KEY) as Doc).items[0].ref).toEqual({ t: "builtin", id: "links" });
    // a widget the Agent queued waits; it is not lost
    const q = queueSpec([], { title: "T", action: "x.y.v1", template: "metric" });
    kv.data.set(INBOX_KEY, q.inbox);
    expect(await s.pullInbox()).toBeNull();
    expect((kv.data.get(INBOX_KEY) as unknown[]).length).toBe(1);
    s.dispose();
  });

  it("the org decides Approve and Deny, or leaves it to the person's setting", async () => {
    const kv = memoryKv();
    const off = make(orgHost({}, { inlineApprovals: "off" }), kv, { inlineApprovals: true });
    await off.load();
    expect(off.inline.value).toEqual({ on: false, lockedByOrg: true });
    const on = make(orgHost({}, { inlineApprovals: "on" }), kv, { inlineApprovals: false });
    await on.load();
    expect(on.inline.value).toEqual({ on: true, lockedByOrg: true });
    const mine = make(orgHost({}, { inlineApprovals: "person" }), kv, { inlineApprovals: false });
    await mine.load();
    expect(mine.inline.value).toEqual({ on: false, lockedByOrg: false });
    mine.setMine({ inlineApprovals: true });
    expect(mine.inline.value.on).toBe(true);
    for (const s of [off, on, mine]) s.dispose();
  });

  it("a host that cannot answer (an older Mini, no org) leaves everything as it was", async () => {
    const s = make(host({ policy: async () => { throw new Error("nope"); }, orgConfig: async () => { throw new Error("nope"); } }), memoryKv());
    await s.load();
    expect(s.policy.value).toEqual(NO_POLICY);
    expect(s.doc.value!.items.length).toBe(5);
    s.dispose();
  });
});
