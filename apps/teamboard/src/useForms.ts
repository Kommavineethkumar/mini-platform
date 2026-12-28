// A board's request forms, live (forms.ts): the room with the forms and the one that says which task came from which form. Forms are
// changed with a connection only, so nobody is told that one is saved while it waits on their device.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { mini, type CollabRoom } from "@mini/sdk";
import { bare, type Ctx } from "./core";
import {
  FORMS_FULL, FORMS_LOOK_ONLY, FORMS_OFFLINE, FORMS_ROOM, FORM_CHANGED, FORM_FAILED, FORM_GONE, MAX_FORMS, NO_REFUSALS, NO_REQUESTS, REFUSED_KEPT_MS, REQUESTS_ROOM,
  askedProblem, formOf, formProblem, newFormId, readForms, refusalKey, refusalOf, refusalsByTask, requestKey, requestOf, requestsByTask, sameForm,
  type FormDraft, type FormEntry, type Named, type Refusal, type Refusals, type RequestForm, type RequestsByTask, type StoredRequest,
} from "./forms";
import { atOnce } from "./roomNow";
import type { TakeBack } from "./useSavedViews";
import { useTakeBack } from "./useTakeBack";
import { useTidyWork } from "./useTidyWork";

/** What a form may name on this board. */
export interface FormPlace { columns: readonly Named[]; people: readonly Named[] }
export interface FormStore {
  list: readonly RequestForm[];
  /** The forms were read. */
  known: boolean;
  /** This person may make, change and remove forms here. */
  mayWrite: boolean;
  /** Which form a task came from, and who asked. */
  requests: RequestsByTask;
  /** `requests` was read: a task that is not in it was not asked for with a form. */
  asksKnown: boolean;
  /** Why the team did not take a request on, by the task it was. */
  refusals: Refusals;
  /** Each gives null when nothing was changed; the person was told why. */
  add(d: FormDraft, at: FormPlace): Promise<RequestForm | null>;
  /** `was`: the form as this person opened it. A change somebody made since is not written over; that it was stopped or opened again is kept. */
  change(was: RequestForm, d: FormDraft, at: FormPlace): Promise<RequestForm | null>;
  shut(was: RequestForm, shut: boolean): Promise<TakeBack | null>;
  remove(was: RequestForm): Promise<TakeBack | null>;
  /** Says what was done, with an Undo that works for as long as the message stays, whatever is closed meanwhile. */
  told(text: string, back: TakeBack): void;
  /** This person's request became this task. False when that could not be kept: the task is there all the same. */
  asked(task: string, form: Named): Promise<boolean>;
  /** `asked` can be kept now. */
  mayAsk: boolean;
  /** This request goes off the board and is not done: whoever asked reads why. False when that could not be kept. */
  turnDown(task: { id: string; title: string }, why: string): Promise<boolean>;
  /** The task is back on the board. */
  takenBack(task: string): void;
  forget(task: string): void;
}

/** Why a change was not made, in words. */
class No { constructor(readonly why: string) {} }
const codeOf = (e: unknown): unknown => (e as { collabCode?: unknown } | null)?.collabCode;

/** One room of the board on screen, for as long as it is that board. */
function useBoardRoom<T>(name: string, validate: (id: string, value: unknown) => string | null, on: boolean, ctx: Ctx): CollabRoom<T, never> | null {
  const [room, setRoom] = useState<CollabRoom<T, never> | null>(null);
  useEffect(() => {
    const collab = mini.collab;
    if (!on || !collab) return;
    let turn = 0, mine: CollabRoom<T, never> | null = null;
    const leave = () => { mine?.close(); mine = null; setRoom(null); };
    const open = async () => {
      const now = ++turn;
      try {
        const r = await collab.room<T, never>(name, { presenceMs: 0, validate }), { scope } = r;
        // Opened for another place than the board on screen: neither read nor written.
        if (now !== turn || scope.kind === "personal" || bare(scope.workspaceId) !== bare(ctx.workspace) || bare(scope.projectId ?? "") !== bare(ctx.project ?? "")) { r.close(); return; }
        mine = r;
        setRoom(r);
      } catch { /* the board works without its forms */ }
    };
    const off = collab.onScope(() => { leave(); void open(); });
    void open();
    return () => { turn++; off(); leave(); };
  }, [on, ctx.account, ctx.workspace, ctx.project]);
  return room;
}

export function useForms({ on, ctx, meId, canWrite, tasks, isGone }: {
  /** A team board that has loaded. */
  on: boolean; ctx: Ctx; meId: string; canWrite: boolean; tasks: readonly { id: string }[]; isGone: (task: string) => Promise<boolean>;
}): FormStore {
  const room = useBoardRoom<FormEntry>(FORMS_ROOM, formProblem, on, ctx), asks = useBoardRoom<StoredRequest | Refusal>(REQUESTS_ROOM, askedProblem, on, ctx);
  const rs = useCollabRoom<FormEntry, never>(room), qs = useCollabRoom<StoredRequest | Refusal, never>(asks);
  const known = !!room && (rs.status === "live" || rs.status === "offline");
  const list = useMemo(() => (known ? readForms(rs.entries) : []), [known, rs.entries]);
  const requests = useMemo(() => (asks ? requestsByTask(qs.entries) : NO_REQUESTS), [asks, qs.entries]), refusals = useMemo(() => (asks ? refusalsByTask(qs.entries) : NO_REFUSALS), [asks, qs.entries]);
  const live = useRef({ room, asks, meId, requests, refusals }); live.current = { room, asks, meId, requests, refusals };
  const acts = useRef<Pick<FormStore, "add" | "change" | "shut" | "remove">>();
  acts.current ??= (() => {
    /** One change on what the room holds this moment; null, with the reason said, when it was not made. */
    const write = async <T extends true | object>(what: (r: CollabRoom<FormEntry, never>) => Promise<T | No>): Promise<T | null> => {
      const r = live.current.room;
      if (r?.status === "live" && r.readOnly) { mini.ui.toastError(FORMS_LOOK_ONLY); return null; }
      if (!r || r.readOnly || r.status !== "live") { mini.ui.toastError(FORMS_OFFLINE); return null; }
      try {
        const out = await what(r);
        if (!(out instanceof No)) return out;
        mini.ui.toastError(out.why);
      } catch (e) { const code = codeOf(e); mini.ui.toastError(code === "collab_conflict" ? FORM_CHANGED : code === "collab_offline" ? FORMS_OFFLINE : FORM_FAILED); }
      return null;
    };
    const by = (r: CollabRoom<FormEntry, never>): Named => ({ id: (r.scope.self?.id ?? live.current.meId).slice(0, 200) || "me", name: (r.scope.self?.name ?? "").slice(0, 120) });
    /** Put a new entry in, or none: one that could not be sent does not wait here to turn up later. */
    const put = async (r: CollabRoom<FormEntry, never>, id: string, value: FormEntry): Promise<true | No> => {
      if (readForms(r.entries()).length >= MAX_FORMS) return new No(FORMS_FULL);
      if (!(await r.update(id, value, { ifSeq: 0 })).pending) return true;
      await r.remove(id).catch(() => {});
      return new No(FORMS_OFFLINE);
    };
    /** Write over the form that is still `as` it was, and over nothing newer. */
    const over = (id: string, as: (now: FormEntry) => boolean, make: (r: CollabRoom<FormEntry, never>, now: FormEntry) => FormEntry) => write<RequestForm>(async (r) => {
      for (let again = false; ; again = true) {
        const now = r.get(id);
        if (!now) return new No(FORM_GONE);
        if (!as(now.value)) return new No(FORM_CHANGED);
        const value = make(r, now.value);
        try { await atOnce(r, { op: "set", id, value, ifSeq: now.seq }, () => live.current.room === r); return { ...value, id }; }
        // A teammate was first. What they changed is here now, and it may leave these words as they were.
        catch (e) { if (again || !["collab_conflict", "collab_invalid"].includes(String(codeOf(e)))) throw e; }
      }
    });
    const later = (at: number): number => Math.max(Date.now(), at + 1);
    const setShut = (id: string, at: number, shut: boolean) => over(id, (f) => f.at === at, (_, { shut: __, ...now }) => ({ ...now, ...(shut ? { shut: true as const } : {}), at: later(at) }));
    return {
      add: (d, at) => write<RequestForm>(async (r) => {
        const id = newFormId(), value = formOf(d, { ...at, by: by(r), at: Date.now() }), done = await put(r, id, value);
        return done === true ? { ...value, id } : done;
      }),
      change: (was, d, at) => over(was.id, (f) => f.at === was.at || sameForm(f, was), (r, now) => formOf(d, { ...at, was: now, by: by(r), at: later(now.at) })),
      shut: async (was, shut) => { const now = await setShut(was.id, was.at, shut); return now && (async () => !!(await setShut(was.id, now.at, !shut))); },
      remove: (form) => write<TakeBack>(async (r) => {
        const seen = r.get(form.id), was = seen?.value;
        if (!was) return new No(FORM_GONE);
        if (was.at !== form.at) return new No(FORM_CHANGED);
        await atOnce(r, { op: "del", id: form.id, ifSeq: seen.seq }, () => live.current.room === r);
        return async () => (await write<true>(async (to) => (to.scope.key !== r.scope.key || to.get(form.id) ? true : put(to, form.id, was)))) === true;
      }),
    };
  })();
  const asked = useCallback(async (task: string, form: Named) => {
    const r = live.current.asks, entry = requestOf(task, live.current.meId, form, Date.now());
    if (!r || r.readOnly || !entry) return false;
    return r.update(requestKey(task), entry).then(() => true, () => false);
  }, []);
  const turnDown = useCallback(async (task: { id: string; title: string }, why: string) => {
    const r = live.current.asks;
    if (!r || r.readOnly) return false;
    return r.update(refusalKey(task.id), refusalOf(task, why, { id: live.current.meId, name: r.scope.self?.name ?? "" }, Date.now())).then(() => true, () => false);
  }, []);
  const takenBack = useCallback((task: string) => {
    const r = live.current.asks;
    if (r && !r.readOnly && live.current.refusals.has(task)) void r.remove(refusalKey(task)).catch(() => {});
  }, []);
  const forget = useCallback((task: string) => {
    const r = live.current.asks;
    takenBack(task);
    if (r && !r.readOnly && live.current.requests.has(task)) void r.remove(requestKey(task)).catch(() => {});
  }, []);
  const told = useTakeBack();
  const mayWrite = canWrite && known && !rs.readOnly;
  // Why a request was turned down can be read for a month; a day of that is what the tidying waits by itself.
  const links = useMemo(() => {
    const out = new Map<string, { at: number }[]>([...requests].map(([task, r]) => [task, [r]]));
    for (const [task, no] of refusals) out.set(task, [...(out.get(task) ?? []), { at: no.at + REFUSED_KEPT_MS - 86_400_000 }]);
    return out;
  }, [requests, refusals]);
  useTidyWork({ on: mayWrite && links.size > 0, tasks, isGone, forget, read: () => { const r = live.current.asks; return r && { links, same: () => live.current.asks === r }; } });
  return { list, known, mayWrite, mayAsk: !!asks && !qs.readOnly, asksKnown: !!asks && (qs.status === "live" || qs.status === "offline"), requests, refusals, ...acts.current, told, asked, turnDown, takenBack, forget };
}
