// The team driver's event filter (mine() in src/collab.ts) against the host's real event shape: the host sends the bare
// workspace id and a top-level `account`, while the shell builds the scope with `<account>/<ws>`.
import { describe, expect, it } from "vitest";
import { collabScopeKey, type CollabScope } from "@mini/types";
import { createCollabRoom } from "../src/collab";
import { fakeCollabHost, fakePortal, teamScope } from "./harness";

type Card = { title: string };

/** A workspace room scoped the way the shell's scopeFor() builds it. */
function shellScope(): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "acc_1/ws_1" };
  return { ...teamScope("member", { project: false }), ...ids, key: collabScopeKey("workspace", ids) };
}

const hostEvent = (account: string, id: string, seq: number) => ({
  account, orgId: "org_1", actorId: "usr_2",
  scope: { kind: "workspace", workspaceId: "ws_1" },
  target: { kind: "collab", id: "dev.test.app/board" },
  data: { head: seq, session: "s_other", ops: [{ op: "set", id, value: { title: id }, seq }] },
});

describe("a team room's event filter", () => {
  it("takes an event with the bare workspace id for its own account and drops one for another account", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(shellScope(), { request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(room.status).toBe("live");

    h.hostEmit("portal.collab.ops", hostEvent("acc_1", "ours", 10));
    expect(room.get("ours")).toMatchObject({ value: { title: "ours" }, seq: 10, by: "usr_2" });

    // Same org, same bare workspace name, another account signed in on this host.
    h.hostEmit("portal.collab.ops", hostEvent("acc_2", "theirs", 11));
    expect(room.get("theirs")).toBeUndefined();
    h.hostEmit("portal.collab.presence", { ...hostEvent("acc_2", "x", 0), data: { peer: { session: "s9", id: "u9", name: "Eve", role: "member", at: 1 } } });
    expect(room.presence()).toEqual([]);
    room.close();
  });
});
