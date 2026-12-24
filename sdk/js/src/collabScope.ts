// Shared collab scope tracking & host bridge adapter, kept lightweight (~2 KB) with no static import of `./collab`.
import type { CollabScope, Context } from "@mini/types";
import { capabilitiesFor, collabScopeKey, parseCollabScope, personalCollabScope } from "@mini/types";
import { makeKv, type CapCaller } from "./caps";
import type { CollabAccess, CollabHost } from "./collab";
import { isRecord } from "./protocol";

/** The scope when the shell sent none (an older shell): personal for a local workspace; in a team context the role is unknown, so read-only. */
export function fallbackScope(c: Context): CollabScope {
  if (!c.account) return personalCollabScope(c.workspace);
  const kind = c.project ? "project" : "workspace";
  const ids = { account: c.account, orgId: c.org, workspaceId: c.workspace, projectId: c.project };
  return {
    kind,
    key: collabScopeKey(kind, ids),
    account: c.account,
    ...(c.org ? { orgId: c.org } : {}),
    workspaceId: c.workspace,
    ...(c.project ? { projectId: c.project } : {}),
    label: { workspace: c.workspace, ...(c.project ? { project: c.project } : {}) },
    role: "viewer",
    capabilities: capabilitiesFor("viewer", kind),
  };
}

export function createCollabScopeState(c: CapCaller, a: CollabAccess) {
  let current: CollabScope | null = null;
  /** The shell told us the scope (in `init` or a push), so there is nothing to ask for. */
  let told = false;
  let companion: CollabScope | undefined;
  let asked: Promise<void> | null = null;
  const scopeSubs = new Set<(s: CollabScope) => void>();
  const teamSubs = new Set<() => void>();
  const localSubs = new Set<(m: { room: string; scopeKey: string; payload: unknown }) => void>();
  const leaving = new Set<() => void>();
  const notifyTeam = () => {
    for (const cb of teamSubs) cb();
  };
  const notify = (s: CollabScope) =>
    scopeSubs.forEach((cb) => {
      try {
        cb(s);
      } catch (e) {
        console.error("[mini] collab scope listener failed", e);
      }
    });

  const scope = (): CollabScope => {
    const init = a.init();
    if (!current) {
      if (init.collab) {
        current = init.collab;
        told = true;
      } else current = fallbackScope(init.context);
    }
    return current;
  };

  const teamScope = (): CollabScope | undefined => {
    const visible = scope();
    const candidate = visible.kind === "personal" ? companion : visible;
    const ctx = a.init().context;
    const kind = ctx.project ? "project" : "workspace";
    if (
      !ctx.account ||
      !ctx.org ||
      !candidate?.self?.id ||
      candidate.kind !== kind ||
      candidate.account !== ctx.account ||
      candidate.orgId !== ctx.org ||
      candidate.workspaceId !== ctx.workspace ||
      candidate.projectId !== ctx.project ||
      candidate.key !==
        collabScopeKey(kind, {
          account: ctx.account,
          orgId: ctx.org,
          workspaceId: ctx.workspace,
          projectId: ctx.project,
        })
    )
      return;
    return candidate;
  };

  const take = (x: unknown, team?: unknown) => {
    const r = parseCollabScope(x);
    if (!r.ok) {
      console.error(`[mini] ignored an invalid collab scope: ${r.problem}`);
      return;
    }
    current = r.scope;
    const parsed = parseCollabScope(team);
    companion = parsed.ok && parsed.scope.kind !== "personal" ? parsed.scope : undefined;
    told = true;
    notifyTeam();
    notify(r.scope);
  };

  a.onBridge("collab.scope", (m) => take(m.scope, m.teamScope));
  a.onBridge("collab.local", (m) => {
    if (typeof m.room !== "string" || typeof m.scopeKey !== "string") return;
    const msg = { room: m.room, scopeKey: m.scopeKey, payload: m.payload };
    localSubs.forEach((cb) => {
      try {
        cb(msg);
      } catch (e) {
        console.error("[mini] collab relay listener failed", e);
      }
    });
  });
  a.onBridge("lifecycle", (m) => {
    if (m.state === "discarding") for (const cb of [...leaving]) cb();
  });
  // A shell that never sends a scope still switches context: follow it, so rooms of the old context close (I4).
  a.onBridge("context", (m) => {
    if (!isRecord(m.context) || typeof m.context.workspace !== "string") return;
    if (told) {
      notifyTeam();
      return;
    }
    current = fallbackScope(m.context as unknown as Context);
    notify(current);
  });

  /** `init` carried no scope: ask the shell once (`collab.scope.get`). No answer keeps the fail-closed fallback. */
  const refine = (): Promise<void> => {
    scope();
    if (told) return Promise.resolve();
    asked ??= a.request("collab.scope.get", {}, 1500).then(
      (m) => {
        if (!told) take(m.scope, m.teamScope);
      },
      () => {},
    );
    return asked;
  };

  const host: CollabHost = {
    kv: makeKv(c),
    scope,
    onScope(cb) {
      scopeSubs.add(cb);
      return () => {
        scopeSubs.delete(cb);
      };
    },
    workspace: () => a.init().context.workspace,
    appId: () => a.init().app.id,
    request: (method, path, body) => c.request(method, path, body),
    post: (type, payload) => a.post(type, payload),
    onLocal(cb) {
      localSubs.add(cb);
      return () => {
        localSubs.delete(cb);
      };
    },
    hostEvent: (type, cb) => a.hostEvent(type, cb),
    onVisibility: (cb) => a.onVisibility(cb),
    onLeaving(cb) {
      leaving.add(cb);
      return () => {
        leaving.delete(cb);
      };
    },
  };

  return { scope, teamScope, teamSubs, refine, host };
}
