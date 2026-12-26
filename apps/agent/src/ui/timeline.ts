// The chat's timeline as data: every message, run, step that needed you, failure, checkpoint, branch and fork, in time
// order, so a long chat can be read (and jumped through) at a glance. Pure.
import { directionName } from "./run/branches";
import { visibleMarks } from "../core/checkpoints";
import type { Conversation, Run } from "../core/types";

export type TimelineKind = "message" | "run" | "approval" | "question" | "error" | "checkpoint" | "branch" | "fork" | "worktree" | "note";

export interface TimelineEvent {
  id: string;
  kind: TimelineKind;
  at: number;
  /** What happened, one line. */
  label: string;
  /** More, e.g. a run's step count and time. */
  detail?: string;
  /** The thread item to scroll to (`data-item` in the thread). */
  itemId?: string;
  runId?: string;
  /** Still going or waiting on the person. */
  live?: boolean;
  cause?: import("../core/observability").StepCause;
}

const clip = (s: string, n = 90) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
// Round to whole seconds first, so 59.6 s reads "1 min 0 s" and 119.7 s "2 min 0 s", never "60 s" or "1 min 60 s".
const dur = (ms: number) => { if (ms < 1000) return `${ms} ms`; const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
const RUN_WORD: Record<string, string> = { running: "Working", waiting: "Waiting for you", done: "Done", stopped: "Stopped", interrupted: "Interrupted", error: "Failed" };

export function chatTimeline(conv: Conversation, runs: Record<string, Run | undefined>): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  if (conv.forkOf) out.push({ id: `fork-${conv.id}`, kind: "fork", at: conv.forkOf.at, label: `Forked from “${clip(conv.forkOf.title, 60)}”` });
  if (conv.worktree) out.push({ id: `wt-${conv.id}`, kind: "worktree", at: conv.worktree.createdAt, label: `Worktree on ${conv.worktree.branch}`, detail: conv.worktree.path });
  for (const it of conv.items) {
    if (it.kind === "user") { out.push({ id: it.id, kind: "message", at: it.at, label: clip(it.text) || "(attachments)", itemId: it.id }); continue; }
    if (it.kind === "note") { out.push({ id: it.id, kind: "note", at: it.at, label: clip(it.text), itemId: it.id }); continue; }
    const r = runs[it.runId];
    if (!r) { out.push({ id: it.id, kind: "run", at: it.at, label: "Run", itemId: it.id, runId: it.runId }); continue; }
    const tools = r.steps.filter((s) => s.kind === "tool");
    const live = r.status === "running" || r.status === "waiting";
    out.push({
      id: it.id, kind: "run", at: r.startedAt || it.at, itemId: it.id, runId: r.id, live,
      label: `${RUN_WORD[r.status] ?? r.status}: ${clip(r.title || r.prompt, 70)}`,
      detail: [`${tools.length} step${tools.length === 1 ? "" : "s"}`, r.endedAt ? dur(Math.max(0, r.endedAt - r.startedAt)) : ""].filter(Boolean).join(" · "),
    });
    for (const s of r.steps) {
      const waiting = s.status === "waiting" && live;
      if (s.cause) {
        out.push({ id: `${r.id}:${s.id}`, kind: s.virtual === "ask" ? "question" : s.request || s.status === "waiting" || s.status === "denied" ? "approval" : s.status === "error" ? "error" : "run", live: waiting, at: s.startedAt, itemId: it.id, runId: r.id, label: s.title === "Model" ? "The model replied" : s.title, cause: s.cause, detail: s.summary ?? s.error });
        continue;
      }
      if (s.kind !== "tool") continue;
      if (s.request || (s.status === "waiting" && s.virtual !== "ask")) {
        out.push({ id: `${r.id}:${s.id}`, kind: "approval", at: s.startedAt, itemId: it.id, runId: r.id, live: waiting, label: `${s.status === "waiting" ? (waiting ? "Needs your OK" : "Approval interrupted") : s.status === "denied" ? "Not allowed" : s.status === "stopped" ? "Stopped" : s.status === "error" ? "Error recorded" : "Allowed"}: ${clip(s.title, 70)}` });
      } else if (s.virtual === "ask") {
        out.push({ id: `${r.id}:${s.id}`, kind: "question", at: s.startedAt, itemId: it.id, runId: r.id, live: waiting, label: `${s.status === "waiting" ? (waiting ? "Asked you" : "Question interrupted") : s.status === "stopped" ? "Stopped" : "You answered"}: ${clip(s.title, 70)}` });
      } else if (s.status === "error") {
        out.push({ id: `${r.id}:${s.id}`, kind: "error", at: s.startedAt, itemId: it.id, runId: r.id, label: `Failed: ${clip(s.title, 60)}`, ...(s.error ? { detail: clip(s.error, 120) } : {}) });
      }
    }
    if (r.status === "error" && r.error) out.push({ id: `${r.id}:error`, kind: "error", at: r.endedAt ?? r.startedAt, itemId: it.id, runId: r.id, label: "Run failed", detail: clip(r.error, 120) });
  }
  for (const cp of conv.checkpoints ?? []) {
    if (!cp.files.length) continue;
    const item = conv.items.find((i) => i.kind === "run" && i.runId === cp.runId);
    out.push({ id: cp.id, kind: "checkpoint", at: cp.createdAt, label: `Changed files: ${clip(cp.label.replace(/^Before /, ""), 60)}`, detail: `${cp.files.length} change${cp.files.length === 1 ? "" : "s"}`, ...(item ? { itemId: item.id } : {}), runId: cp.runId });
  }
  // The points the person saved, where they are in the thread shown now.
  for (const m of visibleMarks(conv)) out.push({ id: m.id, kind: "checkpoint", at: m.at, label: `Saved point: ${clip(m.label, 60)}`, detail: "Saved by you", itemId: m.afterItemId });
  for (const b of conv.branches ?? []) {
    if (!b.forkedAtItemId) continue;
    out.push({ id: `br-${b.id}`, kind: "branch", at: b.createdAt, label: `Another direction: “${clip(directionName(conv, b.id), 50)}”`, itemId: b.forkedAtItemId });
  }
  // Stable: by time, and for equal times in the order they were added (a run before its own steps).
  return out.map((e, i) => ({ e, i })).sort((a, b) => a.e.at - b.e.at || a.i - b.i).map((x) => x.e);
}

/** Events that need the person now (a request or question still waiting). */
export const waitingEvents = (events: readonly TimelineEvent[]) => events.filter((e) => e.live && (e.kind === "approval" || e.kind === "question"));

/** Group by day for the timeline's headings ("Today", "Yesterday", "Mon 12 Nov"). */
export function dayLabel(at: number, now = Date.now()): string {
  const d = new Date(at), n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
