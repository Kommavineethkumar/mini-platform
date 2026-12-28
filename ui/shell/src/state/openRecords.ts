// The record of a made app that a teammate has open (docs/design/collaboration-framework.md): who is here names it once this person's own
// Mini has read that the app's records are open to them, and says only the app until then. The Portal is asked once for each app and
// again when what the app shares changes. Which apps keep records is read only when somebody has one open.
import { signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { recordOfKey } from "@mini/types/recordLinks";
import { req } from "../api/client";
import { scopeFor } from "./collabScope";
import { parseCoreDoc, roomClosed, teamRoomPath } from "./coreRooms";
import { workspaceOf } from "./savedSets";
import { contexts, eventTaps } from "./store";

type Said = "asking" | "open" | "closed";
const said = signal<ReadonlyMap<string, Said>>(new Map());
let turn = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
/** After this long an app that could not be asked is asked again, while somebody still has a record of it open. */
const AGAIN_MS = 15_000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const put = (k: string, v: Said | null): void => { const next = new Map(said.peek()); if (v) next.set(k, v); else next.delete(k); said.value = next; };

const placeNow = () => { const s = scopeFor(contexts.value); return s && s.kind !== "personal" ? workspaceOf(s) : null; };

async function ask(k: string, app: string): Promise<void> {
  const scope = placeNow(), mine = turn;
  if (!scope) return;
  let v: Said | null;
  try {
    const { sharedTables } = await import("./madeRecords");
    const key = (await sharedTables()).find((t) => t.appId === app)?.team, path = key && teamRoomPath(scope, app, `${key}.sharing`);
    if (!path) v = "closed";
    else {
      const doc = await req<unknown>("GET", path), on = parseCoreDoc(doc).entries.some((e) => e.id === "sharing" && isObj(e.value) && e.value.on === true);
      v = on && !(isObj(doc) && isObj(doc.made) && doc.made.can === "none") ? "open" : "closed";
    }
  } catch (e) { v = roomClosed(e) ? "closed" : null; }
  if (mine !== turn) return;
  if (v) put(k, v);
  else { clearTimeout(retry); retry = setTimeout(() => put(k, null), AGAIN_MS); }
}

/** Whether what a teammate has open there may be named to this person. Read in a computed: it is told when the answer comes. */
export function mayName(app: string, key: string): boolean {
  if (!recordOfKey(key)) return true;
  const scope = placeNow(), k = `${scope?.key ?? ""} ${app}`, now = said.value.get(k);
  if (!now && scope) queueMicrotask(() => { if (!said.peek().has(k)) { put(k, "asking"); void ask(k, app); } });
  return now === "open";
}

/** Asks again about everything, or about one app whose sharing changed. What was open stays named until the answer. */
export function sharingHeard(ev: MiniEvent): void {
  const all = ev.type === "portal.resync" || ev.type === "events.lagged" || ev.type === "apps.changed";
  if (!all && ev.type !== "portal.collab.ops") return;
  const room = isObj(ev.target) && typeof ev.target.id === "string" ? ev.target.id : "";
  if (!all && !room.endsWith(".sharing")) return;
  const here = `${placeNow()?.key ?? ""} `;
  for (const k of said.peek().keys()) {
    const app = k.slice(here.length);
    // Another workspace is asked afresh when it is in front again.
    if (!k.startsWith(here)) put(k, null);
    else if (all || room.startsWith(`${app}/`)) void ask(k, app);
  }
}

export function wireOpenRecords(): () => void {
  eventTaps.add(sharingHeard);
  return () => { eventTaps.delete(sharingHeard); turn++; clearTimeout(retry); said.value = new Map(); };
}
