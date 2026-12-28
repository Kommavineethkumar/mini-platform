// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { createCollabRoom, MiniApiError, type CollabHost, type CollabRoomOptions } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, type CollabScope, type WireOp } from "@mini/types";
import { App } from "../src/App";
import { PRIVATE_ROOM, SCHEDULE_ROOM, validEvent, type ScheduleEvent } from "../src/model";
import { standInRoom } from "./standInRoom";

const fixture = vi.hoisted(() => ({ room: vi.fn() }));
vi.mock("@mini/sdk", async load => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    context: { account: "fixture", workspace: "team:fixture" },
    collab: { room: (...asked: unknown[]) => standInRoom(fixture.room(...asked)), onScope: () => () => {} },
    ui: { setTitle() {} }, activeInterval: () => () => {}, cap: async () => ({}),
  },
}));

it.skipIf(!process.env.MINI_SCHED_PORTAL)("preserves a teammate's series at the real Portal write boundary", async () => {
  const env = process.env;
  const base = new URL(env.MINI_SCHED_PORTAL!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  const orgId = env.MINI_SCHED_ORG!, workspaceId = env.MINI_SCHED_WORKSPACE!;
  const { MINI_SCHED_AUTHOR: authorToken, MINI_SCHED_PEER: peerToken } = env;
  expect(Boolean(orgId && workspaceId && authorToken && peerToken && env.MINI_SCHED_AUTHOR_ID && env.MINI_SCHED_PEER_ID)).toBe(true);
  const path = `/orgs/${orgId}/collab/workspace/${workspaceId}/dev.mini.schedule/schedule`;
  const proxyPath = `/api/v1/collab/workspace/${encodeURIComponent(workspaceId)}/schedule`;
  let reached!: () => void, release!: () => void;
  const arrived = new Promise<void>(resolve => { reached = resolve; });
  const hold = new Promise<void>(resolve => { release = resolve; });
  const authorOps: WireOp[] = [];
  const privateAudience = env.MINI_SCHED_ACTION === "private";
  function host(token: string, id: string, author: boolean): CollabHost {
    const ids = { account: "fixture", orgId, workspaceId };
    const role = author ? "member" : "admin";
    const scope: CollabScope = { ...ids, kind: "workspace", key: collabScopeKey("workspace", ids),
      role, capabilities: capabilitiesFor(role, "workspace"), label: { workspace: "Disposable project" }, self: { id, name: author ? "Author" : "Teammate" } };
    const kv = new Map<string, unknown>();
    return {
      scope: () => scope, onScope: () => () => {},
      kv: {
        async get<T>(key: string) { return structuredClone(kv.get(key)) as T | undefined; },
        async set(key, value) { kv.set(key, structuredClone(value)); },
        async delete(key) { kv.delete(key); },
        async list(prefix = "") { return [...kv.keys()].filter(k => k.startsWith(prefix)); },
        async compareExchange(key, expected, replacement) {
          if (JSON.stringify(kv.get(key)) !== JSON.stringify(expected)) return false;
          if (replacement === undefined) kv.delete(key); else kv.set(key, structuredClone(replacement));
          return true;
        },
      },
      async request<R>(method: string, route: string, body?: unknown): Promise<R> {
        const proxy = new URL(route, base.origin);
        expect(proxy.origin).toBe(base.origin);
        expect([proxyPath, `${proxyPath}/ops`, `${proxyPath}/presence`]).toContain(proxy.pathname);
        const target = new URL(base.href.replace(/\/$/, "") + path + proxy.pathname.slice(proxyPath.length));
        if (proxy.searchParams.has("since")) target.searchParams.set("since", proxy.searchParams.get("since")!);
        if (author && method === "POST" && proxy.pathname === `${proxyPath}/ops`) {
          authorOps.push(...(body as { ops: WireOp[] }).ops);
          reached();
          if (!privateAudience) await hold;
        }
        const res = await fetch(target, {
          method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(3000),
        });
        const value = await res.json();
        if (!res.ok) throw new MiniApiError(value.error?.code, value.error?.message, res.status, value.error?.detail);
        return value;
      },
    };
  }

  const author = host(authorToken!, env.MINI_SCHED_AUTHOR_ID!, true);
  const peer = await createCollabRoom<ScheduleEvent, never>(host(peerToken!, env.MINI_SCHED_PEER_ID!, false), SCHEDULE_ROOM, { validate: validEvent, presenceMs: 0 });
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const original: ScheduleEvent = { title: "Reviewed fixture series", kind: "meeting", start: +start, end: +start + 3600000,
    host: { id: env.MINI_SCHED_PEER_ID!, name: "Teammate" }, attendees: [], repeat: "daily" };
  const initial = await peer.update("fixture-event", original);
  const localScope: CollabScope = { kind: "personal", workspaceId: "local:fixture", key: "p:local:fixture",
    role: "owner", label: { workspace: "Private fixture" }, capabilities: capabilitiesFor("owner", "personal") };
  const localNetwork = vi.fn(() => { throw new Error("A private room must not use Portal."); });
  const personalHost: CollabHost = { ...author, scope: () => localScope, request: localNetwork };
  const openPersonal = () => createCollabRoom<ScheduleEvent, never>(personalHost, PRIVATE_ROOM, { validate: validEvent, presenceMs: 0 });
  fixture.room.mockImplementation((name: string, options?: CollabRoomOptions<ScheduleEvent>) =>
    privateAudience && name === PRIVATE_ROOM ? openPersonal() : createCollabRoom<ScheduleEvent, never>(author, name, { ...options, presenceMs: 0 }));
  const root = document.createElement("div");
  document.body.append(root);
  const btn = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.trim() === label)!;
  const click = (label: string) => act(() => btn(label).click());
  const save = env.MINI_SCHED_ACTION === "save";
  const grid = env.MINI_SCHED_ACTION === "grid";
  try {
    await act(async () => { render(<App />, root); });
    const event = await vi.waitFor(() => {
      const found = root.querySelector<HTMLButtonElement>('button.ev-body[aria-label^="Reviewed fixture series,"]');
      expect(found).not.toBeNull();
      return found!;
    });
    if (privateAudience) {
      await click("New event");
      await vi.waitFor(() => expect(btn("Only me")).toBeTruthy());
      const input = root.querySelector<HTMLInputElement>('input[placeholder="What is it?"]')!;
      await act(() => {
        input.value = "Private fixture event";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        btn("Only me").click();
        btn("Create event").click();
      });
      await vi.waitFor(() => expect(root.querySelector(".event-form")).toBeNull());
      const local = await openPersonal();
      const freshPeer = await createCollabRoom<ScheduleEvent, never>(
        host(peerToken ?? "", env.MINI_SCHED_PEER_ID ?? "", false), SCHEDULE_ROOM, { validate: validEvent, presenceMs: 0 },
      );
      try {
        expect(local.entries().map(entry => entry.value.title)).toEqual(["Private fixture event"]);
        expect(freshPeer.entries().map(entry => entry.value.title)).toEqual([original.title]);
        expect(localNetwork).not.toHaveBeenCalled();
        expect(authorOps).toEqual([]);
      } finally { local.close(); freshPeer.close(); }
      return;
    }
    let field: HTMLInputElement | null = null;
    if (grid) {
      await act(() => {
        event.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
      });
    } else {
      await act(() => event.click());
      field = root.querySelector<HTMLInputElement>('input[placeholder="What is it?"]')!;
      const title = field;
      await act(() => { title.value = "Old editor's draft"; title.dispatchEvent(new Event("input", { bubbles: true })); });
      if (save) await click("Save");
      else {
        await click("Delete");
        const keep = btn("Keep them");
        const oldDelete = btn("All of them");
        expect(document.activeElement).toBe(keep);
        await act(() => { keep.click(); oldDelete.click(); });
        expect(authorOps).toEqual([]);
        expect(root.contains(field)).toBe(true);
        const afterCancel = await createCollabRoom<ScheduleEvent, never>(
          host(peerToken!, env.MINI_SCHED_PEER_ID!, false), SCHEDULE_ROOM, { validate: validEvent, presenceMs: 0 },
        );
        try { expect(afterCancel.get("fixture-event")).toMatchObject({ seq: initial.seq, value: original }); }
        finally { afterCancel.close(); }
        await click("Delete");
        await click("All of them");
      }
    }
    await arrived;
    if (!save && !grid) {
      await act(() => {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(root.contains(field)).toBe(true);
      expect(field?.value).toBe("Old editor's draft");
    }
    expect(authorOps).toEqual([expect.objectContaining({ op: save || grid ? "set" : "del", id: "fixture-event", ifSeq: initial.seq })]);
    const newer = { ...original, title: "Teammate changed the series", notes: "Teammate notes are intact" };
    const saved = await peer.update("fixture-event", newer, { ifSeq: initial.seq });
    expect(saved.seq).toBe(initial.seq + 1);
    release();
    await vi.waitFor(() => expect(root.textContent).toContain("Look at it again"));
    {
      const verifier = await createCollabRoom<ScheduleEvent, never>(
        host(peerToken!, env.MINI_SCHED_PEER_ID!, false), SCHEDULE_ROOM, { validate: validEvent, presenceMs: 0 },
      );
      try {
        const current = verifier.get("fixture-event");
        expect(current?.seq).toBe(saved.seq);
        expect(current?.value).toEqual(newer);
      } finally { verifier.close(); }
    }
    if (!grid) {
      expect(root.contains(field)).toBe(true);
      expect(field?.value).toBe("Old editor's draft");
    }
    if (!save && !grid) {
      expect(document.activeElement).toBe(field);
      expect(btn("Keep them")).toBeUndefined();
      expect(btn("Save").disabled).toBe(false);
    }
    expect(authorOps).toHaveLength(1);
  } finally {
    release();
    await act(() => render(null, root));
    root.remove();
    peer.close();
    fixture.room.mockReset();
  }
});
