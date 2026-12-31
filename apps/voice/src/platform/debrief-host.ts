// The browser side of the debrief session: the microphone through the same path Voice already uses, and Teamboard through
// the actions it publishes. There is no `transcribeLocally`: a debrief is spoken into its box like a message to the team (SpeakBox.tsx),
// written down by the speech model the person chose for Voice, and the box says who that is when it is not this computer.
import { mayWriteHere } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import type { Member, Project } from "../core/debrief";
import type { PreviewItem } from "../core/debrief";
import type { DebriefPlatform } from "../session/debrief";
import { canRecord, startRecording } from "./mic";

/** Debriefs are a quick spoken note; no input-device picking and no level meter in this view. */
const DEBRIEF_MAX_MS = 5 * 60_000;

const NOTE = "notes.create.v1", TASK = "teamboard.task.create.v1";

/** When a rule asks the person first, `onWait` says so and the call waits; after Allow the SDK sends the same one once more, since Mini does not run it by itself. */
async function run<T>(mini: Mini, action: string, input: unknown, onWait: () => void = () => {}): Promise<T> {
  const r = await mini.invokeOrWait(action, input, { onPending: onWait });
  if (r.status !== "ok") {
    const detail = (r as { error?: { code?: string; message?: string } }).error;
    throw Object.assign(new Error(detail?.message ?? ""), { code: detail?.code });
  }
  return r.output as T;
}

export function createDebriefPlatform(mini: Mini): DebriefPlatform {
  return {
    now: () => Date.now(),
    newId: () => `dbf_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    canRecord,
    startRecording: () => startRecording({ deviceId: "", onLevel: () => {}, maxMs: DEBRIEF_MAX_MS, onAutoStop: () => {} }),
    async projects(): Promise<Project[]> {
      return (await run<{ projects: Project[] }>(mini, "teamboard.projects.list.v1", {})).projects;
    },
    async members(projectId: string): Promise<Member[]> {
      return (await run<{ people: Member[] }>(mini, "teamboard.project.people.v1", { project: projectId })).people;
    },
    async keepApps() {
      const all = new Set((await mini.actions.list({ ids: [NOTE, TASK] })).map((a) => a.id));
      if (!all.has(NOTE) || !all.has(TASK) || !mayWriteHere(mini)) return null;
      return {
        note: async (text, onWait) => (await run<{ id: string }>(mini, NOTE, { text }, onWait)).id,
        task: async (t, onWait) => (await run<{ task: { id: string } }>(mini, TASK, { title: t.title, notes: t.notes, ...(t.due ? { due: t.due } : {}) }, onWait)).task.id,
      };
    },
    async createItem(projectId: string, item: PreviewItem, onWait?: () => void): Promise<{ id: string }> {
      const out = await run<{ task: { id: string } }>(mini, TASK, {
        project: projectId,
        title: item.title,
        notes: item.notes,
        ...(item.assignee ? { assignee: item.assignee.id.startsWith("user:") ? item.assignee.id : `user:${item.assignee.id}` } : {}),
        ...(item.due ? { due: item.due.start } : {}),
        ...(item.labels.length ? { labels: item.labels } : {}),
      }, onWait);
      return { id: out.task.id };
    },
  };
}
