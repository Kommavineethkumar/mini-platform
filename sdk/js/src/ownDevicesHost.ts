// What a made app's page gives to the part that keeps a person's own things on their other computers (ownDevices.ts).
import type { CollabScope, MiniEvent } from "@mini/types";
import type { Kv } from "./caps";
import type { CollabHost } from "./collab";
import { isRecord } from "./protocol";
import { workspaceScope } from "./teamRecords";

/** Where the person is: a workspace of their organization, and who they are in it. */
export interface OwnScope { key: string; workspaceId: string; orgId?: string; account?: string; self: string; personal?: boolean }
export interface OwnHost {
  kv: Kv;
  scope(): OwnScope;
  workspace(): string;
  request?<R>(method: string, path: string, body?: unknown): Promise<R>;
  onScope?(cb: () => void): () => void;
  /** `cb` hears which of the person's rooms changed, and from which session. */
  onRoom?(cb: (room: string, session: string) => void): () => void;
  /** Mini's connection came back, or some changes were missed. */
  onBack?(cb: () => void): () => void;
  onVisibility?(cb: (visible: boolean) => void): () => void;
}
export const isPersonalScope = (s: OwnScope): boolean => s.personal === true || !s.workspaceId || !s.self;

export function ownHost(host: CollabHost): OwnHost {
  const hear = (types: readonly string[], cb: (e: MiniEvent) => void) => {
    const offs = types.flatMap((t) => { try { const off = host.hostEvent?.(t, cb); return off ? [off] : []; } catch { return []; } });
    return () => { for (const off of offs) off(); };
  };
  const { request, onVisibility } = host;
  return {
    kv: host.kv,
    scope() {
      const s: CollabScope = host.scope();
      if (s.kind === "personal" || !s.account || !s.self?.id) return { key: "", workspaceId: "", self: "", personal: true };
      // One's own things belong to the workspace, also where the app is open in a project of it: so do the app's own records.
      const w = workspaceScope(s, s.role, s.capabilities.canWrite);
      return { key: w.key, workspaceId: w.workspaceId, ...(w.orgId ? { orgId: w.orgId } : {}), account: s.account, self: s.self.id };
    },
    workspace: () => host.workspace?.() ?? "",
    ...(request ? { request } : {}),
    onScope: (cb) => host.onScope(() => cb()),
    onRoom: (cb) => hear(["portal.collab.ops"], (e) => {
      const id = isRecord(e.target) ? String(e.target.id ?? "") : "", room = id.slice(id.lastIndexOf("/") + 1);
      if (room.startsWith("own.")) cb(room, isRecord(e.data) ? String(e.data.session ?? "") : "");
    }),
    onBack: (cb) => hear(["portal.resync", "hello", "events.lagged"], () => cb()),
    ...(onVisibility ? { onVisibility: (cb: (visible: boolean) => void) => onVisibility(cb) } : {}),
  };
}
