// A check-in being written is kept until it is posted: close Check-ins, restart Mini or go to another project, and the words are
// back in their boxes. Kept in this app's own storage on this device, one draft for each workspace, project and signed-in
// person, never sent anywhere: someone else who signs in on this computer does not see it. A posted or emptied check-in leaves nothing behind.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { readAsking, type Asking } from "./askHelp";
import { readSayings, type Saying } from "./goals";
import type { Context, Draft, Health } from "./core";
import { answersText, readAnswers, saysSomething, type Answer } from "./questions";
import { key } from "./service";

/** `answers`: what was written under the project's own questions (questions.ts), when there is any. `asking`: whom to ask about its blockers once it is posted (askHelp.ts). `goals`: what is said of goals with it (goals.ts). */
export type Words = Pick<Draft, "done" | "next" | "blockers"> & { answers?: Answer[]; asking?: Asking[]; goals?: Saying[] };
export interface KeptDraft extends Words { health: Health; at: number }
export interface DraftKv {
  get<T>(key: string, expectedWorkspace?: string): Promise<T | null | undefined>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<unknown>;
  delete(key: string, expectedWorkspace?: string): Promise<unknown>;
}

/** How long typing rests before the draft is written. */
export const KEEP_AFTER_MS = 600;
/** `owner`: who is signed in to a shared project; "" in a workspace that is the person's own. */
export const draftKey = (c: Context, owner = "") => key(c, owner ? `draft:${encodeURIComponent(owner)}` : "draft");
export const blank = (d: Words) => !d.done.trim() && !d.next.trim() && !d.blockers.trim() && !d.answers?.some(saysSomething);

/** A stored value as a draft, or null when it is not one or holds no words. */
export function readDraft(v: unknown): KeptDraft | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  if (typeof d.done !== "string" || typeof d.next !== "string" || typeof d.blockers !== "string") return null;
  const answers = readAnswers(d.answers), asking = readAsking(d.asking), goals = readSayings(d.goals);
  const draft: KeptDraft = {
    done: d.done, next: d.next, blockers: d.blockers,
    health: d.health === "at_risk" || d.health === "off_track" ? d.health : "on_track",
    at: typeof d.at === "number" && Number.isFinite(d.at) ? d.at : 0, ...(answers.length ? { answers } : {}), ...(asking.length ? { asking } : {}), ...(goals.length ? { goals } : {}),
  };
  return blank(draft) ? null : draft;
}

/** Something is stored, and it is neither a draft nor an empty form: a newer Check-ins wrote it, or it is damaged. */
const isUnread = (v: unknown): boolean => {
  if (v === null || v === undefined) return false;
  const d = v as Record<string, unknown>;
  return !readDraft(v) && ![d.done, d.next, d.blockers].every((x) => typeof x === "string");
};

/** What a draft holds, to tell a change from a redraw. An empty form is no draft. */
const textOf = (d: Words, health: Health) => blank(d) ? null : JSON.stringify([d.done, d.next, d.blockers, health, answersText(d.answers), ...(d.asking?.length ? [d.asking] : []), ...(d.goals?.length ? [d.goals] : [])]);

/**
 * Keeps the check-in form. `restore` puts a kept draft back and says whether it did: words typed before the read came back win,
 * and are kept instead. `from` is when the draft put back in the form was written, until it is posted, emptied or let go.
 * `unread` is there while a draft is stored that cannot be read: nothing is written over it until the person lets it go with this.
 */
export function useKeptDraft(o: { ctx: Context; /** Null until it is known whose draft it is: nothing is read or written before that. */ owner: string | null; kv: DraftKv | undefined; form: Words; health: Health; restore: (draft: KeptDraft) => boolean;
  /** Told each time a stored value of this app may have changed, by this window or another one. */ heard?: (look: (key?: string) => void) => () => void;
  /** Puts what another window kept in the form, or empties it for null: posted or let go there. False while it cannot. */ follow?: (draft: KeptDraft | null) => boolean }): { from: number | null; unread: (() => Promise<void>) | null; /** What was kept here is back in the form, or there was none: only then may something else write in it. */ settled: boolean } {
  const { ctx, form, health } = o;
  const kv = o.owner === null ? undefined : o.kv, at = o.owner === null ? "" : draftKey(ctx, o.owner), workspace = ctx.workspace;
  const [from, setFrom] = useState<number | null>(null);
  const [unread, setUnread] = useState("");
  const restore = useRef(o.restore);
  restore.current = o.restore;
  /** The key whose stored draft has been read, and what it holds. Nothing is written over one that has not been read. */
  const [read, setRead] = useState(""), [tried, setTried] = useState("");
  const stored = useRef<string | null>(null);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; write: () => void } | null>(null);
  const drop = () => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null; };
  const flush = useCallback(() => { const p = pending.current; drop(); p?.write(); }, []);

  useEffect(() => {
    setFrom(null); setUnread("");
    if (!kv) return;
    let live = true;
    void kv.get<unknown>(at, workspace).then((value) => {
      if (!live) return;
      if (isUnread(value)) { setUnread(at); return; }
      const draft = readDraft(value);
      stored.current = draft && textOf(draft, draft.health);
      if (draft && restore.current(draft)) setFrom(draft.at);
      setRead(at); setTried(at);
    }, () => { if (live) setTried(at); /* unreadable: the form works as before, and nothing is written over what could not be read */ });
    // Another project, or the view going away: what was typed a moment ago is written first, under its own project.
    return () => { live = false; flush(); };
  }, [kv, at, workspace, flush]);

  const text = textOf(form, health);
  // Two windows have one draft. A form that holds just what was kept follows the other window, so that a check-in posted there does
  // not wait here to be posted twice, and nothing typed there is written over by an older form. Words of its own stay, and are kept next.
  const latest = useRef({ text, heard: o.heard, follow: o.follow }), writes = useRef(0);
  latest.current = { text, heard: o.heard, follow: o.follow };
  useEffect(() => {
    if (!kv || read !== at) return;
    let live = true;
    const off = latest.current.heard?.((changed) => {
      if (changed !== undefined && changed !== at) return;
      const before = writes.current;
      void kv.get<unknown>(at, workspace).then((value) => {
        // A write of this window's went out meanwhile: what was read is older, and that write is heard of as well.
        if (!live || before !== writes.current || isUnread(value)) return;
        const draft = readDraft(value), there = draft && textOf(draft, draft.health), was = stored.current;
        if (there === was) return;
        if (latest.current.text !== was) { stored.current = there; return; }
        stored.current = there;
        if (!latest.current.follow?.(draft)) stored.current = was;
      }, () => { /* the next change is heard of again */ });
    });
    return () => { live = false; off?.(); };
  }, [kv, at, workspace, read]);
  useEffect(() => { if (text === null) setFrom(null); }, [text]);
  useEffect(() => {
    if (!kv || read !== at) return;
    drop();
    if (text === stored.current) return;
    const write = () => {
      const before = stored.current;
      stored.current = text;
      writes.current++;
      const done = text === null ? kv.delete(at, workspace) : kv.set(at, { done: form.done, next: form.next, blockers: form.blockers, health, at: Date.now(), ...(form.answers?.some(saysSomething) ? { answers: form.answers } : {}), ...(form.asking?.length ? { asking: form.asking } : {}), ...(form.goals?.length ? { goals: form.goals } : {}) } satisfies KeptDraft, workspace);
      // Not kept this time: the next change tries again.
      void done.catch(() => { if (stored.current === text) stored.current = before; });
    };
    // A posted or emptied check-in is cleared away at once, so it cannot come back.
    if (text === null) write();
    else pending.current = { write, timer: setTimeout(flush, KEEP_AFTER_MS) };
  }, [kv, at, workspace, read, text]);

  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", flush); };
  }, [flush]);
  const letGo = async () => { if (!kv) return; await kv.delete(at, workspace); stored.current = null; setUnread(""); setRead(at); };
  return { from, unread: unread && unread === at ? letGo : null, settled: !o.kv || (!!at && tried === at) };
}

/** Said over the boxes while a kept draft cannot be read. */
export const UNREAD = "What you wrote here before could not be read. Nothing was changed, and it is still there, but what you write now is not kept if you close Check-ins.";
