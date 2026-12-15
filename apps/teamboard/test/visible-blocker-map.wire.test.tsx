// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { Board } from "../src/Board";
import type { Ctx } from "../src/core";

const fx = vi.hoisted(() => ({
  context: { workspace: "fixture-unset" } as Ctx,
  request: vi.fn(), portal: vi.fn(),
}));
vi.mock("@mini/sdk", async load => ({
  ...(await load<object>()),
  mini: {
    get context() { return fx.context; },
    view: { id: "main" },
    kv: { get: async () => undefined },
    ui: { toast() {} },
    on: () => () => {},
    onActive: () => () => {},
    activeInterval: () => () => {},
    request: fx.request,
    portal: { request: fx.portal },
  },
}));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

type Actor = "viewer" | "teammate" | "outsider";
type BoardActor = Exclude<Actor, "teammate">;
type Person = { id: string; token: string };
type Fixture = {
  port: number; org: string; workspace: string; project: string; board: string;
  source: string; blocker: string; decoy: string;
} & Record<Actor, Person>;
type WireReply = { status: number; data: unknown; cache: string | undefined };

const raw = process.env.MINI_P3430_BOARD_WIRE;
function fixture(): Fixture {
  let f: Fixture;
  try { f = JSON.parse(raw ?? "") as Fixture; }
  catch { throw new Error("Missing disposable blocker fixture configuration."); }
  const ident = (v: unknown) => typeof v === "string" && /^[a-z0-9_]{1,128}$/i.test(v);
  const task = (v: unknown) => typeof v === "string" && /^tsk_[a-f0-9]{32}$/.test(v);
  const person = (v: Person | undefined) => v && ident(v.id) && typeof v.token === "string" && /^[a-z0-9_-]{43}$/i.test(v.token);
  if (!f || !Number.isInteger(f.port) || f.port <= 1024 || f.port > 65535 ||
      ![f.org, f.workspace, f.project, f.board].every(ident) ||
      ![f.source, f.blocker, f.decoy].every(task) || new Set([f.source, f.blocker, f.decoy]).size !== 3 ||
      ![f.viewer, f.teammate, f.outsider].every(person) ||
      new Set([f.viewer.id, f.teammate.id, f.outsider.id]).size !== 3 ||
      new Set([f.viewer.token, f.teammate.token, f.outsider.token]).size !== 3) {
    throw new Error("Expected an exact private loopback fixture and three distinct synthetic actors.");
  }
  return f;
}

it.runIf(!!raw)("renders and explicitly refreshes exact visible blockers from a real disposable Portal", async () => {
  const f = fixture();
  const boardRead = "/projects/" + f.project + "/board";
  const mapRead = "/tasks/" + f.source + "/visible-blockers?" + new URLSearchParams({
    orgId: f.org, workspaceId: f.workspace, projectId: f.project, boardId: f.board,
  });
  const move = "/tasks/" + f.blocker + "/move";
  const names = { viewer: "wire-viewer", outsider: "wire-outsider" } as const;
  const ctx = (actor: BoardActor): Ctx => ({
    account: names[actor], org: names[actor] + "/" + f.org, workspace: names[actor] + "/" + f.workspace, project: names[actor] + "/" + f.project,
  });
  const appProblems: string[] = [];
  const calls: Array<{ actor: Actor; method: "GET" | "POST"; route: string; status: number; cache: string | undefined }> = [];
  let sent = 0;
  let didMove = false;
  const rejectApp = (kind: string): never => {
    appProblems.push(kind);
    throw new Error("The renderer attempted an unapproved fixture request.");
  };

  // Only two operations exist on this test transport: a fixed GET allowlist
  // and one fixed fixture-driver move. No app path can reach that move.
  const exchange = (
    spec: { actor: BoardActor; route: string } | { actor: "teammate" }
  ): Promise<WireReply> => new Promise((resolve, reject) => {
    if (++sent > 16) return reject(new Error("Disposable fixture request cap exceeded."));
    const moving = spec.actor === "teammate";
    if (spec.actor !== "teammate" && !["/me", boardRead, mapRead].includes(spec.route)) return reject(new Error("Unexpected fixture read."));
    if (moving && didMove) return reject(new Error("The synthetic teammate move was already sent."));
    if (moving) didMove = true;
    const route = spec.actor === "teammate" ? move : spec.route;
    const method = moving ? "POST" : "GET";
    const body = moving ? '{"column":"done"}' : undefined;
    const headers: Record<string, string | number> = { authorization: "Bearer " + f[spec.actor].token };
    if (route === mapRead) headers["cache-control"] = "no-store";
    if (body) {
      headers["content-type"] = "application/json";
      headers["content-length"] = Buffer.byteLength(body);
    }
    const req = httpRequest({ protocol: "http:", hostname: "127.0.0.1", port: f.port,
      method, path: "/portal/v1" + route, headers, agent: false }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 128 * 1024) req.destroy(new Error("Disposable Portal response exceeded its bound."));
        else chunks.push(chunk);
      });
      res.on("error", () => reject(new Error("Disposable Portal response stopped.")));
      res.on("end", () => {
        const status = res.statusCode ?? 500;
        const cache = res.headers["cache-control"];
        try {
          const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          calls.push({ actor: spec.actor, method, route, status, cache });
          resolve({ status, data, cache });
        } catch { reject(new Error("Invalid disposable Portal response.")); }
      });
    });
    const timer = setTimeout(() => req.destroy(new Error("Disposable Portal request timed out.")), 2000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", () => reject(new Error("Disposable Portal request did not complete.")));
    req.end(body);
  });

  const readAs = async (actor: BoardActor, route: string) => {
    const result = await exchange({ actor, route });
    if (result.status === 200) {
      if (route === "/me" && (result.data as { user?: { id?: string } })?.user?.id !== f[actor].id) {
        return rejectApp("unexpected portal identity");
      }
      return result.data;
    }
    throw new MiniApiError(result.status === 404 ? "not_found" : "upstream_error", "The exact fixture Board read is unavailable.", result.status);
  };
  const stub = (p: string) => {
    if (p === "/projects/" + f.project + "/milestones") return { milestones: [] };
    if (p === "/tasks/" + f.source + "/comments") return { comments: [] };
    if (p === "/tasks/" + f.source + "/decisions") return { decisions: [] };
    if (p === "/orgs/" + f.org + "/bots/members") return { bots: [] };
    return rejectApp("unlisted ancillary read");
  };
  const selectedActor = (account: string): BoardActor => {
    if (account !== fx.context.account) return rejectApp("wrong mounted account");
    if (account === names.viewer) return "viewer";
    if (account === names.outsider) return "outsider";
    return rejectApp("unlisted Board account");
  };

  fx.portal.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    const actor = selectedActor(account);
    if (method !== "GET" || body !== undefined) return rejectApp("Board mutation or request body");
    if (path === "me") return readAs(actor, "/me");
    if (path === boardRead.slice(1)) return readAs(actor, boardRead);
    return stub("/" + path);
  });
  fx.request.mockImplementation(async (method: string, path: string, body: unknown, opts: unknown) => {
    const actor = selectedActor(fx.context.account ?? "");
    if (method !== "GET" || body !== undefined || (opts as {cache?: string})?.cache !== "no-store") return rejectApp("nonisolated Board read");
    const prefix = "/api/v1/portal/" + names[actor];
    if (path === prefix + mapRead) return readAs(actor, mapRead);
    if (path === prefix + boardRead) return readAs(actor, boardRead);
    if (path === prefix + "/tasks/" + f.source + "/comments") return stub("/tasks/" + f.source + "/comments");
    return rejectApp("unlisted exact path");
  });

  const root = document.createElement("div");
  document.body.append(root);
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.trim() === label);
  const click = async (label: string) => {
    const el = button(label);
    if (!el) throw new Error("Missing control: " + label);
    await act(() => el.click());
  };
  const visible = () => root.querySelector('ul[aria-label="Blocking tasks"]');
  try {
    fx.context = ctx("viewer");
    await act(async () => { render(<Board key="viewer" ctx={fx.context} />, root); });
    const card = () => root.querySelector<HTMLButtonElement>('button[data-task="' + f.source + '"]');
    await vi.waitFor(() => expect(card()).not.toBeNull());
    expect(root.querySelector('button[data-task="' + f.decoy + '"]')?.textContent).toContain("QA verification");
    await act(() => card()!.click());
    await vi.waitFor(() => expect(root.textContent).toContain("You can read this task but not change it."));
    await vi.waitFor(() => expect(button("Map visible blockers")).toBeDefined());
    expect(calls.filter(row => row.route === mapRead)).toHaveLength(0);
    await click("Map visible blockers");
    await vi.waitFor(() => expect(visible()?.textContent).toContain("Review · Not done"));
    expect(visible()?.children).toHaveLength(1);
    expect(visible()?.textContent).toContain("QA verification");
    expect(visible()?.textContent).not.toContain("Ready");
    expect(calls.filter(row => row.route === mapRead).map(({ actor, status, cache }) => [actor, status, cache]))
      .toEqual([["viewer", 200, "no-store"]]);

    // The test actor, not the rendered Board/viewer, performs exactly this one persisted edit.
    const moved = await exchange({ actor: "teammate" });
    expect(moved.status).toBe(200);
    const changed = (moved.data as { task?: { id: string; column: string } })?.task;
    expect([changed?.id, changed?.column]).toEqual([f.blocker, "done"]);
    expect(visible()?.textContent).toContain("Review · Not done");
    expect(calls.filter(row => row.route === mapRead)).toHaveLength(1);
    await click("Refresh");
    await vi.waitFor(() => expect(visible()?.textContent).toContain("Shipped · Done"));
    expect(visible()?.children).toHaveLength(1);
    expect(visible()?.textContent).not.toContain("Review · Not done");

    fx.context = ctx("outsider");
    await act(async () => { render(<Board key="outsider" ctx={fx.context} />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("The exact fixture Board read is unavailable."));
    expect(calls.some(row => row.actor === "outsider" && row.route === boardRead && row.status === 404)).toBe(true);
    expect(root.querySelector("button[data-task]")).toBeNull();
    expect(button("Map visible blockers")).toBeUndefined();
    expect(visible()).toBeNull();
    // Direct fixture-only negative against the same scoped route; the outsider's app never called it.
    const denied = await exchange({ actor: "outsider", route: mapRead });
    expect([denied.status, denied.cache, denied.data]).toEqual([404, "no-store", {
      error: { code: "not_found", message: "The visible blocker map is unavailable." },
    }]);
    expect(calls.filter(row => row.route === mapRead).map(({ actor, status, cache }) => [actor, status, cache]))
      .toEqual([["viewer", 200, "no-store"], ["viewer", 200, "no-store"], ["outsider", 404, "no-store"]]);
    expect(calls.filter(row => row.method === "POST").map(({ actor, route, status }) => [actor, route, status]))
      .toEqual([["teammate", move, 200]]);
    expect(appProblems).toEqual([]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.resetAllMocks();
  }
});
