// Stream reads and writes the workspace's notes through the Notes app's own actions, the same path the Agent's UI uses for
// any other app's action (`mini.invoke`, see platform/ui.ts). Every outcome comes back as a value with plain words, so the
// view can say what happened instead of breaking: Notes missing, a request waiting for the person, a call denied.
import type { Mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import { entriesFrom, NOTES_LIST_LIMIT, STREAM_APP, toEntry, type StreamEntry } from "../../core/stream/entries";

export type StreamMini = Pick<Mini, "invoke" | "request" | "context">;

export type Outcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "missing" }
  | { kind: "denied" }
  | { kind: "failed" };

const WAIT_SLICE_MS = 25_000;
/** How long one call waits for the person to answer Mini's request before giving up for now. */
const WAIT_LIMIT_MS = 10 * 60_000;

const codeOf = (e: unknown): string | undefined => (e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : undefined);
/** Notes is not installed (or not in this workspace): the host has no app that provides the action. */
const notInstalled = (code: string | undefined) => code === "not_found";
const refused = (code: string | undefined) => code === "forbidden" || code === "denied_by_rule" || code === "request_denied" || code === "request_expired" || code === "capability_not_granted" || code === "capability_not_declared";

/**
 * Invoke an action and, when Mini asks the person first, wait for their answer without asking twice: one request is
 * followed until it is decided (as `mini.invokeOrWait` does), and `onWaiting` lets the view say so meanwhile.
 */
export async function invokeAction(mini: StreamMini, action: string, input: unknown, o: { onWaiting?: () => void; signal?: AbortSignal } = {}): Promise<Outcome<unknown>> {
  try {
    let res = await mini.invoke(action, input, { waitMs: 0 });
    const deadline = Date.now() + WAIT_LIMIT_MS;
    while (res.status === "pending") {
      o.onWaiting?.();
      if (o.signal?.aborted || Date.now() > deadline) return { kind: "failed" };
      const req = await mini.request<{ status: string; detail?: { context?: Context } }>("GET", `/api/v1/requests/${encodeURIComponent(res.request)}/wait?timeoutMs=${WAIT_SLICE_MS}`);
      if (req.status === "pending") continue;
      if (req.status === "denied" || req.status === "expired") return { kind: "denied" };
      // Allowed: the host records the context it was allowed in; the call goes again in that context.
      const context = req.detail?.context;
      res = await mini.invoke(action, input, { waitMs: 0, ...(context ? { context } : {}) });
    }
    if (res.status === "ok") return { kind: "ok", value: res.output };
    if (notInstalled(res.error?.code)) return { kind: "missing" };
    return refused(res.error?.code) ? { kind: "denied" } : { kind: "failed" };
  } catch (e) {
    const code = codeOf(e);
    if (notInstalled(code)) return { kind: "missing" };
    if (refused(code)) return { kind: "denied" };
    return { kind: "failed" };
  }
}

export interface Loaded {
  entries: StreamEntry[];
  /** The read hit `notes.list.v1`'s limit: older notes beyond it are not in the stream. */
  capped: boolean;
}

/** Every note in the workspace (up to the action's limit) as stream entries, oldest first. */
export async function loadEntries(mini: StreamMini, o: { onWaiting?: () => void; signal?: AbortSignal } = {}): Promise<Outcome<Loaded>> {
  const r = await invokeAction(mini, "notes.list.v1", { limit: NOTES_LIST_LIMIT }, o);
  if (r.kind !== "ok") return r;
  const raw = r.value && typeof r.value === "object" && Array.isArray((r.value as { notes?: unknown }).notes) ? (r.value as { notes: unknown[] }).notes : null;
  if (!raw) return { kind: "failed" };
  return { kind: "ok", value: { entries: entriesFrom(r.value), capped: raw.length >= NOTES_LIST_LIMIT } };
}

/**
 * Add one entry: a new note in Notes, marked as sent from the Agent. The new entry, or null when Notes did not return it.
 * Straight to `notes.create.v1`, not through Notes' "Save to Notes" sheet: the person wrote this entry in Stream's own box (a view
 * of their notes) and pressed Post, so there is nothing from elsewhere to choose from or cite, and Mini still asks first when its
 * rules say so (`invokeAction`). Companions never write here: they are made with Notes reads only.
 */
export async function postEntry(mini: StreamMini, text: string, o: { onWaiting?: () => void; signal?: AbortSignal } = {}): Promise<Outcome<StreamEntry | null>> {
  const workspace = mini.context?.workspace;
  const r = await invokeAction(mini, "notes.create.v1", { text, app: STREAM_APP, ...(workspace ? { expectedWorkspace: workspace } : {}) }, o);
  if (r.kind !== "ok") return r;
  const note = r.value && typeof r.value === "object" ? (r.value as { note?: unknown }).note : undefined;
  return { kind: "ok", value: toEntry(note) };
}

/** What the view says about a read that did not work. */
export function loadWords(kind: "missing" | "denied" | "failed" | "waiting"): string {
  switch (kind) {
    case "missing": return "Stream shows your notes, and Notes is not installed here. Install Notes to start your stream.";
    case "denied": return "Mini did not let the Agent read your notes, so there is nothing to show.";
    case "waiting": return "Mini is asking whether the Agent may read your notes. Answer that request to see your stream.";
    default: return "Your notes could not be read just now. Stream will try again soon.";
  }
}

/** What the composer says about a post that did not work. Your text stays in the box either way. */
export function postWords(kind: "missing" | "denied" | "failed" | "waiting"): string {
  switch (kind) {
    case "missing": return "Notes is not installed here, so this could not be saved. Your text is still in the box.";
    case "denied": return "Mini did not let the Agent add this to Notes. Your text is still in the box.";
    case "waiting": return "Mini is asking whether the Agent may add this to Notes.";
    default: return "This could not be saved just now. Your text is still in the box, so you can try again.";
  }
}
