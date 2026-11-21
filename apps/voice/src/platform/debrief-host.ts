// The browser side of the debrief session: the microphone through the same path Voice already uses, and Teamboard through
// the actions it publishes. There is deliberately no `transcribeLocally`: this build has no on-device speech-to-text, and the
// recording is never sent to the voice model or any other provider, so the person types or pastes what they said instead.
import type { Mini } from "@mini/sdk";
import type { Member, Project } from "../core/debrief";
import type { PreviewItem } from "../core/debrief";
import type { DebriefPlatform } from "../session/debrief";
import { canRecord, startRecording } from "./mic";

/** Debriefs are a quick spoken note; no input-device picking and no level meter in this view. */
const DEBRIEF_MAX_MS = 5 * 60_000;

async function run<T>(mini: Mini, action: string, input: unknown): Promise<T> {
  const r = await mini.invoke(action, input);
  if (r.status !== "ok") {
    const detail = (r as { error?: { code?: string; message?: string } }).error;
    throw Object.assign(new Error(detail?.message ?? `${action} did not complete (${r.status}).`), { code: detail?.code });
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
    async createItem(projectId: string, item: PreviewItem): Promise<{ id: string }> {
      const out = await run<{ task: { id: string } }>(mini, "teamboard.task.create.v1", {
        project: projectId,
        title: item.title,
        notes: item.notes,
        ...(item.assignee ? { assignee: item.assignee.id.startsWith("user:") ? item.assignee.id : `user:${item.assignee.id}` } : {}),
        ...(item.labels.length ? { labels: item.labels } : {}),
      });
      return { id: out.task.id };
    },
  };
}
