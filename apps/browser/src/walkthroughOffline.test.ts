import { request as http } from "node:http";
import { expect, it, vi } from "vitest";
import { createCollabRoom, MiniApiError, type CollabHost, type Kv } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, type CollabScope, type MiniEvent } from "@mini/types";
import { followPhase, followTarget, walkthroughProblem, type WalkthroughEntry } from "./core/walkthrough";
import { follow, present } from "./walkthroughRoom";

it.skipIf(!process.env.MINI_P41_PORTAL_BASE)("ends a Browser walkthrough for the teammate only when the real Portal accepts the queued End", async () => {
  const workspaceId = process.env.MINI_P41_WORKSPACE ?? "", orgId = process.env.MINI_P41_ORG ?? "";
  const roomName = "walkthrough-offline-fixture";
  const refuse = process.env.MINI_P41_REFUSE === "1";
  const changeRole = async (role: "member" | "viewer") => {
    const url = new URL(`/portal/v1/workspaces/${workspaceId}/members`, process.env.MINI_P41_PORTAL_BASE);
    if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") throw new Error("Not a loopback fixture");
    await new Promise<void>((resolve, reject) => {
      const conn = http(url, { method: "POST", headers: { Authorization: `Bearer ${process.env.MINI_P41_ADMIN_TOKEN ?? ""}`,
        "Content-Type": "application/json" } }, (res) => {
        res.resume();
        res.on("end", () => res.statusCode === 200 ? resolve() : reject(new Error(`Fixture role change returned ${res.statusCode}`)));
      });
      conn.on("error", reject);
      conn.setTimeout(5000, () => conn.destroy(new Error("Loopback fixture timed out")));
      conn.end(JSON.stringify({ userId: process.env.MINI_P41_SENDER_ID, role }));
    });
  };
  function device(id: string, token: string) {
    const ids = { account: "fixture", workspaceId, orgId };
    const scope: CollabScope = { ...ids, kind: "workspace", key: collabScopeKey("workspace", ids),
      label: { workspace: "Fixture" }, role: "member", self: { id, name: id }, capabilities: capabilitiesFor("member", "workspace") };
    const local = new Map<string, unknown>();
    const kv: Kv = {
      async get<T>(k: string) { return structuredClone(local.get(k)) as T | undefined; },
      async set(k, v) { local.set(k, structuredClone(v)); },
      async delete(k) { local.delete(k); },
      async list(prefix = "") { return [...local.keys()].filter((k) => k.startsWith(prefix)); },
      async compareExchange(k, expected, next) {
        if (JSON.stringify(local.get(k)) !== JSON.stringify(expected)) return false;
        if (next === undefined) local.delete(k); else local.set(k, structuredClone(next));
        return true;
      },
    };
    let offline = false, posts = 0;
    const callbacks = new Set<(event: MiniEvent) => void>();
    const host: CollabHost = {
      kv, scope: () => scope, onScope: () => () => {}, workspace: () => workspaceId, appId: () => "dev.mini.browser",
      hostEvent(type, cb) { if (type === "portal.resync") callbacks.add(cb); return () => { callbacks.delete(cb); }; },
      async request<T>(method: string, path: string, body?: unknown): Promise<T> {
        if (offline) throw new MiniApiError("network_error", "Disconnected by fixture");
        const src = new URL(path, "http://localhost");
        const op = src.pathname.endsWith("/ops") ? "/ops" : "";
        if (method === "POST") posts++;
        const since = src.searchParams.get("since");
        const url = new URL(`/portal/v1/orgs/${orgId}/collab/workspace/${workspaceId}/dev.mini.browser/${roomName}${op}${since ? `?since=${since}` : ""}`, process.env.MINI_P41_PORTAL_BASE);
        if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Not a loopback fixture");
        return await new Promise<T>((resolve, reject) => {
          const conn = http(url, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } }, (res) => {
            let text = "";
            res.on("data", (ch) => { text += String(ch); });
            res.on("end", () => {
              const status = res.statusCode ?? 500;
              if (status >= 400) reject(new MiniApiError("invalid_input", `Fixture Portal returned ${status}`, status));
              else { try { resolve(JSON.parse(text) as T); } catch (e) { reject(e); } }
            });
          });
          conn.on("error", reject);
          conn.setTimeout(5000, () => conn.destroy(new Error("Loopback fixture timed out")));
          conn.end(body === undefined ? undefined : JSON.stringify(body));
        });
      },
    };
    return { scope, kv, posts: () => posts, open: () => createCollabRoom<WalkthroughEntry, never>(host, roomName, { validate: walkthroughProblem, presenceMs: 0 }),
      disconnect: () => { offline = true; }, reconnect: () => {
        offline = false;
        for (const cb of callbacks) cb({ type: "portal.resync", at: Date.now(), data: { orgId } });
      } };
  }
  const a = device(process.env.MINI_P41_SENDER_ID ?? "", process.env.MINI_P41_SENDER_TOKEN ?? "");
  const b = device(process.env.MINI_P41_RECIPIENT_ID ?? "", process.env.MINI_P41_RECIPIENT_TOKEN ?? "");
  const author = a.scope.self;
  const guest = b.scope.self;
  if (!author || !guest) throw new Error("no self");
  const presenter = await present(await a.open(), "Offline fixture");
  const read = async () => {
    const follower = follow(await b.open(), author.id);
    try { return { phase: followPhase(follower.state()), target: followTarget(follower.state()) }; }
    finally { follower.close(); }
  };
  try {
    await presenter.invite([guest]);
    await presenter.share({ url: "https://example.test/fixture-page", title: "Fixture", private: false });
    expect((await read()).phase).toBe("live");
    a.disconnect();
    expect(await presenter.end()).toBe("pending");
    expect(await presenter.end()).toBe("pending");
    expect((await a.kv.list()).filter((k) => k.includes(`${roomName}/q2/`))).toHaveLength(1);
    expect((await read()).phase).toBe("live");
    const previousPosts = a.posts();
    if (refuse) await changeRole("viewer");
    a.reconnect();
    if (refuse) {
      await vi.waitFor(() => expect(presenter.endStatus()).toBe("refused"));
      await vi.waitFor(async () => expect((await a.kv.list()).filter((k) => k.includes(`${roomName}/q2/`))).toHaveLength(0));
      expect(a.posts() - previousPosts).toBe(1);
      expect((await read()).phase).toBe("live");
      expect(await presenter.share({ url: "https://example.test/not-shared", title: "Later", private: false })).toContain("ending");
      await changeRole("member");
      a.reconnect();
      expect(presenter.endStatus()).toBe("refused");
      expect((await read()).phase).toBe("live");
      expect(a.posts() - previousPosts).toBe(1);
      expect(await presenter.end()).toBe("confirmed");
      expect(a.posts() - previousPosts).toBe(2);
      expect(await read()).toEqual({ phase: "ended", target: null });
      return;
    }
    await vi.waitFor(() => expect(presenter.endStatus()).toBe("confirmed"));
    expect(a.posts() - previousPosts).toBe(1);
    expect(await read()).toEqual({ phase: "ended", target: null });
    await vi.waitFor(async () => expect((await a.kv.list()).filter((k) => k.includes(`${roomName}/q2/`))).toHaveLength(0));
  } finally { presenter.close(); }
});
