// Organisation pages for Notes (orgPages.ts, D93): who may publish, what is sent, how a refusal reads, and the rows on Notes'
// shelf. The portal's own rules (who may change a page, revisions, secrets) are tested in crates/mini-portal.
import { describe, expect, it } from "vitest";
import { parseKeptList } from "@mini/sdk/kept";
import manifest from "../manifest.json";
import { PAGES_SOURCE, pageParam, pageRows, publishInput } from "./orgPages";
import worker from "./worker";

const NOTES = { kind: "app", appId: "dev.mini.notes" };
const CONTEXT = { account: "acct_1", org: "acct_1/org_9", workspace: "acct_1/ws_1" };
type Answer = { status: number; body: unknown };
interface Call { method: string; path: string; body?: unknown; account?: string }

function ctxOf(answer: (c: Call) => Answer, o: { actor?: unknown; task?: string; context?: Record<string, unknown> } = {}) {
  const calls: Call[] = [];
  const ctx = {
    actor: "actor" in o ? o.actor : NOTES, ...(o.task ? { task: o.task } : {}), context: o.context ?? CONTEXT, settings: {}, log() {},
    async cap(cap: string, op: string, args: Call) {
      expect([cap, op]).toEqual(["portal.api", "request"]);
      calls.push(args);
      return structuredClone(answer(args));
    },
  };
  return { ctx: ctx as never, calls };
}
const publish = (input: unknown, ctx: never) => worker["portal.page.publish.v1"](input as never, ctx);
const takeDown = (input: unknown, ctx: never) => worker["portal.page.takeDown.v1"](input as never, ctx);
const saved = (revision = 1): Answer => ({ status: 200, body: { snapshot: { id: "snap_1", revision } } });
const refused = (status: number, detail?: unknown, message = "no"): Answer => ({ status, body: { error: { message, ...(detail ? { detail } : {}) } } });

describe("publishing a note as a page", () => {
  it("sends the title and the text, for the whole organisation, and says which page it became", async () => {
    const f = ctxOf(() => saved());
    expect(await publish({ title: " Time off ", content: "Ask your lead." }, f.ctx)).toEqual({ pageId: "snap_1", revision: 1, organisation: "org_9" });
    expect(f.calls).toEqual([{ account: "acct_1", method: "POST", path: "orgs/org_9/snapshots", body: { kind: "page", title: "Time off", content: "Ask your lead." } }]);
  });
  it("publishes the next revision over the one the person last published", async () => {
    const f = ctxOf(() => saved(3));
    expect((await publish({ title: "Time off", content: "New", pageId: "snap_1", revision: 2 }, f.ctx)).revision).toBe(3);
    expect(f.calls[0]).toMatchObject({ method: "PUT", path: "orgs/org_9/snapshots/snap_1", body: { title: "Time off", content: "New", revision: 2 } });
  });
  it("answers only the person's own Notes: an agent, a run, another app, the CLI and an outside caller reach nothing", async () => {
    for (const o of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.notes" } }, { actor: NOTES, task: "run_1" }, { actor: { kind: "app", appId: "dev.mini.agent" } }, { actor: { kind: "user" } }, { actor: { kind: "external", agentId: "x" } }, { actor: undefined }]) {
      const f = ctxOf(() => saved(), o);
      await expect(publish({ title: "t", content: "c" }, f.ctx), JSON.stringify(o)).rejects.toMatchObject({ code: "forbidden" });
      await expect(takeDown({ pageId: "snap_1" }, f.ctx)).rejects.toMatchObject({ code: "forbidden" });
      expect(f.calls).toEqual([]);
    }
  });
  it("is refused in a personal workspace, which has no organisation", async () => {
    const f = ctxOf(() => saved(), { context: { account: "acct_personal", workspace: "local:me" } });
    await expect(publish({ title: "t", content: "c" }, f.ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(f.calls).toEqual([]);
  });
  it("refuses what is no page before the portal is asked", () => {
    for (const bad of [undefined, {}, { title: "", content: "c" }, { title: "t", content: "  " }, { title: "x".repeat(201), content: "c" }, { title: "t", content: "c", pageId: "../orgs", revision: 1 }, { title: "t", content: "c", pageId: "snap_1" }, { title: "t", content: "c", pageId: "snap_1", revision: 0 }]) {
      expect(() => publishInput(bad), JSON.stringify(bad)?.slice(0, 60)).toThrow();
    }
  });
  it("puts each refusal in words the person can act on", async () => {
    const say = async (a: Answer, input: Record<string, unknown> = {}) => Promise.resolve(publish({ title: "t", content: "c", ...input }, ctxOf(() => a).ctx)).then(() => "", (e: Error) => e.message);
    expect(await say(refused(400, { code: "secrets_detected" }))).toContain("looks like a password or key");
    expect(await say(refused(409, { code: "page_changed", revision: 4 }), { pageId: "snap_1", revision: 2 })).toContain("Someone changed this page");
    expect(await say(refused(404), { pageId: "snap_1", revision: 2 })).toContain("taken down");
    expect(await say(refused(400, undefined, "kind must be one of conversation, run."))).toContain("does not have pages yet");
    expect(await say({ status: 200, body: { snapshot: { id: "snap_1" } } })).toContain("does not have pages yet");
  });
  it("taking down a page that is already gone is done", async () => {
    expect(await takeDown({ pageId: "snap_1" }, ctxOf(() => refused(404)).ctx)).toEqual({ ok: true });
    await expect(takeDown({ pageId: "snap_1" }, ctxOf(() => refused(403)).ctx)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("is an outside effect in the manifest, so Mini's own rules and its card apply", () => {
    for (const id of ["portal.page.publish.v1", "portal.page.takeDown.v1"]) expect(manifest.actions.find((a) => a.id === id)).toMatchObject({ sideEffect: "external", handler: "worker" });
  });
});

describe("pages on Notes' shelf", () => {
  const row = (id: string, o: Record<string, unknown> = {}) => ({ id, kind: "page", title: `Page ${id}`, createdAt: 1, updatedAt: null, workspaceId: null, createdBy: { id: "u", name: "Dana" }, ...o });
  it("lists the organisation's and this workspace's, last changed first, and opens each in the Portal", () => {
    const rows = pageRows({ snapshots: [row("snap_a"), row("snap_b", { updatedAt: 9 }), row("snap_c", { workspaceId: "ws_1", createdAt: 5 }), row("snap_d", { workspaceId: "ws_2" }), row("snap_e", { kind: "note" }), { junk: 1 }] }, "ws_1");
    expect(rows.map((r) => r.id)).toEqual(["snap_b", "snap_c", "snap_a"]);
    expect(rows[0]).toEqual({ id: "snap_b", source: "pages", title: "Page snap_b", badge: "Page", scope: "Dana", updatedAt: 9, open: { view: "main", params: { section: "shared", page: "snap_b" } } });
    expect(rows.map((r) => pageParam(r.open.params))).toEqual(["snap_b", "snap_c", "snap_a"]);
  });
  it("is there with no repository connected, and stays within what Notes accepts", async () => {
    const f = ctxOf((c) => c.path.includes("/snapshots?") ? { status: 200, body: { snapshots: [row("snap_a")] } } : { status: 200, body: { connected: false } });
    const out = await worker["portal.kept.list.v1"]({}, f.ctx);
    expect(out).toMatchObject({ sources: [{ ...PAGES_SOURCE, count: 1 }], total: 1 });
    expect(parseKeptList(JSON.parse(JSON.stringify(out)))).toEqual(out);
    expect((await worker["portal.kept.list.v1"]({ query: "nothing like it" }, f.ctx)).items).toEqual([]);
    expect((await worker["portal.kept.list.v1"]({ query: "PAGE snap" }, f.ctx)).items).toHaveLength(1);
  });
  it("takes only a page id from a view's params", () => {
    for (const bad of [undefined, {}, { section: "shared" }, { section: "knowledge", page: "snap_a" }, { section: "shared", page: "../x" }, { section: "shared", page: 4 }]) expect(pageParam(bad)).toBeUndefined();
  });
});
