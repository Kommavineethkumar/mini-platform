// "Use in…" on a shared item: what a snapshot says as readable text, and what each standard intent (CONTRACT § 3.8) is given of
// it. It goes to the person's own apps, by their own press. A new task is the one thing others see, so `taskPlace` says which board
// takes it, and who that shows it to, before anything is sent. A link on a task that is there (`linkFor`) only this person sees.
//
// Pure, unit-tested in useShared.test.ts. What a teammate's Mini wrote is only ever read as text.
import type { Context, IntentDataMap, IntentResult } from "@mini/types";
import { taskLink, type TaskLink } from "@mini/sdk/taskLink";
import { looksLikeSecret } from "./approvalCard";
import { EVIDENCE_LABEL, viewOfSnapshot, type PacketView, type SnapshotView } from "./collab";
import { plain } from "./kept";
import { pageParam } from "./orgPages";
import type { MeOrg, Snapshot } from "./types";
import { bare } from "./util";

export type Use = "task" | "note" | "agent";
/** How much of the text each app takes, in bytes: Board's notes hold 10,000 characters, and the Agent reads 40,000 of an attachment. */
export const USE_MAX = { task: 9_000, note: 100_000, agent: 39_000 } as const;
/** Board takes 200 characters of title and Mini 500 bytes, which is fewer in many scripts. */
const TITLE_CHARS = 200;
export const TITLE_BYTES = 500;
const CUT = "(cut)";

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** The longest start of `s` within `max` bytes, never half a character. */
export function head(s: string, max: number): string {
  const b = new TextEncoder().encode(s);
  if (b.length <= max) return s;
  let end = max;
  while (end > 0 && ((b[end] ?? 0) & 0xc0) === 0x80) end--;
  return new TextDecoder().decode(b.subarray(0, end));
}

/** `text` within `max` bytes, ending on a whole line and saying that it was cut. One line longer than that ends on a whole word. */
export function cutLines(text: string, max: number): string {
  if (bytes(text) <= max) return text;
  const start = head(text, max - CUT.length - 2);
  const at = Math.max(start.lastIndexOf("\n"), 0) || Math.max(start.lastIndexOf(" "), 0) || start.length;
  return `${start.slice(0, at).trimEnd()}\n\n${CUT}`;
}

// ---------------------------------------------------------------- readable text

const indent = (s: string, by: string) => s.trim().split(/\r?\n/).map((l) => (l.trim() ? by + l : "")).join("\n");
const row = (title: string, notes?: string | null) => `- ${plain(title, 500)}${notes?.trim() ? `\n${indent(notes, "  ")}` : ""}`;

function packetEntry(e: PacketView, i: number): string {
  const kind = e.evidence ? `${EVIDENCE_LABEL[e.evidence]}${e.by ? `, ${plain(e.by, 80)}` : ""}` : "";
  return [
    `${i + 1}. ${plain(e.title, 500)}`,
    e.url !== e.title ? `   ${plain(e.url, 2000)}` : "",
    // A claim nobody checked must still read as one in the next app.
    kind ? `   ${kind}` : "",
    e.note ? indent(e.note, "   ") : "",
    e.excerpt ? indent(e.excerpt, "   > ") : "",
  ].filter(Boolean).join("\n");
}

function textOf(v: SnapshotView): string {
  switch (v.kind) {
    case "text": case "json": return v.text;
    case "board": return v.columns.filter((c) => c.tasks.length).map((c) => `## ${plain(c.name, 200)}\n${c.tasks.map((t) => row(t.title, t.notes)).join("\n")}`).join("\n\n") || "No tasks.";
    case "columns": return v.columns.filter((c) => c.items.length).map((c) => `## ${plain(c.name, 200)}\n${c.items.map((t) => row(t)).join("\n")}`).join("\n\n") || "No tasks.";
    case "list": return v.items.map((t) => row(t)).join("\n");
    case "pairs": return v.rows.map(([k, x]) => `${plain(k, 200)}: ${x}`).join("\n");
    case "packet": return v.entries.map(packetEntry).join("\n\n") || "No pages.";
  }
}

/**
 * What a snapshot says, as text or simple Markdown, whole. `raw` is what the sharing app wrote, where that is something else. A
 * portal keeps every body as a string, so one that holds data is read as the data it is.
 */
export function readable(body: unknown): { text: string; raw?: string } {
  let view = viewOfSnapshot(body);
  if (view.kind === "text" && typeof body === "string" && /^\s*[[{]/.test(body)) {
    try { view = viewOfSnapshot(JSON.parse(body)); } catch { /* words that start with a bracket */ }
  }
  const text = textOf(view) ?? "", raw = typeof body === "string" ? body : JSON.stringify(body, null, 2) ?? "";
  return text === raw ? { text } : { text, raw };
}

// ---------------------------------------------------------------- what each app is given

type Shared = Pick<Snapshot, "id" | "title" | "body" | "createdAt">;

function dayOf(at: number, now: number): string {
  if (!Number.isFinite(at) || at < 946_684_800_000) return "";
  const d = new Date(at);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

/** "From “Launch message”, shared by Sara Lind on 12 Dec" */
export function sourceLine(snap: Pick<Snapshot, "title" | "createdAt">, author: string, now = Date.now()): string {
  const by = plain(author, 80), day = dayOf(snap.createdAt, now);
  return `From “${plain(snap.title, 160) || "Shared item"}”, shared${by ? ` by ${by}` : ""}${day ? ` on ${day}` : ""}`;
}

/** The text looks like it holds a password or a key, bare or as JSON writes it. */
export const holdsSecret = (text: string) => looksLikeSecret(text) || looksLikeSecret(text.replace(/["']/g, ""));

type Given<K extends keyof IntentDataMap> = { intent: K; data: IntentDataMap[K] };
type UseRequest = Given<"create.task"> | Given<"create.note"> | Given<"ask.agent">;

/** The view params that open a snapshot here again (`pageParam` reads them). Ids only; none for an id the Portal would not open. */
function wayBack(id: string) {
  const page = pageParam({ section: "shared", page: id });
  return page ? { view: "main", params: { section: "shared", page } } : undefined;
}

/** The intent for one use of a snapshot, or null when it seems to hold a password or a key: that is not handed on. */
export function requestFor(use: Use, snap: Shared, author: string, now = Date.now()): UseRequest | null {
  const { text, raw } = readable(snap.body), name = plain(snap.title, TITLE_CHARS) || "Shared item";
  if ([snap.title, text, raw ?? ""].some(holdsSecret)) return null;
  // The note, task or question can lead back here.
  const way = wayBack(snap.id), back = way ? { back: way } : {};
  const from = sourceLine(snap, author, now), whole = `${from}\n\n${text.trim()}`.trim();
  if (use === "task") return { intent: "create.task", data: { title: head(name, TITLE_BYTES), notes: cutLines(whole, USE_MAX.task), ...back } };
  if (use === "note") return { intent: "create.note", data: { title: head(name, TITLE_BYTES), text: cutLines(whole, USE_MAX.note), ...back } };
  // It arrives as a question that is not sent. A teammate's words, the title too, ride along as an attachment and never as the question.
  return { intent: "ask.agent", data: {
    prompt: "Read the attached text, which a teammate shared with me. Say in a few lines what it is about and what I could do next.",
    attachments: [{ kind: "text", title: plain(name, 100), text: cutLines(whole, USE_MAX.agent) }], ...back,
  } };
}

/** The intent for one use of an organisation knowledge entry, or null when it looks like it holds a password or key. */
export function knowledgeRequestFor(
  use: "note" | "agent",
  entry: { path: string; title: string; text: string; url?: string | null; author?: string | null; updatedAt: number },
  now = Date.now(),
): Given<"create.note"> | Given<"ask.agent"> | null {
  const name = plain(entry.title, TITLE_CHARS) || "Knowledge entry";
  const body = entry.url && !entry.text.includes(entry.url) ? `${entry.url}\n\n${entry.text}`.trim() : entry.text.trim();
  if ([entry.title, body, entry.url ?? ""].some(holdsSecret)) return null;
  const by = entry.author ? plain(entry.author, 80) : "";
  const day = dayOf(entry.updatedAt, now);
  const from = `From “${plain(entry.title, 160) || "Knowledge entry"}” in Knowledge${by ? `, by ${by}` : ""}${day ? ` (${day})` : ""}`;
  const whole = `${from}\n\n${body}`.trim();
  const back = entry.path ? { back: { view: "main", params: { section: "knowledge", entry: entry.path } } } : {};
  if (use === "note") {
    return { intent: "create.note", data: { title: head(name, TITLE_BYTES), text: cutLines(whole, USE_MAX.note), ...back } };
  }
  return {
    intent: "ask.agent",
    data: {
      prompt: "Read the attached knowledge entry from our organisation. Summarise the key points and suggest how I can apply or adapt it.",
      attachments: [{ kind: "text", title: plain(name, 100), text: cutLines(whole, USE_MAX.agent) }],
      ...back,
    },
  };
}

/**
 * "Add to a task…": Board asks which task, and keeps a link there that opens this item again. Only its title and id go. Null when
 * the title seems to hold a password or a key, or when there is no way back to link to.
 */
export function linkFor(snap: Pick<Snapshot, "id" | "title">): TaskLink | null {
  const back = wayBack(snap.id);
  return back && !holdsSecret(snap.title) ? taskLink(plain(snap.title, TITLE_CHARS) || "Shared item", back) : null;
}

// ---------------------------------------------------------------- where it goes

/** A pane that shows another workspace than the one in front (the shell's otherWorkspaceModel.ts) hosts its app under this id. */
const OTHER_PANE = "~other";

/**
 * Whether another app can be given this at all. Mini hands things over in the workspace in front, so from a pane that shows
 * another workspace the task or note would land in the wrong one, perhaps another organisation's. Returns why not, or nothing.
 */
export function heldBack(instance: string | undefined): string | undefined {
  return instance?.endsWith(OTHER_PANE) ? "To use this in another app, open its workspace first." : undefined;
}

type Placed = Pick<Snapshot, "orgId">;
type Reader = { account: string; org: Pick<MeOrg, "id" | "role" | "workspaces"> };
/** The workspace, and the project, in front, where they belong to the item's own organisation and this account. */
function inFront(snap: Placed, at: Context | undefined, s: Reader) {
  const org = bare(s.org.id);
  if (!at || at.account !== s.account || (at.org && bare(at.org) !== org) || (snap.orgId && bare(snap.orgId) !== org)) return undefined;
  const workspace = s.org.workspaces.find((w) => bare(w.id) === bare(at.workspace));
  const inProject = bare(at.project), project = workspace?.projects.find((p) => bare(p.id) === inProject);
  return workspace && (project || !inProject) ? { workspace, project } : undefined;
}

/**
 * Whether a link to the item can go on a task of the board in front. Board shows such a link to this person alone, so any board of
 * the organisation will do, one they may only read too. From another organisation or account it would open nothing.
 */
export const mayLinkTask = (snap: Placed & Pick<Snapshot, "id">, at: Context | undefined, s: Reader): boolean => !!wayBack(snap.id) && !!inFront(snap, at, s);

export type TaskPlace = { board: string; /** People who could not open the shared item see that board. */ wider: boolean } | { why: string };

/**
 * The board a task would land on. `create.task` names none: Board adds it to the project in front, else to the workspace. So it is
 * offered only where that board is the item's own, and what is shared with everyone may go on any board of the organisation.
 */
export function taskPlace(snap: Pick<Snapshot, "orgId" | "workspaceId" | "projectId"> & { visibility?: unknown }, at: Context | undefined, s: Reader): TaskPlace {
  const front = inFront(snap, at, s);
  if (!front) return { why: "To add it as a task, open a workspace of this organisation first." };
  const { workspace, project } = front, inProject = bare(project?.id);
  const owner = bare(snap.projectId), shareWorkspace = bare(snap.workspaceId);
  if (owner && owner !== inProject) {
    const name = s.org.workspaces.flatMap((w) => w.projects).find((p) => bare(p.id) === owner)?.name;
    return { why: `To add it as a task, open ${name ? `the project ${plain(name, 60)}` : "its project"} first.` };
  }
  if (!owner && shareWorkspace && shareWorkspace !== bare(workspace.id)) {
    const name = s.org.workspaces.find((w) => bare(w.id) === shareWorkspace)?.name;
    return { why: `To add it as a task, open ${name ? `the workspace ${plain(name, 60)}` : "its workspace"} first.` };
  }
  const board = plain((project ?? workspace).name, 60);
  const manages = s.org.role === "owner" || s.org.role === "admin" || workspace.role === "admin" || project?.role === "manager";
  if (s.org.role === "guest" || (!manages && (workspace.role === "viewer" || project?.role === "viewer"))) return { why: `You can read the ${board} board, but not add to it.` };
  // A project can hold people who are not in its workspace, and anything but "org" was shared with fewer than the organisation.
  const few = typeof snap.visibility === "string" && snap.visibility !== "org";
  return { board, wider: few || (!owner && !!shareWorkspace && !!project) };
}

// ---------------------------------------------------------------- what happened

/** A use of a shared item, or a project's date going to Schedule (projectDates.ts). */
type Sent = Use | "event";
const NONE: Record<Sent, string> = {
  task: "No app here can take this. Install Board to add tasks.",
  note: "No app here can take this. Install Notes to keep it.",
  agent: "No app here can take this. Install Agent to ask about it.",
  event: "No app here can take this. Install Schedule to add dates.",
};
const UNSURE: Record<Sent, string> = {
  // Board can fail after it added the task, so "not added" would invite a second one.
  task: "Mini could not confirm that the task was added. Look at the board before you try again.",
  note: "Mini could not confirm that the note was saved. Look in Notes before you try again.",
  agent: "The Agent could not be opened. Try again.",
  event: "Schedule could not be opened. Try again.",
};
export const SECRET_WORDS = "This looks like it holds a password or a key, so it was not handed on. You can copy it and leave that part out.";

/** What came of a press, in words. `sent` is missing when Mini gave no answer. `bad`: the person may have something to do. */
export function usedWords(use: Sent, sent: Pick<IntentResult, "ok" | "status" | "handler"> | undefined, board?: string): { text: string; bad?: boolean } {
  if (sent?.ok) {
    // Another app than Board, Notes or the Agent may have been picked, and it is not named by what it is not.
    if (sent.status === "opened" && use === "event" && sent.handler?.startsWith("dev.mini.schedule/")) return { text: "Opened in Schedule. Nothing is saved until you create the event." };
    if (sent.status === "opened") return { text: use === "agent" && sent.handler?.startsWith("dev.mini.agent/") ? "Opened in the Agent. Nothing is asked until you send it." : "Opened in the app you chose." };
    if (use === "task" && sent.handler?.startsWith("dev.mini.teamboard/")) return { text: board ? `Added to the ${board} board.` : "Added to the board." };
    if (use === "note" && sent.handler?.startsWith("dev.mini.notes/")) return { text: "Saved to Notes." };
    return { text: "Sent to the app you chose." };
  }
  switch (sent?.status) {
    case "pending": return { text: "This is waiting for your approval in Requests." };
    case "denied": return { text: "This was not allowed, so nothing was sent.", bad: true };
    case "cancelled": return { text: "You chose no app, so nothing was sent." };
    case "none": return { text: NONE[use], bad: true };
    default: return { text: UNSURE[use], bad: true };
  }
}

/** The same for "Add to a task…". Nothing to say when the person closed the choice of apps, or when Mini has said that no app takes it. */
export function linkedWords(sent: Pick<IntentResult, "ok" | "status" | "handler"> | undefined): { text: string; bad?: boolean } | undefined {
  if (sent?.status === "cancelled" || sent?.status === "none") return undefined;
  if (sent?.ok) return { text: sent.handler?.startsWith("dev.mini.teamboard/") ? "Choose the task in Board." : "Opened in the app you chose." };
  return sent?.status === "pending" || sent?.status === "denied" ? usedWords("task", sent) : { text: "Board could not be opened. Try again.", bad: true };
}
