// What was written in a room of an app made in Builder, also where the Portal's message about it does not say: it leaves that out once
// somebody chose who can do what with the records, since not everyone who hears of the room may read it, and when a lot was written at
// once. Whoever wrote it can read it, so their Mini asks what it was and goes on as if it had been told.
import type { MiniEvent } from "@mini/types";
import { req } from "../api/client";
import { teamRoomPath } from "./coreRooms";
import { teamOfRow } from "./itemDiscussions";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const ROOM = /^(?!core\/|dev\.mini\.)([^/]+)\/([a-z0-9]{2,16}\.[a-z][a-z0-9_-]*)$/;
/** The most changes the Portal takes in one request. */
const MOST = 50;

/** Two ears hear the same message, and it is asked about once. */
const asked = new WeakMap<MiniEvent, Promise<MiniEvent>>();
export function heardOps(ev: MiniEvent): Promise<MiniEvent> {
  const data = isObj(ev.data) ? ev.data : {}, m = ROOM.exec(isObj(ev.target) ? str(ev.target.id) : "");
  if (ev.type !== "portal.collab.ops" || ev.mine !== true || Array.isArray(data.ops) || !m || typeof data.head !== "number") return Promise.resolve(ev);
  const have = asked.get(ev);
  if (have) return have;
  const now = ask(ev, data, m[1] ?? "", m[2] ?? "", data.head).catch(() => ev);
  asked.set(ev, now);
  return now;
}
async function ask(ev: MiniEvent, data: Record<string, unknown>, app: string, room: string, head: number): Promise<MiniEvent> {
  const at = isObj(ev.scope) ? ev.scope : {}, scope = at.kind === "workspace" ? teamOfRow({ account: str(ev.account), org: str(ev.orgId), note: { workspaceId: str(at.workspaceId), projectId: null } as never }) : null;
  const me = scope?.self?.id;
  if (!scope || !me) return ev;
  const read = async (since: number): Promise<Record<string, unknown>[]> => {
    const path = teamRoomPath(scope, app, room, "", since ? { since: String(since) } : undefined), r = path ? await req<Record<string, unknown>>("GET", path) : null;
    if (Array.isArray(r?.ops)) return r.ops.filter(isObj);
    return isObj(r?.entries) ? Object.entries(r.entries).flatMap(([id, e]) => (isObj(e) ? [{ op: "set", id, ...e }] : [])) : [];
  };
  // One request is written at one moment. What was changed again since is in a later message.
  const mine = (ops: Record<string, unknown>[]) => {
    const last = ops.find((o) => o.seq === head && o.by === me);
    return last && ops.filter((o) => o.at === last.at && o.by === me && typeof o.seq === "number" && o.seq <= head);
  };
  // A young room is read whole: the Portal answers from after a change on, which leaves out the very first. What was taken out only stands there.
  const ops = mine(await read(Math.max(0, head - MOST))) ?? (head > 1 && head <= MOST ? mine(await read(1)) : undefined);
  return ops ? ({ ...ev, data: { ...data, ops } } as MiniEvent) : ev;
}
