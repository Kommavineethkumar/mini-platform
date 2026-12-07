// Lightweight `mini.collab` facade: handles scope tracking synchronously (~2 KB) and dynamically imports `./collab`
// (108 KB room sync engine + outbox) only when an app actually calls `mini.collab.room(...)`.
import type { CollabScope, Context } from "@mini/types";
import { capabilitiesFor, collabScopeKey, parseCollabScope, personalCollabScope } from "@mini/types";
import { makeKv, type CapCaller } from "./caps";
import type { CollabAccess, CollabHost, MiniCollab } from "./collab";
import { isRecord } from "./protocol";

function fallbackScope(c: Context): CollabScope {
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

export function makeCollabLazy(c: CapCaller, a: CollabAccess): MiniCollab {
  let current: CollabScope | null = null;
  let told = false;
  let asked: Promise<void> | null = null;
  const scopeSubs = new Set<(s: CollabScope) => void>();
  const localSubs = new Set<(m: { room: string; scopeKey: string; payload: unknown }) => void>();
  const notify = (s: CollabScope) =>
    scopeSubs.forEach((cb) => {
      try { cb(s); } catch (e) { console.error("[mini] collab scope listener failed", e); }
    });

  const scope = (): CollabScope => {
    const init = a.init();
    if (!current) {
      if (init.collab) { current = init.collab; told = true; }
      else current = fallbackScope(init.context);
    }
    return current;
  };
  const take = (x: unknown) => {
    const r = parseCollabScope(x);
    if (!r.ok) { console.error(`[mini] ignored an invalid collab scope: ${r.problem}`); return; }
    current = r.scope;
    told = true;
    notify(r.scope);
  };

  a.onBridge("collab.scope", (m) => take(m.scope));
  a.onBridge("collab.local", (m) => {
    if (typeof m.room !== "string" || typeof m.scopeKey !== "string") return;
    const msg = { room: m.room, scopeKey: m.scopeKey, payload: m.payload };
    localSubs.forEach((cb) => {
      try { cb(msg); } catch (e) { console.error("[mini] collab relay listener failed", e); }
    });
  });
  a.onBridge("context", (m) => {
    if (told || !isRecord(m.context) || typeof m.context.workspace !== "string") return;
    current = fallbackScope(m.context as unknown as Context);
    notify(current);
  });

  const refine = (): Promise<void> => {
    scope();
    if (told) return Promise.resolve();
    asked ??= a.request("collab.scope.get", {}, 1500).then((m) => { if (!told) take(m.scope); }, () => {});
    return asked;
  };

  const host: CollabHost = {
    kv: makeKv(c),
    scope,
    onScope(cb) { scopeSubs.add(cb); return () => { scopeSubs.delete(cb); }; },
    workspace: () => a.init().context.workspace,
    appId: () => a.init().app.id,
    request: (method, path, body) => c.request(method, path, body),
    post: (type, payload) => a.post(type, payload),
    onLocal(cb) { localSubs.add(cb); return () => { localSubs.delete(cb); }; },
    hostEvent: (type, cb) => a.hostEvent(type, cb),
    onVisibility: (cb) => a.onVisibility(cb),
  };

  return {
    scope,
    onScope: host.onScope,
    async room(name, opts) {
      a.init();
      const [{ createCollabRoom }] = await Promise.all([import("./collab"), refine()]);
      return createCollabRoom(host, name, opts);
    },
    setMode(mode) { a.init(); a.post("collab.mode", { mode }); },
  };
}
