// @vitest-environment happy-dom
// An app's room in the person's other places, on a real Portal and real hosts (tools/e2e/two-people.ts): what comes back from a project,
// a workspace and a personal workspace, that a workspace the person is not in is never named, and that reading changes nothing.
// Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/elsewhere.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import type { FrameCtx } from "../frame/bridge";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null, url: "" }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const refused = (e: unknown) => new m.HostError(Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500), { code: "failed", message: String(e) } as never);
  const req = async (method: string, path: string, body?: unknown) => { try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); } catch (e) { throw refused(e); } };
  return {
    ...m, req,
    api: {
      ...m.api,
      appToken: (id: string, view: { id: string; instance: string; context: Context }) => req("POST", `/api/v1/apps/${id}/token`, { view: view.id, instance: view.instance, context: view.context }),
      capAs: async (token: string, cap: string, op: string, args: unknown) => {
        const { request } = await import("node:http");
        return new Promise((ok, no) => {
          const r = request(`${as.url}/api/v1/cap/${cap}/${op}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } }, (res) => {
            let text = "";
            res.on("data", (d) => { text += d; });
            res.on("end", () => { if (res.statusCode === 200) ok(JSON.parse(text)); else no(new m.HostError(res.statusCode ?? 500, { code: "failed", message: text } as never)); });
          });
          r.on("error", no);
          r.end(JSON.stringify(args));
        });
      },
    },
  };
});

import { lookElsewhere, readElsewhere } from "./elsewhereStore";
import { visibleFrames } from "./frames";
import { contexts } from "./store";

const APP = "dev.mini.creative";

it.skipIf(!process.env.MINI_E2E_BINARY)("reads the same room in the person's other projects and workspaces, with their own rights, and changes nothing", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch plan" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), enc = encodeURIComponent;
    const project = async (name: string, who: (typeof asha)[]) => {
      const { id } = (await t.admin("POST", `/workspaces/${t.workspace}/projects`, { name })).project as { id: string };
      for (const p of who) await t.admin("POST", `/projects/${id}/members`, { userId: p.id, role: "member" });
      return id;
    };
    const website = await project("Website refresh", [asha, ben]);
    // Everyone in a workspace can open its projects, so what Asha may not see is another workspace.
    const quiet = (await t.admin("POST", `/orgs/${t.org}/workspaces`, { name: "Quiet room" })).workspace.id as string;
    await t.admin("POST", `/workspaces/${quiet}/members`, { userId: ben.id, role: "member" });
    for (const p of [asha, ben]) await p.call("POST", `/accounts/${p.account}/refresh`, {});
    const room = (p: typeof asha, kind: string, id: string, tail = "") => `/collab/${kind}/${enc(id)}/sessions${tail}?account=${enc(p.account)}&org=${enc(t.org)}&app_id=${APP}`;
    const write = (kind: string, id: string, ops: unknown[]) => ben.call("POST", room(ben, kind, id, "/ops"), { session: "e2e", ops });
    const session = (title: string) => ({ title, kind: "meeting", by: { id: ben.id, name: "Ben" }, at: Date.now() });
    await write("project", website, [{ op: "set", id: "web1", value: session("Home page ideas") }, { op: "set", id: "web2", value: session("Taken off") }]);
    await write("project", website, [{ op: "del", id: "web2" }]);
    await write("workspace", ben.context.workspace, [{ op: "set", id: "ws1", value: session("Studio retro") }]);
    await write("workspace", `${ben.account}/${quiet}`, [{ op: "set", id: "q1", value: session("Not for Asha") }]);

    // Asha's own workspace on this device, where Creative has a session too.
    const tree = (await asha.call("GET", "/contexts")) as ContextsTree;
    const home = { workspace: tree.local[0]?.id ?? "" };
    const { token } = (await asha.call("POST", `/apps/${APP}/token`, { instance: "home", context: home })) as { token: string };
    as.call = asha.call as Call; as.url = asha.url;
    const { api } = await import("../api/client");
    await api.capAs(token, "storage.kv", "set", { key: "collab/v1/p/sessions/e/mine", value: { value: session("On my own"), seq: 1, by: "me", at: 1 }, expectedWorkspace: home.workspace });

    contexts.value = tree;
    visibleFrames.value = new Set(["i1"]);
    const before = JSON.stringify(await asha.call("GET", room(asha, "project", website)));
    const answer = await readElsewhere({ appId: APP, itemId: "i1", context: asha.context } as unknown as FrameCtx, "sessions");
    if (!answer.ok) throw new Error(answer.reason);
    const seen = answer.places.map((p) => [p.kind, p.label.project ?? p.label.workspace, p.state, p.entries.map((e) => (e.value as { title: string }).title)]);
    expect(seen).toEqual([
      ["project", "Website refresh", "ready", ["Home page ideas"]],
      ["workspace", "Studio", "ready", ["Studio retro"]],
      ["personal", tree.local[0]?.name, "ready", ["On my own"]],
    ]);
    expect(JSON.stringify(answer)).not.toMatch(/Quiet|Not for Asha/);
    expect(JSON.stringify(await asha.call("GET", room(asha, "project", website)))).toBe(before);

    // One real session there: Asha looks into it from her project, and a session nobody wrote in is empty, not made.
    const path = (session: string) => room(asha, "project", website).replace("/sessions", `/s.${session}`);
    await ben.call("POST", room(ben, "project", website, "/ops").replace("/sessions", "/s.web1"), { session: "e2e", ops: [
      { op: "set", id: "c1", value: { t: "card", text: "Bigger search box", lane: "actions", by: { id: ben.id, name: "Ben" }, at: 1 } }, { op: "set", id: "c2", value: "Taken off" }] });
    await ben.call("POST", room(ben, "project", website, "/ops").replace("/sessions", "/s.web1"), { session: "e2e", ops: [{ op: "del", id: "c2" }] });
    const there = answer.places[0]?.context as Context, frame = { appId: APP, itemId: "i1", context: asha.context } as unknown as FrameCtx;
    const was = JSON.stringify(await asha.call("GET", path("web1")));
    expect(await lookElsewhere(frame, there, "s.web1")).toEqual({ ok: true, entries: [{ id: "c1", value: expect.objectContaining({ text: "Bigger search box" }) }] });
    expect(JSON.stringify(await asha.call("GET", path("web1")))).toBe(was);
    expect(await lookElsewhere(frame, there, "s.never")).toEqual({ ok: true, entries: [] });
    expect(await lookElsewhere(frame, { ...there, workspace: `${asha.account}/${quiet}`, project: undefined }, "s.web1")).toEqual({ ok: false, reason: "refused" });
    expect(await lookElsewhere({ ...frame, context: home } as FrameCtx, there, "s.web1")).toEqual({ ok: false, reason: "refused" });
  } finally { await t.end(); }
}, 90_000);
