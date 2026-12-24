// One portal room and several people on it, on the SDK's real rooms.
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp } from "@mini/types";
import { createCollabRoom } from "@mini/sdk";
import { fakeCollabHost, fakeKv, fakePortal } from "../../../sdk/js/test/harness";
import { PAST_LIMITS, createPast, pastProblem, type PastLimits, type PastValue } from "../src/index";

export interface Item { id: string; words: string }
export const valid = (id: string, v: unknown) => ((v as Item | null)?.id === id && typeof (v as Item).words === "string" ? null : "not an item");

export function team() {
  const portal = fakePortal(), people = new Set<{ id: string; h: ReturnType<typeof fakeCollabHost> }>(), closers: (() => void)[] = [];
  portal.clock = Date.now();
  const state = { up: true, opened: 0 };
  const person = (name: string, role: CollabRole = "member", limits?: Partial<PastLimits>, now?: () => number) => {
    const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" }, id = `usr_${name.toLowerCase()}`;
    const scope: CollabScope = { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id, name } };
    const h = fakeCollabHost(scope, { kv: fakeKv("ws_1"), request: async (method, path, body) => {
      if (!state.up) throw new TypeError("no connection");
      portal.who = id;
      const answer = await portal.request(method, path, body) as { applied?: { i: number; seq: number }[] };
      if (method === "POST" && path.includes("/ops")) {
        const sent = (body as { ops: WireOp[] }).ops, ops = (answer.applied ?? []).map(({ i, seq }) => ({ ...sent[i], seq, by: id, at: portal.clock }));
        if (ops.length) for (const p of people) if (p.id !== id) p.h.hostEmit("portal.collab.ops", { room: "things-past", scopeKey: scope.key, data: { head: portal.head, session: "s_other", ops: JSON.parse(JSON.stringify(ops)) } });
      }
      return answer;
    } });
    people.add({ id, h });
    const past = createPast<Item>({
      self: { id, name }, same: (a, b) => a.words === b.words, limits: { ...PAST_LIMITS, restMs: 5, ...limits }, now,
      room: () => { state.opened++; return createCollabRoom<PastValue<Item>>(h.host, "things-past", { validate: pastProblem(valid), presenceMs: 0, maxEntryBytes: PAST_LIMITS.entryBytes }); },
    });
    closers.push(() => past.close());
    return past;
  };
  return { portal, state, person, end: () => { for (const c of closers.splice(0)) c(); }, live: () => Object.values(portal.entries).filter((e) => !e.tomb).map((e) => e.value as PastValue<Item>) };
}
export const item = (words: string, id = "i1"): Item => ({ id, words });
export const rest = (ms = 40) => new Promise((r) => setTimeout(r, ms));
