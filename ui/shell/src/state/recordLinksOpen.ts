// The ear every window has for shared records of made apps (docs/design/made-app-links.md): what this person did on the Board or in such
// an app, what they said, asked or answered about a record, and which records are on show. What is done about it is loaded when there
// is something: the task of a record (recordLinks.ts), the talk about it (recordTalk.ts), its approval (recordApproval.ts).
import { effect } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { recordOfKey } from "@mini/types/recordLinks";
import { PREVIEW } from "./packPreview";
import { sharedRef, viewsOnShow } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { eventTaps, isRuntimeWindow } from "./store";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** What was written, also where the message leaves that out. */
const whole = (ev: MiniEvent) => import("./heardOps").then((m) => m.heardOps(ev));
const hub = () => import("./recordLinks");
const talk = () => import("./recordTalk"), approval = () => import("./recordApproval");
let loaded = false;

const TASK = /^task\.(created|moved|updated|assigned|deleted)$/;
const COMMENTS = /^([^/]+)\/([a-z0-9]{2,16})\.comments$/;
const ROOMS = /\.links$|^[^/]+\/[a-z0-9]{2,16}\.t-[a-z][a-z0-9_]*$/;
/** A shared table or its links were written, by anyone; or what the Board keeps of the things its tasks were made of. */
export const mayBeRecords = (ev: MiniEvent): boolean => {
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target) || typeof ev.target.id !== "string") return false;
  return ev.target.id === `${STARTER_APPS.task.id}/board.work` || (!ev.target.id.startsWith("core/") && ROOMS.test(ev.target.id));
};
/** This person did something to a task. */
export const mayBeLinked = (ev: MiniEvent): boolean => {
  const e = ev as unknown as Record<string, unknown>;
  return ev.type === "portal.event" && e.mine === true && typeof e.action === "string" && TASK.test(e.action) && typeof e.targetId === "string";
};

/** What was said or picked where a record of a workspace may be talked about. Of what others did, only their answers matter here. */
export function mayBeSaid(ev: MiniEvent): (() => Promise<void>) | null {
  const e = ev as unknown as Record<string, unknown>, mine = e.mine === true, at = isObj(ev.scope) ? ev.scope : {}, target = isObj(ev.target) && typeof ev.target.id === "string" ? ev.target.id : "";
  if (ev.type === "portal.event") return mine && e.action === "message.changed" && !e.projectId ? async () => { (await talk()).messageChanged(ev); (await approval()).askChanged(ev); } : null;
  if (at.kind !== "workspace") return null;
  if (ev.type === "portal.message.created") return mine && isObj(ev.data) && ev.data.kind === "channel" ? () => talk().then((m) => m.messageHeard(ev)) : null;
  if (ev.type !== "portal.collab.ops") return null;
  if (target === "core/picks") return () => approval().then((m) => m.picksHeard(ev));
  const [, app, key] = (mine && COMMENTS.exec(target)) || [];
  return app && key && app !== "core" ? () => Promise.all([talk(), whole(ev)]).then(([m, told]) => m.commentsHeard(told, app, key)) : null;
}

function onEvent(ev: MiniEvent): void {
  const said = mayBeSaid(ev);
  if (said) { void said().catch(() => undefined); return; }
  // What others did is only news for what is kept of a room.
  if (mayBeRecords(ev)) { if (loaded || ev.mine === true) void Promise.all([hub(), whole(ev)]).then(([m, told]) => { loaded = true; m.opsHeard(told); }, () => undefined); }
  else if (mayBeLinked(ev)) void hub().then((m) => { loaded = true; m.taskHeard(ev); }, () => undefined);
  else if (loaded && (ev.type === "portal.resync" || ev.type === "events.lagged")) void hub().then((m) => m.missed(ev), () => undefined);
}

/** Once in every window; the main one hears the same events as the others, so it alone acts. */
let wired = false;
export function wireRecordLinks(): void {
  if (wired || PREVIEW || isRuntimeWindow) return;
  wired = true;
  eventTaps.add(onEvent);
  let shown = new Set<string>();
  effect(() => {
    const now = new Map(viewsOnShow.value.filter((v) => recordOfKey(v.key)).map((v) => [sharedRef(v.scope.key, v.appId, v.key), v] as const)), before = shown;
    shown = new Set(now.keys());
    for (const [ref, v] of now) if (!before.has(ref)) {
      void hub().then((m) => { loaded = true; return m.recordShown(v); }).catch(() => undefined);
      void approval().then((m) => m.approvalShown(v)).catch(() => undefined);
    }
  });
}
