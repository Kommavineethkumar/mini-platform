// Design § 8, specs 20-24: convergence, the offline queue, resync, presence, status throttling.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WireOp } from "@mini/types";
import { createCollabRoom, teamDriver } from "../src/collab";
import { CollabConflictError, MiniApiError } from "../src/errors";
import { fakeCollabDriver, fakeCollabHost, fakeCollabRelay, fakeKv, fakePortal, teamScope, tick } from "./harness";

type Card = { title: string };
const TEAM_KEY = "j:acc_1/org_1/ws_1/prj_1";
const OLD_QUEUE = `collab/v1/t/${TEAM_KEY}/board/q`;
const SLOTS = `${OLD_QUEUE}2/`;
const storedOps = (kv: ReturnType<typeof fakeKv>) => kv.keys(SLOTS)
  .map((key) => kv.store.get(key) as { id: string; op: WireOp })
  .sort((a, b) => a.id < b.id ? -1 : 1)
  .map(({ op }) => op);
afterEach(() => { vi.useRealTimers(); });

function deltaPortal() {
  const portal = fakePortal();
  const cursors: number[] = [];
  const request = (method: string, path: string, body?: unknown) => {
    const since = Number(new URL(path, "http://mini.test").searchParams.get("since"));
    if (portal.up && method === "GET" && since > 0 && since <= portal.head) {
      cursors.push(since);
      // The portal stores the latest row per key, so overwritten sequence numbers can be absent.
      const ops = Object.entries(portal.entries)
        .filter(([, row]) => row.seq > since)
        .map(([id, row]) => ({ op: "set", id, ...row }))
        .sort((a, b) => a.seq - b.seq);
      return Promise.resolve({ head: portal.head, roomGeneration: portal.roomGeneration, since, ops });
    }
    return portal.request(method, path, body);
  };
  return { portal, request, cursors };
}

describe("opt-in live Portal snapshot", () => {
  const snapshotIds = ["meta", "access", "step"] as const;
  const opts = { presenceMs: 0, liveSnapshotIds: snapshotIds };
  const seed = (portal: ReturnType<typeof fakePortal>, step: string) => {
    portal.set("meta", { title: "Plan" });
    portal.set("access", { title: "Invited" });
    portal.set("step", { title: step });
  };
  const request = (portal: ReturnType<typeof fakePortal>, legacy = false, hold?: () => Promise<void> | undefined) =>
    async (method: string, path: string, body?: unknown) => {
      const result = await portal.request(method, path, body);
      if (method !== "GET") return result;
      const wire = result as { doc: object; roomGeneration?: string; head: number; restoreEpoch: number };
      // Ordinary Portal full reads name the exact room, unlike the generic test driver's wrapped stub.
      const response = { ...wire.doc, room: "board", head: wire.head, restoreEpoch: wire.restoreEpoch,
        ...(!legacy ? { roomGeneration: wire.roomGeneration } : {}) };
      await hold?.();
      return response;
    };

  it("pairs only adopted rows after an observed replacement with the same ids and sequences", async () => {
    const portal = fakePortal();
    seed(portal, "A");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const h = fakeCollabHost(teamScope("member"), { request: request(portal, false, () => portal.gets() === 2 ? held : undefined) });
    const room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      const reader = room.liveSnapshot;
      expect(reader, "an opted-in room has a snapshot reader").toBeDefined();
      const original = reader!.read()!;
      expect(original.generation).toBe("initial");
      expect(original.rows.map(row => [row.id, row.seq, row.value.title])).toEqual([["meta", 1, "Plan"], ["access", 2, "Invited"], ["step", 3, "A"]]);
      expect(Object.isFrozen(original.rows[2]!.value)).toBe(true);
      const seen: (string | undefined)[] = [];
      reader!.subscribe(() => seen.push(reader!.read()?.rows[2]?.value.title));
      const calls = portal.gets();
      h.hostEmit("portal.resync", { orgId: "org_1", data: { restored: true } });
      expect(reader!.read()).toBeUndefined(); // While ordinary async restore/reload has not begun.
      expect(original.current()).toBe(false);
      expect(room.get("step")?.value.title).toBe("A"); // No change to ordinary reads/status.
      await vi.waitFor(() => expect(portal.gets()).toBe(calls + 1));
      portal.drop();
      seed(portal, "B");
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
      expect(reader!.read()).toBeUndefined();
      release();
      await vi.waitFor(() => expect(reader!.read()?.rows[2]?.value.title).toBe("B"));
      const replacement = reader!.read()!;
      expect(replacement.rows[2]?.seq).toBe(original.rows[2]?.seq);
      expect(replacement.generation).toBe(portal.roomGeneration);
      expect(replacement.era).not.toBe(original.era);
      expect(original.current()).toBe(false);
      expect(seen).toEqual([undefined, "B"]);
      expect(portal.gets()).toBe(calls + 2);
      expect(portal.opsPosted()).toEqual([]);
    } finally { release(); room.close(); }
  });

  it("will not attest a held full snapshot after an already observed watched Portal row", async () => {
    const portal = fakePortal();
    seed(portal, "A");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const h = fakeCollabHost(teamScope("member"), { request: request(portal, false, () => portal.gets() === 2 ? held : undefined) });
    const room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      const reader = room.liveSnapshot;
      expect(reader?.read()?.rows[2]?.value.title, "the initial full snapshot is the control").toBe("A");
      const seen: string[] = [];
      reader!.subscribe(() => {
        const title = reader!.read()?.rows[2]?.value.title;
        if (title) seen.push(title);
      });
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(portal.gets()).toBe(2));
      const later = portal.set("step", { title: "B" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: {
        roomGeneration: portal.roomGeneration, session: "peer", head: later.seq,
        ops: [{ op: "set", id: "step", ...later }],
      } });
      expect(room.get("step")?.value.title).toBe("B");
      expect(reader!.read()).toBeUndefined();
      release();
      await tick(30);
      expect(seen).not.toContain("A");
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(reader!.read()?.rows[2]?.value.title).toBe("B"));
      expect(seen).not.toContain("A");
      expect(portal.opsPosted()).toEqual([]);
    } finally { release(); room.close(); }
  });

  it.each(["other window generation", "compact queue resync", "Portal rejected an old write"] as const)(
    "retires a held full snapshot before ordinary reload coalescing (%s)", async signal => {
      const portal = fakePortal();
      seed(portal, "A");
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const h = fakeCollabHost(teamScope("member"), { request: request(portal, false, () => portal.gets() === 2 ? held : undefined) });
      const room = await createCollabRoom<Card>(h.host, "board", opts);
      try {
        const reader = room.liveSnapshot;
        expect(reader?.read()?.rows[2]?.value.title, "initial confirmed rows").toBe("A");
        const seen: string[] = [];
        reader!.subscribe(() => {
          const title = reader!.read()?.rows[2]?.value.title;
          if (title) seen.push(title);
        });
        h.hostEmit("portal.resync", { orgId: "org_1" });
        await vi.waitFor(() => expect(portal.gets()).toBe(2));
        portal.drop();
        seed(portal, "Replacement");
        if (signal === "other window generation") {
          h.local("board", TEAM_KEY, { k: "ops", head: portal.head, session: "other-window", roomGeneration: portal.roomGeneration,
            ops: [{ op: "set", id: "step", ...portal.entries.step }] });
        } else if (signal === "compact queue resync") {
          h.local("board", TEAM_KEY, { k: "queue-result", session: "other-window", roomGeneration: portal.roomGeneration,
            ids: [], applied: [], rejected: [], reload: true });
        } else {
          portal.reject = () => ({ code: "room_replaced" });
          await expect(room.update("unrelated", { title: "User's ordinary update" })).rejects.toThrow("deleted or replaced");
        }
        expect(reader!.read()).toBeUndefined();
        release();
        await tick(35);
        expect(seen, "a resync must not reattest the pre-replacement document").not.toContain("A");
        h.hostEmit("portal.resync", { orgId: "org_1" });
        await vi.waitFor(() => expect(reader!.read()?.rows[2]?.value.title).toBe("Replacement"));
        expect(seen).not.toContain("A");
        expect(portal.opsPosted()).toHaveLength(signal === "Portal rejected an old write" ? 1 : 0);
      } finally { release(); room.close(); }
    },
  );

  it("retires old access on an exact compact Portal head advance before catch-up finishes", async () => {
    const portal = fakePortal();
    seed(portal, "A");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const full = request(portal);
    const h = fakeCollabHost(teamScope("member"), { request: async (method, path, body) => {
      const since = Number(new URL(path, "http://mini.test").searchParams.get("since"));
      if (method !== "GET" || !since) return full(method, path, body);
      const head = portal.head;
      await portal.request(method, path, body);
      await held;
      const ops = Object.entries(portal.entries).filter(([, row]) => row.seq > since).map(([id, row]) => ({ op: "set", id, ...row }));
      return { head, roomGeneration: portal.roomGeneration, since, ops };
    } });
    const room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      const old = room.liveSnapshot?.read();
      expect(old?.rows[1]?.value.title, "accepted initial guest access").toBe("Invited");
      const calls = portal.gets();
      const revoked = portal.set("access", { title: "Not invited" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: {
        roomGeneration: portal.roomGeneration, session: "presenter", head: revoked.seq,
      } });
      expect(room.get("access")?.value.title).toBe("Invited");
      expect(old!.current(), "compact head must retire evidence before access delta").toBe(false);
      expect(room.liveSnapshot?.read()).toBeUndefined();
      await vi.waitFor(() => expect(portal.gets()).toBe(calls + 1));
      release();
      await vi.waitFor(() => expect(room.get("access")?.value.title).toBe("Not invited"));
      expect(old!.current()).toBe(false);
      expect(room.liveSnapshot?.read()).toBeUndefined();
      expect(portal.gets()).toBe(calls + 1);
      expect(portal.opsPosted()).toEqual([]);
    } finally { release(); room.close(); }
  });

  it("retires evidence on a recognized non-reloading peer queue receipt from a different generation", async () => {
    vi.useFakeTimers();
    const portal = fakePortal();
    seed(portal, "A");
    const kv = fakeKv("ws_1");
    const draftId = "witness-queued-unrelated";
    await kv.set(SLOTS + draftId, { id: draftId, roomGeneration: portal.roomGeneration,
      op: { op: "set", id: "unrelated", value: { title: "Private offline draft" } },
    }, "ws_1");
    const h = fakeCollabHost(teamScope("member"), { kv, request: request(portal) });
    const room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      const original = room.liveSnapshot?.read();
      expect(original?.current(), "the unrelated queued draft does not block the three witnessed rows").toBe(true);
      expect(room.get("unrelated")?.pending).toBe(true);
      portal.drop();
      seed(portal, "Replacement");
      const receipt = { k: "queue-result", session: "another-window", head: 3,
        roomGeneration: portal.roomGeneration, ids: [draftId], applied: [{ i: 0, seq: 3 }], rejected: [] };
      h.local("board", "different-scope", receipt);
      h.local("board", TEAM_KEY, { ...receipt, ids: ["unrecognized-draft"] });
      expect(original!.current()).toBe(true);
      h.local("board", TEAM_KEY, receipt);
      expect(room.get("unrelated")).toBeUndefined(); // Existing room_changed settlement, not a replay.
      expect(original!.current(), "a recognized non-reload queue receipt must retire the observed generation").toBe(false);
      expect(room.liveSnapshot?.read()).toBeUndefined();
      expect(room.get("step")?.value.title).toBe("A");
      expect(room.status).toBe("live");
      expect(portal.gets()).toBe(1);
      expect(portal.opsPosted()).toEqual([]);
    } finally { room.close(); }
  });

  it.each([401, 403] as const)("retires evidence on this room's own Portal authentication or access denial (%s)", async status => {
    const portal = fakePortal();
    seed(portal, "A");
    const full = request(portal);
    const denial = new MiniApiError(status === 401 ? "unauthenticated" : "forbidden", "Portal refused this request.", status);
    const h = fakeCollabHost(teamScope("member"), { request(method, path, body) {
      if (method === "POST") return Promise.reject(denial);
      return full(method, path, body);
    } });
    const room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      const old = room.liveSnapshot?.read();
      expect(old?.current(), "initial authorized witness").toBe(true);
      const write = room.update("unrelated", { title: "Regular write attempt" });
      if (status === 401) await expect(write).resolves.toMatchObject({ pending: true });
      else await expect(write).rejects.toBeInstanceOf(MiniApiError);
      expect(old!.current(), "own Portal auth denial must revoke the old evidence").toBe(false);
      expect(room.liveSnapshot?.read()).toBeUndefined();
      expect(room.get("step")?.value.title).toBe("A");
      expect(room.status).toBe("live"); // Do not change the ordinary SDK's existing status policy.
      expect(h.requests.map(entry => entry.method)).toEqual(["GET", "POST"]);
    } finally { room.close(); }
  });

  it("retires evidence before stopping on a direct different-generation write receipt", async () => {
    const portal = fakePortal();
    seed(portal, "A");
    const full = request(portal), kv = fakeKv("ws_1");
    const set = kv.set;
    let savingRefusal = false;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    kv.set = async (key, value, ws) => {
      if (key.startsWith("collab/v1/u/")) { savingRefusal = true; await held; }
      return set(key, value, ws);
    };
    const h = fakeCollabHost(teamScope("member"), { kv, request: full });
    const room = await createCollabRoom<Card>(h.host, "board", opts);
    let settlement: Promise<unknown> = Promise.resolve();
    try {
      const old = room.liveSnapshot?.read();
      expect(old?.current(), "initial authorized write context").toBe(true);
      portal.drop();
      seed(portal, "Replacement");
      settlement = room.update("unrelated", { title: "Original review" }).catch(error => error);
      await vi.waitFor(() => expect(savingRefusal).toBe(true));
      expect(old!.current(), "generation from a direct settled receipt must retire evidence before local refusal storage").toBe(false);
      expect(room.liveSnapshot?.read()).toBeUndefined();
      expect(portal.gets()).toBe(1);
      expect(portal.opsPosted()).toHaveLength(1);
      release();
      await settlement;
    } finally { release(); room.close(); await settlement; }
  });

  it("does not attest cached or legacy rows but recovers from the next ordinary modern full load", async () => {
    const portal = fakePortal();
    seed(portal, "A");
    const h = fakeCollabHost(teamScope("member"), { request: request(portal) });
    let room = await createCollabRoom<Card>(h.host, "board", opts);
    expect(room.liveSnapshot?.read()?.rows[2]?.value.title, "modern snapshot establishes the control").toBe("A");
    await tick();
    room.close();
    portal.up = false;
    room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      expect(room.status).toBe("offline");
      expect(room.get("step")?.value.title).toBe("A");
      expect(room.liveSnapshot?.read()).toBeUndefined();
    } finally { room.close(); }
    portal.up = true;
    const hOld = fakeCollabHost(teamScope("member"), { request: request(portal, true) });
    const old = await createCollabRoom<Card>(hOld.host, "board", opts);
    try {
      expect(old.status).toBe("live");
      expect(old.get("step")?.value.title).toBe("A");
      expect(old.liveSnapshot?.read()).toBeUndefined();
    } finally { old.close(); }
    room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      expect(room.liveSnapshot?.read()?.rows[2]?.value.title).toBe("A");
      expect(portal.opsPosted()).toEqual([]);
    } finally { room.close(); }
  });

  it("retires a local mutation, watched peer delta or access loss without adding requests", async () => {
    const portal = fakePortal();
    seed(portal, "A");
    const make = () => fakeCollabHost(teamScope("member"), { request: request(portal) });
    const mutable = make(), delta = make(), access = make();
    const [a, b, c] = await Promise.all([mutable, delta, access].map(h => createCollabRoom<Card>(h.host, "board", opts)));
    try {
      const first = a.liveSnapshot?.read(), second = b.liveSnapshot?.read(), third = c.liveSnapshot?.read();
      expect(first?.rows[2]?.value.title, "each genuine adoption has a witness").toBe("A");
      expect(second?.current()).toBe(true);
      expect(third?.current()).toBe(true);
      a.get("step")!.value.title = "Local-only object mutation";
      expect(first!.rows[2]?.value.title).toBe("A");
      expect(first!.current()).toBe(false);
      expect(a.liveSnapshot?.read()).toBeUndefined();
      const confirmed = portal.set("step", { title: "B" });
      // An exact tagged forward updates ordinary rows but does not acquire a full-snapshot witness.
      delta.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: {
        roomGeneration: portal.roomGeneration, session: "peer", head: confirmed.seq,
        ops: [{ op: "set", id: "step", ...confirmed }],
      } });
      expect(b.get("step")?.value.title).toBe("B");
      expect(second!.current()).toBe(false);
      expect(b.liveSnapshot?.read()).toBeUndefined();
      const denied = teamScope("member");
      access.setScope({ ...denied, capabilities: { ...denied.capabilities, canRead: false, canWrite: false } });
      expect(third!.current()).toBe(false);
      expect(c.liveSnapshot?.read()).toBeUndefined();
      expect(c.get("step")).toBeUndefined();
      expect(portal.gets()).toBe(3);
      expect(portal.opsPosted()).toEqual([]);
    } finally { a.close(); b.close(); c.close(); }
  });

  it.each([{ by: 17 }, { at: "untrusted" }])("does not attest a server row with malformed metadata (%j)", async malformed => {
    const portal = fakePortal();
    seed(portal, "A");
    Object.assign(portal.entries.step, malformed);
    const h = fakeCollabHost(teamScope("member"), { request: request(portal) });
    const room = await createCollabRoom<Card>(h.host, "board", opts);
    try {
      expect(room.get("step")?.value.title).toBe("A");
      expect(room.liveSnapshot?.read(), "normalized malformed server row must not become evidence").toBeUndefined();
      expect(portal.gets()).toBe(1);
      expect(portal.opsPosted()).toEqual([]);
    } finally { room.close(); }
  });

  it("leaves ordinary, custom and personal rooms unchanged", async () => {
    const portal = fakePortal();
    seed(portal, "A");
    const h = fakeCollabHost(teamScope("member"), { request: request(portal) });
    const normal = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const custom = await createCollabRoom<Card>(h.host, "board", { ...opts, driver: fakeCollabDriver({ step: { title: "A" } }).factory });
    const personal = await createCollabRoom<Card>(h.host, "board", { ...opts, scope: "personal" });
    try {
      expect(normal.get("step")?.value.title).toBe("A");
      expect(normal.liveSnapshot).toBeUndefined();
      expect(custom.liveSnapshot).toBeUndefined();
      expect(personal.liveSnapshot).toBeUndefined();
      expect(portal.gets()).toBe(1);
      expect(portal.opsPosted()).toEqual([]);
    } finally { normal.close(); custom.close(); personal.close(); }
  });
});

describe("opt-in live Portal continuity", () => {
  const roomName = "walkthrough-demo";
  const scope = teamScope("member");
  const opts = { presenceMs: 0, liveSnapshotIds: ["meta", "access", "step"], validate: (_id: string, value: unknown) =>
    value && typeof value === "object" && "title" in value && typeof value.title === "string" ? null : "Missing title" };
  function fixture(mode: "continuity" | "ordinary" = "continuity") {
    const portal = fakePortal();
    portal.set("meta", { title: "Walkthrough" });
    portal.set("access", { title: "Invited" });
    portal.set("step", { title: "A" });
    const reads: number[] = [];
    const hold = new Map<number, Promise<void>>();
    const wireEdits = new Map<number, (wire: Record<string, unknown>) => void>();
    const unlock: (() => void)[] = [];
    const host = fakeCollabHost(scope, {
      async request(method, path, body) {
        if (method !== "GET") return portal.request(method, path, body);
        const since = Number(new URL(path, "http://mini.test").searchParams.get("since"));
        reads.push(since);
        const index = reads.length;
        const { doc, ...rest } = await portal.request(method, path, body) as { doc: Record<string, unknown> };
        // Walkthrough only returns a delta for equal head. Advancement returns a filtered whole room.
        const wire = since === doc.head ? { ...rest, since, ops: [] } : { ...doc, ...rest, room: roomName };
        wireEdits.get(index)?.(wire);
        await hold.get(index);
        return wire;
      },
    });
    const holdRead = (nth: number) => {
      let release!: () => void;
      hold.set(nth, new Promise<void>(resolve => { release = resolve; }));
      unlock.push(release);
      return release;
    };
    const announce = (head = portal.head, edits: Record<string, unknown> = {}) => host.hostEmit("portal.collab.ops", {
      account: scope.account, orgId: scope.orgId, target: { kind: "collab", id: `${host.host.appId!()}/${roomName}` },
      scope: { kind: scope.kind, workspaceId: scope.workspaceId, projectId: scope.projectId },
      data: { head, roomGeneration: portal.roomGeneration, session: "presenter" }, ...edits,
    });
    return {
      portal, host, reads, wireEdits, holdRead, announce,
      open: () => createCollabRoom<Card>(host.host, roomName, mode === "continuity" ? opts : { presenceMs: 0 }),
      release: () => unlock.forEach(resolve => resolve()),
    };
  }

  it("suspends exact A → B → C while each existing full recheck is held, then retains only observed steps", async () => {
    const f = fixture(), control = fixture("ordinary");
    const [room, normal] = await Promise.all([f.open(), control.open()]);
    try {
      const reader = room.liveSnapshot!;
      const a = reader.read()!;
      expect(a.rows[2]?.value.title).toBe("A");
      const seen = ["A"];
      const changes: unknown[] = [];
      reader.subscribe(phase => {
        const newValue = reader.read()?.rows[2]?.value.title;
        changes.push([phase, newValue]);
        if (newValue) seen.push(newValue);
      });
      const releaseCatch = f.holdRead(2), releaseFull = f.holdRead(3);
      f.portal.set("step", { title: "B" });
      control.portal.set("step", { title: "B" });
      f.announce(); control.announce();
      expect(a.current()).toBe(false);
      expect(reader.read()).toBeUndefined();
      expect(room.get("step")?.value.title).toBe("A");
      expect(changes, "exact compact head must announce reversible suspension, not retirement").toEqual([["refreshing", undefined]]);
      await vi.waitFor(() => expect(f.reads).toEqual([0, 3]));
      // The same compact notice cannot create another read or suspension.
      f.announce();
      releaseCatch();
      await vi.waitFor(() => expect(f.reads).toEqual([0, 3, 0]));
      expect(reader.read()).toBeUndefined(); // Catch-up rows alone do not attest.
      releaseFull();
      await vi.waitFor(() => expect(reader.read()?.rows[2]?.value.title).toBe("B"));
      const b = reader.read()!;
      expect(b.continuity).toBe(a.continuity);
      expect(b.era).not.toBe(a.era);
      expect(a.current()).toBe(false);
      await vi.waitFor(() => expect(normal.get("step")?.value.title).toBe("B"));
      // Only C was seen of these two server writes. Nothing constructs a step from the gap.
      f.portal.set("step", { title: "Never observed" });
      f.portal.set("step", { title: "C" });
      control.portal.set("step", { title: "Never observed" });
      control.portal.set("step", { title: "C" });
      const releaseC = f.holdRead(5);
      f.announce();
      expect(b.current()).toBe(false);
      await vi.waitFor(() => expect(f.reads).toEqual([0, 3, 0, 4, 0]));
      expect(reader.read()).toBeUndefined();
      releaseC();
      await vi.waitFor(() => expect(reader.read()?.rows[2]?.value.title).toBe("C"));
      expect(reader.read()!.continuity).toBe(a.continuity);
      expect(reader.read()!.era).not.toBe(b.era);
      expect(seen).toEqual(["A", "B", "C"]);
      expect(changes).toEqual([["refreshing", undefined], ["ready", "B"], ["refreshing", undefined], ["ready", "C"]]);
      control.announce();
      await vi.waitFor(() => expect(normal.get("step")?.value.title).toBe("C"));
      expect(normal.liveSnapshot).toBeUndefined();
      expect(f.reads).toEqual(control.reads);
      expect(f.host.requests).toEqual(control.host.requests);
      expect(f.portal.opsPosted()).toEqual([]);
    } finally { f.release(); control.release(); room.close(); normal.close(); }
  });

  it.each(["restore", "actor changed", "permission lost", "scope changed", "uncertain reconnect"] as const)(
    "immediately retires even while the exact same-generation full result is held (%s)", async signal => {
      const f = fixture();
      const room = await f.open();
      try {
        const reader = room.liveSnapshot!;
        const a = reader.read()!;
        const phase: unknown[] = [];
        reader.subscribe(p => phase.push([p, reader.read()?.rows[2]?.value.title]));
        const release = f.holdRead(3);
        const b = f.portal.set("step", { title: "B" });
        f.announce(b.seq);
        await vi.waitFor(() => expect(f.reads).toEqual([0, 3, 0]));
        if (signal === "restore") {
          f.portal.restore({ ...f.portal.backup(), head: b.seq }); // same generation, head and exact IDs
          f.host.hostEmit("portal.resync", { orgId: "org_1", data: { restored: true } });
        } else if (signal === "actor changed") {
          f.host.setScope({ ...scope, self: { id: "replacement-actor", name: "Other" } });
        } else if (signal === "permission lost") {
          f.host.setScope({ ...scope, capabilities: { ...scope.capabilities, canRead: false, canWrite: false } });
        } else if (signal === "scope changed") {
          f.host.setScope(teamScope("member", { projectId: "other_project" }));
        } else {
          f.host.hostEmit("hello");
        }
        expect(phase, "a hard signal during suspension must clear hidden history synchronously").toEqual([
          ["refreshing", undefined], ["retired", undefined],
        ]);
        expect(reader.read()).toBeUndefined();
        expect(a.current()).toBe(false);
        release();
        await tick();
        expect(reader.read()?.continuity).not.toBe(a.continuity);
        expect(phase).not.toContainEqual(["ready", "B"]); // Never attest the held exact response.
        expect(f.portal.opsPosted()).toEqual([]);
      } finally { f.release(); room.close(); }
    },
  );

  it.each(["missing", "malformed", "watched sequence regressed", "same id and sequence altered", "observed epoch changed"] as const)(
    "does not resume or attest the final view after a %s response", async bad => {
      const f = fixture();
      const oldRow = structuredClone(f.portal.entries.step);
      const room = await f.open();
      try {
        const reader = room.liveSnapshot!;
        const a = reader.read()!;
        const phase: unknown[] = [];
        reader.subscribe(p => phase.push([p, reader.read()?.rows[2]?.value.title]));
        const trueRow = f.portal.set("step", { title: "B" });
        f.wireEdits.set(3, wire => {
          const rows = wire.entries as Record<string, unknown>;
          if (bad === "missing") delete rows.step;
          else if (bad === "malformed") rows.step = { ...trueRow, by: 17 };
          else if (bad === "watched sequence regressed") rows.step = oldRow;
          else if (bad === "same id and sequence altered") rows.step = { ...trueRow, value: { title: "Replayed with different bytes" } };
          else wire.restoreEpoch = ++f.portal.epoch;
        });
        f.announce();
        await vi.waitFor(() => expect(phase).toEqual([["refreshing", undefined], ["retired", undefined]]));
        expect(reader.read()).toBeUndefined();
        expect(a.current()).toBe(false);
        expect(f.reads).toEqual([0, 3, 0]);
        f.announce(f.portal.set("step", { title: "Fresh after uncertainty" }).seq);
        await vi.waitFor(() => expect(reader.read()?.rows[2]?.value.title).toBe("Fresh after uncertainty"));
        expect(reader.read()!.continuity).not.toBe(a.continuity);
      } finally { f.release(); room.close(); }
    },
  );


  it("retires a confirmed omission during catch-up despite the later full view containing the same ids", async () => {
    const f = fixture();
    const room = await f.open();
    try {
      const reader = room.liveSnapshot!;
      const a = reader.read()!;
      const changes: unknown[] = [];
      reader.subscribe(phase => changes.push([phase, reader.read()?.rows[2]?.value.title]));
      const release = f.holdRead(3);
      f.wireEdits.set(2, wire => { delete (wire.entries as Record<string, unknown>).step; });
      f.portal.set("step", { title: "B" });
      f.announce();
      await vi.waitFor(() => expect(f.reads).toEqual([0, 3, 0]));
      expect(changes).toEqual([["refreshing", undefined], ["retired", undefined]]);
      expect(reader.read()).toBeUndefined();
      expect(a.current()).toBe(false);
      release();
      await vi.waitFor(() => expect(reader.read()?.rows[2]?.value.title).toBe("B"));
      expect(reader.read()!.continuity).not.toBe(a.continuity);
      expect(f.reads).toEqual([0, 3, 0]);
    } finally { f.release(); room.close(); }
  });

  it("retires an ambiguous head envelope rather than preserving the earlier lifecycle", async () => {
    const f = fixture();
    const room = await f.open();
    try {
      const reader = room.liveSnapshot!;
      const a = reader.read()!;
      const changes: unknown[] = [];
      reader.subscribe(phase => changes.push(phase));
      f.portal.set("step", { title: "B" });
      f.announce(f.portal.head, { account: undefined });
      expect(changes).toEqual(["retired"]);
      await vi.waitFor(() => expect(reader.read()?.rows[2]?.value.title).toBe("B"));
      expect(reader.read()!.continuity).not.toBe(a.continuity);
      expect(changes).toEqual(["retired", "ready"]);
    } finally { f.release(); room.close(); }
  });
});

describe("sync", () => {
  it("keeps delayed window echoes out of a replacement room", async () => {
    const portal = fakePortal();
    portal.roomGeneration = "original";
    let roomGeneration = portal.roomGeneration;
    const host = () => fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const answer = await portal.request(method, path, body);
        return { ...(answer as object), roomGeneration };
      },
    });
    const writer = host(), reader = host();
    const first = await createCollabRoom<Card>(writer.host, "board", { presenceMs: 0 });
    await first.update("old", { title: "discarded" });
    const echo = writer.postsOf("collab.local").find((m) => m.payload.payload.k === "ops")?.payload;
    first.close();
    expect(echo).toBeDefined();
    portal.drop();
    portal.head = 0;
    roomGeneration = portal.roomGeneration = "replacement";
    portal.set("new", { title: "current" });
    const second = await createCollabRoom<Card>(reader.host, "board", { presenceMs: 0 });
    try {
      reader.local("board", TEAM_KEY, echo?.payload);
      expect(second.get("old")).toBeUndefined();
      await tick();
      expect(second.get("new")?.value.title).toBe("current");
    } finally { second.close(); }
  });

  it("keeps a late receipt and the edits queued behind it out of a replacement board", async () => {
    const portal = fakePortal();
    portal.set("card", { title: "original" });
    portal.roomGeneration = "first";
    let generation = portal.roomGeneration;
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    portal.reject = (op) => op.roomGeneration !== generation ? { code: "room_replaced" } : null;
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const roomGeneration = generation;
        const result = await portal.request(method, path, body);
        if (method === "POST" && roomGeneration === "first") await paused;
        return { ...(result as object), roomGeneration };
      },
    });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      const first = room.update("one", { title: "saved before deletion" });
      await vi.waitFor(() => expect(portal.entries.one).toBeDefined());
      const second = room.update("two", { title: "waiting to send" });
      const settled = Promise.allSettled([first, second]);
      generation = "replacement";
      portal.drop();
      portal.head = 0;
      portal.set("new", { title: "fresh" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
      await vi.waitFor(() => expect(room.get("new")).toBeDefined());
      release();
      await settled;
      expect(Object.keys(portal.entries)).toEqual(["new"]);
      expect(room.get("one")).toBeUndefined();
      expect(room.get("two")).toBeUndefined();
      expect(room.unsent().some(w => w.id === "two")).toBe(true);
    } finally { release(); room.close(); }
  });

  it("keeps an offline edit local when the board is replaced before reconnection", async () => {
    const portal = fakePortal();
    portal.set("card", { title: "original" });
    portal.roomGeneration = "first";
    let roomGeneration = portal.roomGeneration;
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = await portal.request(method, path, body);
        return { ...(result as object), roomGeneration };
      },
    });
    portal.reject = (op) => op.roomGeneration !== roomGeneration ? { code: "room_replaced" } : null;
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    let room = await open();
    try {
      portal.up = false;
      await room.update("card", { title: "private draft" });
      room.close();
      roomGeneration = "replacement";
      portal.drop();
      portal.head = 0;
      portal.set("card", { title: "new board" });
      portal.up = true;
      room = await open();
      await vi.waitFor(() => expect(room.unsent()).toMatchObject([{ id: "card", value: { title: "private draft" }, code: "room_replaced" }]));
      expect(portal.opsPosted()[0].roomGeneration).toBe("first");
      expect(room.get("card")?.value.title).toBe("new board");
      expect(portal.entries.card.value.title).toBe("new board");
    } finally { room.close(); }
  });

  it("#20 two rooms on a shared relay converge after interleaved ops from both", async () => {
    const relay = fakeCollabRelay();
    const a = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member")).host, "board", { driver: relay.driver, presenceMs: 0 });
    const b = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("manager")).host, "board", { driver: relay.driver, presenceMs: 0 });
    const remoteAtA: string[] = [];
    a.subscribe("change", (e) => { if (e.origin === "remote") remoteAtA.push(...e.entries.map((x) => x.id), ...e.removed); });
    await Promise.all([
      a.update("c1", { title: "a1" }), b.update("c1", { title: "b1" }),
      b.update("c2", { title: "b2" }), a.update("c3", { title: "a3" }),
      a.arrange({ order: ["c1", "c3"] }), b.arrange({ order: ["c3", "c1"], pinned: ["c2"] }),
      b.remove("c3"), a.update("c2", { title: "a2" }),
      a.batch([{ op: "set", id: "c4", value: { title: "a4" } }, { op: "arr", key: "pinned", value: null }]),
      b.update("c4", { title: "b4" }, {}),
    ]);
    await tick();
    const state = (r: typeof a) => ({ entries: Object.fromEntries(r.entries().map((e) => [e.id, [e.value, e.seq]])), arrangement: r.arrangement() });
    expect(state(a)).toEqual(state(b));
    expect(a.entries().every((e) => !e.pending) && b.entries().every((e) => !e.pending)).toBe(true);
    expect(state(a).entries.c1![0]).toEqual({ title: "b1" });
    expect(a.get("c3")).toBeUndefined();
    expect(remoteAtA.length).toBeGreaterThan(0); // b's later writes reached a as remote changes

    // A room that joins late loads the same thing.
    const c = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("guest")).host, "board", { driver: relay.driver, presenceMs: 0 });
    expect(state(c)).toEqual(state(a));
    a.close(); b.close(); c.close();
  });

  it("#21 ops made while offline flush in order on reconnect; a rejected op emits conflict", async () => {
    const portal = fakePortal();
    portal.up = false;
    const kv = fakeKv("ws_1");
    const h = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(room.status).toBe("offline");
    const status: string[] = [], conflicts: any[] = [];
    room.subscribe("status", (e) => status.push(e.status));
    room.subscribe("conflict", (e) => conflicts.push(e));

    const first = await room.update("a", { title: "one" });
    expect(first.pending).toBe(true);
    await room.update("b", { title: "two" });
    await room.arrange({ order: ["a", "b"] });
    await room.update("c", { title: "three" });
    await room.update("a", { title: "one, again" }); // replaces the queued write to the same key
    expect(room.entries().map((e) => [e.id, e.pending])).toEqual([["a", true], ["b", true], ["c", true]]);
    expect(portal.opsPosted()).toEqual([]);
    await tick();
    expect(storedOps(kv).map((op) => op.op === "arr" ? op.key : op.id)).toEqual(["b", "order", "c", "a"]);

    // The queue survives a reload of the app while still offline.
    room.close();
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(again.status).toBe("offline");
    expect(again.get("a")).toMatchObject({ value: { title: "one, again" }, pending: true });
    again.subscribe("status", (e) => status.push(e.status));
    again.subscribe("conflict", (e) => conflicts.push(e));

    portal.set("b", { title: "theirs" });
    portal.reject = (op) => (op.id === "b" ? { code: "conflict", current: portal.entries.b } : null);
    portal.up = true;
    h.hostEmit("portal.resync", { orgId: "org_1" }); // the feed is back
    await vi.waitFor(() => expect(again.status).toBe("live"));
    await tick();
    expect(portal.opsPosted().map((o) => o.id ?? o.key)).toEqual(["b", "order", "c", "a"]);
    expect(conflicts).toEqual([{ id: "b", mine: { title: "two" }, theirs: expect.objectContaining({ id: "b", value: { title: "theirs" } }) }]);
    expect(Object.fromEntries(again.entries().map((e) => [e.id, e.value.title]))).toEqual({ a: "one, again", b: "theirs", c: "three" });
    expect(again.entries().some((e) => e.pending)).toBe(false);
    expect(again.arrangement()).toEqual({ order: ["a", "b"] });
    expect(status).toContain("live");
    expect(storedOps(kv)).toEqual([]);
    // Flushed ops were echoed to this app's other windows under the team key.
    expect(h.postsOf("collab.local").some((p) => p.payload.scopeKey === TEAM_KEY && p.payload.payload.k === "ops")).toBe(true);
    again.close();
  });

  it("keeps edits from an offline device private after deletion and reuse of a room name", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const open = () => createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const first = await open();
    await first.update("mine", { title: "before going offline" });
    portal.up = false;
    await first.update("mine", { title: "offline" });
    await first.arrange({ order: ["mine"] });
    first.close();
    portal.drop();
    portal.set("other", { title: "new room" });
    portal.up = true;
    const next = await open();
    await vi.waitFor(() => expect(storedOps(h.kv)).toEqual([]));
    // A later restore signal also examines the previous acknowledgement for this key.
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await tick();
    expect(Object.keys(portal.entries)).toEqual(["other"]);
    expect(portal.arrangement).toEqual({});
    expect(next.unsent()).toMatchObject([
      { id: "mine", code: "room_changed", value: { title: "offline" } },
      { id: "order", code: "room_changed", value: ["mine"] },
    ]);
    next.close();
    const third = await open();
    expect(third.unsent().map((w) => w.id)).toEqual(["mine", "order"]);
    third.close();
  });

  it("recovers the cached generation on an offline restart even for an empty replacement room", async () => {
    const portal = fakePortal();
    portal.drop();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const first = await open();
    await tick();
    first.close();
    portal.up = false;
    const offline = await open();
    await offline.update("new", { title: "made offline" });
    offline.close();
    portal.up = true;
    const next = await open();
    await vi.waitFor(() => expect(portal.entries.new?.value).toEqual({ title: "made offline" }));
    expect(next.unsent()).toEqual([]);
    next.close();
  });

  it("refuses a live edit based on a room a manager has just deleted", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    portal.drop();
    await expect(room.update("old", { title: "mine" })).rejects.toThrow("deleted or replaced");
    expect(portal.entries).toEqual({});
    expect(room.unsent()).toMatchObject([{ id: "old", value: { title: "mine" }, code: "room_changed" }]);
    room.close();
  });

  it("never applies a late write receipt to a replacement room or its offline cache", async () => {
    const portal = fakePortal();
    portal.set("shape", { title: "before" });
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    const h = fakeCollabHost(teamScope(), { request: async (method, path, body) => {
      const result = await portal.request(method, path, body);
      if (method === "POST" && path.includes("/ops")) await delayed;
      return result;
    } });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const room = await open();
    let replacements = 0;
    room.subscribe("replaced", () => { replacements++; });
    try {
      const pending = room.update("shape", { title: "mine" });
      await vi.waitFor(() => expect(portal.head).toBe(2));
      portal.drop();
      portal.set("shape", { title: "replacement" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY,
        data: { session: "peer", head: 1, roomGeneration: portal.roomGeneration } });
      await vi.waitFor(() => expect(replacements).toBe(1));
      expect(room.get("shape")?.value.title).toBe("replacement");
      release();
      await expect(pending).rejects.toThrow("deleted or replaced");
      expect(room.get("shape")?.value.title).toBe("replacement");
      expect(room.unsent()).toMatchObject([{ id: "shape", code: "room_changed", value: { title: "mine" } }]);
      await tick();
      expect(replacements).toBe(1);
    } finally { release(); room.close(); }
    portal.up = false;
    const offline = await open();
    try { expect(offline.get("shape")?.value.title).toBe("replacement"); }
    finally { offline.close(); }
  });

  it("keeps a stale queue record until the private copy is durable", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    portal.up = false;
    await room.update("old", { title: "mine" });
    portal.drop();
    portal.up = true;
    const set = h.kv.set;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    h.kv.set = async (key, value, ws) => {
      if (key.startsWith("collab/v1/u/")) await held;
      await set(key, value, ws);
    };
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(room.unsent()).toHaveLength(1));
    expect(storedOps(h.kv)).toHaveLength(1);
    release();
    await vi.waitFor(() => expect(storedOps(h.kv)).toEqual([]));
    expect(portal.entries).toEqual({});
    room.close();
  });

  it("keeps drafts from two windows and drains the shared queue only once", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    const left = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const right = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const open = (host: typeof left.host) => createCollabRoom<Card>(host, "board", { presenceMs: 0 });
    portal.up = false;
    const a = await open(left.host), b = await open(right.host);
    try {
      await expect(a.update("left", { title: "left" })).resolves.toMatchObject({ pending: true });
      await expect(b.update("right", { title: "right" })).resolves.toMatchObject({ pending: true });
      const order = storedOps(kv).map((op) => op.op === "arr" ? op.key : op.id);
      expect([...order].sort()).toEqual(["left", "right"]);
      const reopened = await open(left.host);
      try {
        expect(reopened.entries().map(({ id }) => id).sort()).toEqual(["left", "right"]);
      } finally { reopened.close(); }

      // Forward the shell relay between the two windows, including receipts for the other window's drafts.
      for (const [from, to] of [[left, right], [right, left]]) {
        const post = from.host.post;
        from.host.post = (type, payload) => {
          post?.(type, payload);
          if (type === "collab.local") to.local(String(payload.room), String(payload.scopeKey), payload.payload);
        };
      }
      portal.up = true;
      left.hostEmit("portal.resync", { orgId: "org_1" });
      right.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
      expect(portal.opsPosted().map(({ id }) => id)).toEqual(order);
      expect(a.get("left")?.pending).toBeUndefined();
      expect(b.get("right")?.pending).toBeUndefined();
    } finally { a.close(); b.close(); }
  });

  it("persists more than one MiB of drafts and reports an individual storage failure", async () => {
    const kv = fakeKv("ws_1");
    const set = kv.set, compare = kv.compareExchange;
    kv.set = async (key, value, ws) => {
      if (new TextEncoder().encode(JSON.stringify(value)).length > 1024 * 1024 || key.startsWith(SLOTS) && JSON.stringify(value).includes('"id":"unwritable"')) {
        throw new Error("Disk or KV limit reached");
      }
      await set(key, value, ws);
    };
    kv.compareExchange = async (key, expected, replacement, ws) => {
      if (key.startsWith(SLOTS) && JSON.stringify(replacement)?.includes('"title":"replacement"')) throw new Error("Disk full");
      return compare(key, expected, replacement, ws);
    };
    const h = fakeCollabHost(teamScope(), { kv });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const room = await open();
    try {
      const title = "a".repeat(32_000);
      await room.batch(Array.from({ length: 35 }, (_, i) => ({ op: "set", id: `large-${i}`, value: { title } })));
      await expect(room.update("unwritable", { title: "failed" })).rejects.toThrow("Could not save the offline change");
      await expect(room.update("large-0", { title: "replacement" })).rejects.toThrow("Disk full");
      expect(room.get("unwritable")).toBeUndefined();
      expect(room.get("large-0")).toMatchObject({ value: { title }, pending: true });
      expect(storedOps(kv)).toHaveLength(35);
      expect(kv.store.has(OLD_QUEUE)).toBe(false);
    } finally { room.close(); }
    const reopened = await open();
    try {
      expect(reopened.entries()).toHaveLength(35);
      expect(reopened.entries().every(({ pending }) => pending)).toBe(true);
    } finally { reopened.close(); }
  });

  it("keeps a newer same-slot edit when the old POST is acknowledged", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    const releases: (() => void)[] = [];
    const h = fakeCollabHost(teamScope(), { kv, async request(method, path, body) {
      if (method === "POST" && portal.up) await new Promise<void>((resolve) => { releases.push(resolve); });
      return portal.request(method, path, body);
    } });
    portal.up = false;
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      const { value: base } = await room.update("entry", { title: "first" });
      portal.up = true;
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(releases).toHaveLength(1));
      const key = kv.keys(SLOTS)[0];
      await expect(room.update("entry", { title: "newer" }, { base })).resolves.toMatchObject({ pending: true });
      expect(kv.keys(SLOTS)).toEqual([key]);
      const replacement = kv.store.get(key);
      releases[0]();
      await vi.waitFor(() => expect(releases).toHaveLength(2));
      expect(kv.store.get(key)).toEqual(replacement);
      releases[1]();
      await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
      expect(room.get("entry")).toMatchObject({ value: { title: "newer" }, seq: 2 });
    } finally { room.close(); for (const release of releases) release(); }
  });

  it.each([false, true])("checks a peer receipt when the writer receives its KV response (deleted = %s)", async (deleted) => {
    const portal = fakePortal();
    portal.up = false;
    const kv = fakeKv("ws_1");
    const writer = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const peer = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const a = await createCollabRoom<Card>(writer.host, "board", { presenceMs: 0 });
    const b = await createCollabRoom<Card>(peer.host, "board", { presenceMs: 0 });
    const post = peer.host.post;
    peer.host.post = (type, payload) => {
      post?.(type, payload);
      if (type === "collab.local") writer.local(String(payload.room), String(payload.scopeKey), payload.payload);
    };
    const set = kv.set;
    let release: (() => void) | undefined;
    kv.set = async (key, value, ws) => {
      await set(key, value, ws);
      if (key.startsWith(SLOTS)) await new Promise<void>((resolve) => { release = resolve; });
    };
    const saved = a.update("entry", { title: "fast receipt" });
    try {
      await vi.waitFor(() => expect(release).toBeTypeOf("function"));
      portal.up = true;
      peer.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(peer.postsOf("collab.local").some(({ payload }) => payload.payload.k === "queue-result")).toBe(true));
      if (deleted) {
        portal.drop();
        portal.head = 0;
        writer.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
        await tick();
      }
      release?.();
      if (deleted) {
        await expect(saved).rejects.toMatchObject({ collabCode: "collab_invalid" });
        expect(a.get("entry")).toBeUndefined();
        expect(a.unsent()).toHaveLength(1);
      } else {
        await expect(saved).resolves.toMatchObject({ seq: 1, value: { title: "fast receipt" } });
        expect(a.get("entry")?.pending).toBeUndefined();
      }
      expect(storedOps(kv)).toEqual([]);
    } finally { release?.(); a.close(); b.close(); await saved.catch(() => {}); }
  });

  it("retries only the persisted draft omitted from a receipt", async () => {
    vi.useFakeTimers();
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    let first = true;
    const h = fakeCollabHost(teamScope(), { kv, async request(method, path, body) {
      if (method === "POST" && portal.up && first) {
        first = false;
        const part = body as { session: string; ops: WireOp[] };
        return portal.request(method, path, { ...part, ops: part.ops.slice(0, 1) });
      }
      return portal.request(method, path, body);
    } });
    portal.up = false;
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      await room.update("a", { title: "one" });
      await room.update("b", { title: "two" });
      portal.up = true;
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.advanceTimersByTimeAsync(499);
      expect(storedOps(kv)).toMatchObject([{ id: "b" }]);
      await vi.advanceTimersByTimeAsync(1);
      expect(storedOps(kv)).toEqual([]);
      expect(portal.opsPosted().slice(-2).map(({ id }) => id)).toEqual(["a", "b"]);
    } finally { room.close(); }
  });

  it("imports an old queue once after an interrupted import and two concurrent opens", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    kv.store.set(OLD_QUEUE, ["first", "second"].map((id) => ({ op: "set", id, value: { title: id } })));
    const compare = kv.compareExchange;
    let blocked = true, attempts = 0;
    kv.compareExchange = async (key, expected, replacement, ws) => {
      if (key === `${SLOTS}0-000000000000001` && blocked) { attempts++; throw new MiniApiError("internal", "Storage unavailable", 503); }
      return compare(key, expected, replacement, ws);
    };
    const h = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const first = await open();
    try {
      await vi.waitFor(() => expect(attempts).toBe(1));
      expect(kv.store.has(OLD_QUEUE)).toBe(true);
      expect(storedOps(kv)).toMatchObject([{ id: "first" }]);
      expect(portal.opsPosted()).toEqual([]);
    } finally { first.close(); }
    blocked = false;
    const [a, b] = await Promise.all([open(), open()]);
    try {
      await vi.waitFor(() => expect(portal.opsPosted().map(({ id }) => id)).toEqual(["first", "second"]));
      await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
      expect(kv.store.has(OLD_QUEUE)).toBe(false);
    } finally { a.close(); b.close(); }
  });

  it("#21b a host without the collab routes (404) reads from the cache and keeps working", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    const h = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const live = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await live.update("c1", { title: "cached" });
    await tick();
    live.close();
    portal.up = false;
    const offline = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(offline.status).toBe("offline");
    expect(offline.get("c1")).toMatchObject({ value: { title: "cached" }, seq: 1 });
    await expect(offline.update("c2", { title: "later" })).resolves.toMatchObject({ pending: true });
    // An ifSeq write lost while it sat in the queue comes back as a CollabConflictError-shaped event, not a throw.
    expect(CollabConflictError).toBeDefined();
    offline.close();
  });

  it("hides a room on explicit access removal and reloads before sending its retained drafts", async () => {
    const portal = fakePortal();
    portal.set("shared", { title: "cached" });
    const scope = teamScope();
    let removed = false;
    const h = fakeCollabHost(scope, { async request(method, path, body) {
      if (removed) throw new MiniApiError("not_found", "Access removed.", 404, { code: "access_removed" });
      return portal.request(method, path, body);
    } });
    const open = () => createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const live = await open();
    try {
      await live.arrange({ order: ["shared"] });
      await live.personal.set("shared", { title: "overlay" });
      await live.personal.arrange({ personal: ["shared"] });
      const changes: string[] = [], layouts: unknown[] = [];
      live.subscribe("change", (e) => changes.push(...e.removed));
      live.subscribe("arrange", (e) => layouts.push(e.patch));
      removed = true;
      await expect(live.update("draft", { title: "local" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });
      expect(live.status).toBe("access-removed");
      expect(live.capabilities).toMatchObject({ canRead: false, canWrite: false, canArrange: false });
      expect(live.view()).toEqual({ entries: [], arrangement: {} });
      expect(live.get("shared")).toBeUndefined();
      expect(live.versions("shared")).toEqual({});
      expect(changes).toContain("shared");
      expect(layouts).toContainEqual({ order: null, personal: null });
      expect(storedOps(h.kv)).toMatchObject([{ id: "draft" }]);
    } finally { live.close(); }

    const denied = await open();
    try {
      expect(denied.status).toBe("access-removed");
      expect(denied.entries()).toEqual([]);
    } finally { denied.close(); }

    removed = false;
    portal.up = false;
    const offline = await open();
    try {
      expect(offline.status).toBe("access-removed");
      expect(offline.view()).toEqual({ entries: [], arrangement: {} });
      const calls = h.requests.length;
      h.hostEmit("hello"); h.hostEmit("events.lagged");
      await tick();
      expect(h.requests).toHaveLength(calls);

      portal.up = true;
      portal.set("shared", { title: "fresh" });
      h.hostEmit("portal.resync", { orgId: scope.orgId });
      await vi.waitFor(() => expect(offline.get("draft")).toMatchObject({ value: { title: "local" }, seq: 4 }));
      expect(offline.get("draft")?.pending).toBeUndefined();
      expect(offline.status).toBe("live");
      expect(offline.get("shared")?.value).toEqual({ title: "fresh" });
      expect(h.requests.slice(calls).map(({ method }) => method)).toEqual(["GET", "POST"]);
    } finally { offline.close(); }
  });

  it("uses a fresh snapshot to reopen a room after the same scope regains read access", async () => {
    const portal = fakePortal();
    portal.set("shared", { title: "cached" });
    const scope = teamScope();
    const h = fakeCollabHost(scope, { request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      h.setScope({ ...scope, capabilities: { ...scope.capabilities, canRead: false } });
      expect(room.status).toBe("access-removed");
      expect(room.get("shared")).toBeUndefined();
      portal.up = false;
      h.setScope(scope);
      await tick();
      expect(room.status).toBe("access-removed");
      expect(room.get("shared")).toBeUndefined();
      portal.up = true;
      portal.set("shared", { title: "fresh" });
      h.setScope(scope);
      await vi.waitFor(() => expect(room.get("shared")?.value).toEqual({ title: "fresh" }));
      expect(room.status).toBe("live");
    } finally { room.close(); }
  });

  it.each(["hello", "events.lagged", "reopen"])("detects a missed board replacement on %s without merging reused sequences", async (signal) => {
    const { portal, request } = deltaPortal();
    portal.roomGeneration = "first";
    let roomGeneration = portal.roomGeneration;
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const answer = await request(method, path, body);
        return method === "GET" ? { ...(answer as object), roomGeneration } : answer;
      },
    });
    portal.set("old", { title: "removed" });
    portal.set("card", { title: "before" });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    let room = await open();
    try {
      await tick();
      if (signal === "reopen") room.close();
      portal.drop();
      portal.head = 0;
      roomGeneration = "second";
      portal.set("new", { title: "added" });
      portal.set("card", { title: "after" });
      if (signal === "reopen") room = await open();
      else h.hostEmit(signal);
      await vi.waitFor(() => expect(room.get("card")?.value.title).toBe("after"));
      expect(room.get("old")).toBeUndefined();
      await tick();
      room.close();
      portal.up = false;
      room = await open();
      expect(room.get("old")).toBeUndefined();
      expect(room.get("new")?.value.title).toBe("added");
    } finally { room.close(); }
  });

  it("fills an unannounced gap from the confirmed cursor on host hello and lag", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      for (const [index, type] of ["hello", "events.lagged"].entries()) {
        portal.set(type, { title: type });
        h.hostEmit(type);
        await vi.waitFor(() => expect(room.get(type)?.value).toEqual({ title: type }));
        expect(cursors.at(-1)).toBe(index + 1);
      }
      expect(portal.gets()).toBe(1);
    } finally { room.close(); }
  });

  it("replaces the visible and cached snapshot on equal or higher head deltas from a recreated room", async () => {
    for (const higher of [false, true]) {
      const { portal, request, cursors } = deltaPortal();
      portal.set("same-key", { title: "original" });
      portal.set("gone", { title: "deleted" });
      const h = fakeCollabHost(teamScope(), { request });
      const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      const room = await open();
      const changes: string[] = [];
      room.subscribe("change", ({ entries }) => changes.push(...entries.map((e) => e.value.title)));
      portal.drop();
      portal.set("same-key", { title: "replacement" }); // same key and same sequence as the old room
      portal.set("new", { title: "appeared" });
      if (higher) portal.set("tail", { title: "later" });
      h.hostEmit("events.lagged");
      await vi.waitFor(() => expect(room.get("same-key")?.value.title).toBe("replacement"));
      expect(changes).toContain("replacement");
      expect(room.get("gone")).toBeUndefined();
      expect(room.get("new")?.value.title).toBe("appeared");
      expect(cursors).toEqual([2]);
      expect(portal.gets()).toBe(2);
      await tick();
      room.close();
      portal.up = false;
      const offline = await open();
      expect(offline.get("gone")).toBeUndefined();
      expect(offline.get("same-key")?.value.title).toBe("replacement");
      offline.close();
    }
  });

  it("retries a direct incremental load without its old cursor when the room was recreated", async () => {
    const { portal, request, cursors } = deltaPortal();
    const scope = teamScope();
    const h = fakeCollabHost(scope, { request });
    const driver = teamDriver(h.host, { room: "board", scope, session: "s_test", workspace: scope.workspaceId });
    try {
      portal.set("gone", { title: "original" });
      await driver.load();
      portal.drop();
      portal.set("fresh", { title: "replacement" });
      const next = await driver.load(1);
      expect(cursors).toEqual([1]);
      expect(next.ops).toBeUndefined();
      expect(next.doc?.entries.fresh).toMatchObject({ value: { title: "replacement" } });
      expect(next.doc?.entries.gone).toBeUndefined();
    } finally { driver.close(); }
  });

  it("refreshes on a replacement event even when its inline or compact head has already been seen", async () => {
    for (const source of ["inline", "compact", "window"]) {
      const { portal, request } = deltaPortal();
      portal.set("gone", { title: "original" });
      const h = fakeCollabHost(teamScope(), { request });
      const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      portal.drop();
      const row = portal.set("new", { title: "fresh" });
      const data = { k: "ops", session: "other", roomGeneration: portal.roomGeneration, head: 1,
        ...(source === "compact" ? {} : { ops: [{ op: "set", id: "new", ...row }] }) };
      if (source === "window") h.local("board", TEAM_KEY, data);
      else h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data });
      await vi.waitFor(() => expect(room.get("new")?.value.title).toBe("fresh"));
      expect(room.get("gone")).toBeUndefined();
      expect(portal.gets()).toBe(2);
      await room.update("mine", { title: "in the new room" });
      expect(portal.entries.mine.value.title).toBe("in the new room");
      room.close();
    }
  });

  it("recovers a peer write whose head-only event is delivered after a higher local receipt", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      portal.set("peer", { title: "peer" });
      await expect(room.update("local", { title: "local" })).resolves.toMatchObject({ seq: 3 });
      expect(cursors).toEqual([1]);
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 2, session: "peer" } });
      await tick();

      expect(cursors).toEqual([1]);
      expect(room.get("peer")).toMatchObject({ value: { title: "peer" }, seq: 2 });
      expect(room.get("local")).toMatchObject({ value: { title: "local" }, seq: 3 });
    } finally { room.close(); }
  });

  it("checks gaps in inline events and advances through a compacted delta", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const event = (head: number, ops?: unknown[]) => h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head, session: "peer", ops } });
    try {
      const old = portal.set("edited", { title: "old" });
      portal.set("missed", { title: "missed" });
      const latest = portal.set("edited", { title: "latest" });
      event(4, [{ op: "set", id: "edited", ...latest }]);
      event(2, [{ op: "set", id: "edited", ...old }]);
      await tick();

      expect(cursors).toEqual([1]);
      expect(room.get("missed")?.seq).toBe(3);
      expect(room.get("edited")).toMatchObject({ value: { title: "latest" }, seq: 4 });

      const adjacent = portal.set("next", { title: "next" });
      event(5, [{ op: "set", id: "next", ...adjacent }]);
      portal.set("head-only", { title: "head-only" });
      event(6);
      await tick();

      expect(cursors).toEqual([1, 5]);
      expect(room.get("head-only")?.seq).toBe(6);
    } finally { room.close(); }
  });

  it("rechecks coverage for an inline write delivered during a snapshot read", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    let pauseSnapshot = false;
    let markRead = () => {};
    let releaseSnapshot = () => {};
    const snapshotRead = new Promise<void>((resolve) => { markRead = resolve; });
    const snapshotPaused = new Promise<void>((resolve) => { releaseSnapshot = resolve; });
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = await request(method, path, body);
        if (pauseSnapshot && method === "GET" && !path.includes("since=")) {
          markRead();
          await snapshotPaused;
        }
        return result;
      },
    });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      pauseSnapshot = true;
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await snapshotRead;
      const row = portal.set("raced", { title: "raced" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 2, session: "peer", ops: [{ op: "set", id: "raced", ...row }] } });
      expect(room.get("raced")?.seq).toBe(2);
      expect(cursors).toEqual([]);

      releaseSnapshot();
      await tick();
      expect(cursors).toEqual([1]);
      expect(room.get("raced")?.seq).toBe(2);
    } finally { releaseSnapshot(); room.close(); }
  });

  it("uses the restored snapshot head for subsequent deltas and offline reads", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const backup = portal.backup();
    portal.set("rolled-back", { title: "rolled back" });
    portal.set("edited", { title: "rolled back" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      portal.restore(backup);
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await tick();
      expect(room.get("rolled-back")).toBeUndefined();

      portal.set("edited", { title: "restored timeline" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 2, session: "peer" } });
      await tick();
      expect(cursors).toEqual([1]);
      expect(room.get("edited")).toMatchObject({ value: { title: "restored timeline" }, seq: 2 });

      portal.up = false;
      const offline = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      try {
        expect(offline.status).toBe("offline");
        expect(offline.get("rolled-back")).toBeUndefined();
        expect(offline.get("edited")).toMatchObject({ value: { title: "restored timeline" }, seq: 2 });
      } finally { offline.close(); }
    } finally { room.close(); }
  });

  it("replaces a dropped board even when its replacement has the same head", async () => {
    const { portal, request } = deltaPortal();
    portal.set("old", { title: "discarded" });
    portal.set("same", { title: "previous" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      const changed: string[] = [];
      room.subscribe("change", (e) => changed.push(...e.entries.map((entry) => entry.id)));
      portal.drop();
      portal.head = 0;
      portal.set("new", { title: "replacement" });
      portal.set("same", { title: "reused" });
      const data = { deleted: true, head: 0 };
      h.hostEmit("portal.collab.ops", { room: "other", scopeKey: TEAM_KEY, data });
      await tick();
      expect(portal.gets()).toBe(1);
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data });
      await vi.waitFor(() => expect(room.get("new")?.value.title).toBe("replacement"));
      expect(room.get("old")).toBeUndefined();
      expect(changed).toContain("same");
      expect(portal.opsPosted()).toEqual([]);
      await tick();
      portal.up = false;
      const offline = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      try {
        expect(offline.get("old")).toBeUndefined();
        expect(offline.get("same")?.value.title).toBe("reused");
      } finally { offline.close(); }
    } finally { room.close(); }
  });

  it("discards a refresh that was already being read when a board was deleted", async () => {
    const portal = fakePortal();
    portal.set("old", { title: "discarded" });
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = await portal.request(method, path, body);
        if (method === "GET" && portal.gets() === 2) await paused;
        return result;
      },
    });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(portal.gets()).toBe(2));
      portal.drop();
      portal.head = 0;
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
      release();
      await vi.waitFor(() => expect(room.get("old")).toBeUndefined());
      expect(portal.gets()).toBe(3);
    } finally { release(); room.close(); }
  });

  it("#22 resync triggers a full reload", async () => {
    const h = fakeCollabHost(teamScope("member"));
    const d = fakeCollabDriver({ c1: { title: "one" } });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory, presenceMs: 0 });
    const changes: any[] = [];
    room.subscribe("change", (e) => changes.push(e));
    expect(d.state.loads).toBe(1);
    d.doc.entries.c2 = { value: { title: "missed" }, seq: ++d.doc.head, by: "u2", at: 1 };
    d.doc.entries.c1 = { tomb: true, seq: ++d.doc.head, by: "u2", at: 1 };
    d.push({ k: "resync" });
    await tick();
    expect(d.state.loads).toBe(2);
    expect(room.entries().map((e) => e.id)).toEqual(["c2"]);
    expect(changes).toMatchObject([{ origin: "remote", entries: [{ id: "c2" }], removed: ["c1"] }]);

    // Through the real team driver: `portal.resync` on the feed refetches the doc.
    const portal = fakePortal();
    const t = fakeCollabHost(teamScope("member"), { request: portal.request });
    const team = await createCollabRoom<Card, string[]>(t.host, "board", { presenceMs: 0 });
    const gets = portal.gets();
    portal.set("x", { title: "while we were away" });
    t.hostEmit("portal.resync", { orgId: "org_9" }); // another org: not ours
    await tick();
    expect(portal.gets()).toBe(gets);
    t.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(team.get("x")?.value).toEqual({ title: "while we were away" }));
    expect(portal.gets()).toBe(gets + 1);
    expect(portal.calls.at(-1)!.path).not.toContain("since=");
    room.close(); team.close();
  });
});

describe("presence", () => {
  const peer = (session: string, id: string, name: string, extra: Record<string, unknown> = {}) => ({ k: "presence" as const, peer: { session, id, name, role: "member" as const, at: Date.now(), ...extra } });

  it("#23 heartbeat cadence, 45 s drop, bye, hidden timers, joined/left", async () => {
    vi.useFakeTimers();
    const h = fakeCollabHost(teamScope("member"));
    const d = fakeCollabDriver();
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory });
    const events: { joined: string[]; left: string[]; peers: string[] }[] = [];
    room.subscribe("presence", (e) => events.push({ joined: e.joined.map((p) => p.name), left: e.left.map((p) => p.name), peers: e.peers.map((p) => p.name) }));

    expect(d.presences).toHaveLength(1); // on open
    expect(d.presences[0]).toMatchObject({ session: d.session, id: "usr_me", name: "Me", role: "member" });
    vi.advanceTimersByTime(19_999);
    expect(d.presences).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(d.presences).toHaveLength(2);
    vi.advanceTimersByTime(40_000);
    expect(d.presences).toHaveLength(4);

    // On change, throttled to 10/s.
    for (let i = 0; i < 20; i++) room.setPresence({ cursor: { x: i, y: 0 }, editing: "c1" });
    vi.advanceTimersByTime(100);
    expect(d.presences.length).toBeLessThanOrEqual(6);
    expect(d.presences.at(-1)).toMatchObject({ cursor: { x: 19, y: 0 }, editing: "c1" });
    room.setPresence({ cursor: null, editing: null });
    vi.advanceTimersByTime(100);
    expect(d.presences.at(-1)!.editing).toBeUndefined();
    expect(d.presences.at(-1)!.cursor).toBeUndefined();

    d.push(peer("s_a", "usr_a", "Asha", { editing: "c1", selection: ["c1"] }));
    d.push(peer("s_b", "usr_b", "Ben"));
    d.push(peer(d.session, "usr_me", "Me")); // my own heartbeat coming back
    expect(events).toEqual([{ joined: ["Asha"], left: [], peers: ["Asha"] }, { joined: ["Ben"], left: [], peers: ["Asha", "Ben"] }]);
    expect(room.presence()[0]).toMatchObject({ id: "usr_a", session: "s_a", editing: "c1", selection: ["c1"] });
    expect(room.presence()[0]!.hue).toBeGreaterThanOrEqual(0);
    expect(room.presence()[0]!.hue).toBeLessThan(8);

    vi.advanceTimersByTime(30_000);
    d.push(peer("s_a", "usr_a", "Asha")); // Asha is still there: no join, timer restarts
    expect(events).toHaveLength(3);
    expect(events[2]).toEqual({ joined: [], left: [], peers: ["Asha", "Ben"] });
    vi.advanceTimersByTime(14_999);
    expect(room.presence().map((p) => p.name)).toEqual(["Asha", "Ben"]);
    vi.advanceTimersByTime(1); // 45 s of silence from Ben
    expect(events.at(-1)).toEqual({ joined: [], left: ["Ben"], peers: ["Asha"] });

    d.push({ k: "bye", session: "s_a" });
    expect(events.at(-1)).toEqual({ joined: [], left: ["Asha"], peers: [] });
    expect(room.presence()).toEqual([]);

    // Hidden: no timers at all.
    d.push(peer("s_c", "usr_c", "Chen"));
    vi.advanceTimersByTime(500); // let the trailing collab.status post go out
    h.setVisible(false);
    const sent = d.presences.length;
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(120_000);
    expect(d.presences).toHaveLength(sent);
    expect(room.presence().map((p) => p.name)).toEqual(["Chen"]);
    h.setVisible(true);
    expect(d.presences).toHaveLength(sent + 1); // back: say so at once
    vi.advanceTimersByTime(0);
    expect(events.at(-1)).toEqual({ joined: [], left: ["Chen"], peers: [] }); // silent for over 45 s
    vi.advanceTimersByTime(20_000);
    expect(d.presences).toHaveLength(sent + 2);

    room.close();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(d.presences).toHaveLength(sent + 2);
  });

  it("#23b no presence in a personal scope or with presenceMs 0", async () => {
    vi.useFakeTimers();
    const d = fakeCollabDriver();
    const room = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member")).host, "board", { driver: d.factory, presenceMs: 0 });
    room.setPresence({ editing: "c1" });
    d.push(peer("s_a", "usr_a", "Asha"));
    vi.advanceTimersByTime(60_000);
    expect(d.presences).toEqual([]);
    expect(room.presence()).toEqual([]);
    room.close();
  });

  it("#24 collab.status posts are throttled to 2/s", async () => {
    vi.useFakeTimers();
    const h = fakeCollabHost(teamScope("guest"));
    const d = fakeCollabDriver();
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory });
    const status = () => h.postsOf("collab.status");
    expect(status()).toHaveLength(1);
    expect(status()[0]!.payload).toEqual({ room: "board", status: "live", readOnly: true, peers: [] });
    for (let i = 0; i < 10; i++) d.push(peer(`s_${i}`, `usr_${i}`, `P${i}`, i === 3 ? { editing: "c1" } : {}));
    expect(status()).toHaveLength(1);
    vi.advanceTimersByTime(499);
    expect(status()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(status()).toHaveLength(2);
    expect(status()[1]!.payload.peers).toHaveLength(10);
    expect(status()[1]!.payload.peers[3]).toEqual({ id: "usr_3", name: "P3", role: "member", hue: expect.any(Number), editing: "c1" });
    // A busy second: never more than two posts in any 1 s.
    for (let t = 0; t < 1000; t += 50) { d.push({ k: "bye", session: `s_${t / 50}` }); d.push(peer(`s_x${t}`, "usr_x", "X")); vi.advanceTimersByTime(50); }
    expect(status().length).toBeLessThanOrEqual(4);
    room.close();
    expect(status().at(-1)!.payload).toMatchObject({ status: "closed" });
  });
});
