// Labs: Time left, and a time to run it later. App.tsx calls `useRunTime` once and places what it returns.
//
// 1. How long a command takes is learned from its own runs (usual.ts), and the status pill says about how much is left.
// 2. "Plan the last command…" puts it on the person's own Schedule at an open time (plan.ts, PlanDialogs.tsx). A press on that event
//    opens Terminal in the folder with the command at the prompt. Nothing here ever runs one.
//
// Off, nothing is loaded, read or kept, and there is no row. All of it is for the person: no action does any of this for an agent.
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { elapsed, type CmdRun } from "../cmdStatus";
import type { LiveSession } from "../live";
import type { TerminalAsk } from "../openTerminal";
import type { SessionView } from "../sessions";
import type { TermSettings } from "../settings";
import { withUnread } from "../unread";
import type { Draft } from "./PlanDialogs";
import type { OnSchedule, Plan } from "./plan";
import type { Book, Usual } from "./usual";

type Code = typeof import("./usual") & typeof import("./plan") & Pick<typeof import("./left"), "LeftFace">;
type Dialogs = typeof import("./PlanDialogs");

export interface RunTimeDeps {
  settings(): TermSettings;
  activeId: string | null;
  live(id: string): LiveSession | undefined;
  view(id: string): SessionView | undefined;
  folder(id: string): string;
  /** Open a tab with a command at its prompt, the way another app's "Open in Terminal" does (openTerminal.ts). */
  open(ask: Promise<TerminalAsk | null>): void;
  /** The keyboard goes back to the terminal. */
  focus(): void;
}

export interface RunTime {
  /** Settings may have changed. */
  refresh(): void;
  /** What the view was opened with changed: it may be a press on a planned command's event. */
  take(params: unknown): void;
  /** A command of session `id` starts, gets input, or has ended. */
  started(id: string): void;
  typed(id: string, data: string): void;
  ended(id: string): void;
  /** What the pill of the session in front says beyond the clock: its words in place of the plain ones, and more for its tooltip. */
  pill(run: CmdRun, now: number, short: boolean): { face: JSX.Element | null; tip: string } | null;
  /** The rows of More, or null when there are none. */
  rows(close: () => void): JSX.Element | null;
  dialog: JSX.Element | null;
}

/** An event was pressed in Schedule: its plan, and when. A window that comes back brings the same press again, long after. */
const PRESS_LASTS_MS = 2 * 60_000;
function pressOf(params: unknown): { task: string; at: number } | null {
  const { task, at } = (params && typeof params === "object" ? params : {}) as { task?: unknown; at?: unknown };
  return typeof task === "string" && typeof at === "number" && Math.abs(Date.now() - at) <= PRESS_LASTS_MS ? { task, at } : null;
}

const NAME = "“Time left, and a time to run it later”";
const UNREAD = "Mini couldn't read your planned commands. Try again.";
const UNSAVED = "Could not save the plan, so nothing was added to your Schedule. Try again.";
const NOT_ADDED = "Schedule did not add it. Try again.";
const said = (x: unknown): string => (typeof x === "string" ? x.slice(0, 200) : "");
const newSalt = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

export function useRunTime(d: RunTimeDeps): RunTime {
  const [on, setOn] = useState(() => d.settings().labsRunTime);
  const [code, setCode] = useState<Code | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  /** Schedule is here and can do all of it. */
  const [can, setCan] = useState(false);
  const [open, setOpen] = useState<{ kind: "plan"; command: string; cwd: string } | { kind: "list"; on: OnSchedule | null } | null>(null);
  const now = useRef(d);
  now.current = d;
  const dialogs = useRef<Dialogs | null>(null);
  const dead = useRef(false);
  const going = () => !dead.current && now.current.settings().labsRunTime;

  const loading = useRef<Promise<Code> | null>(null);
  const load = (): Promise<Code> => {
    loading.current ??= Promise.all([import("./usual"), import("./plan"), import("./left")]).then(([u, p, l]) => ({ ...u, ...p, LeftFace: l.LeftFace }));
    loading.current.catch(() => { loading.current = null; });
    return loading.current;
  };

  // Every change starts from what is stored now, one at a time: another Terminal view keeps the same lists.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = <T,>(step: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(step);
    queue.current = run.catch(() => {});
    return run;
  };
  const changePlans = (next: (list: Plan[]) => Plan[]): Promise<void> => inTurn(async () => {
    const c = await load(), stored = await mini.kv.get<unknown>(c.PLANS_KEY), list = next(c.readPlans(stored));
    await mini.kv.set(c.PLANS_KEY, withUnread(list, stored, (row) => c.readPlans([row]).length > 0, "Your planned commands"));
    if (!dead.current) setPlans(list);
  });

  /** What is kept, and whether Schedule is here: when the lab goes on, and each time the view is back in sight. */
  const look = async () => {
    try {
      const c = await load();
      if (!going()) return;
      const [times, kept, listing] = await Promise.all([
        mini.kv.get<unknown>(c.USUAL_KEY), mini.kv.get<unknown>(c.PLANS_KEY), Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).catch(() => null),
      ]);
      if (!going()) return;
      setCode(c); setBook(c.readBook(times, newSalt)); setPlans(c.readPlans(kept)); setCan(c.canPlan(listing));
    } catch { /* nothing is known, so nothing is said or offered */ }
  };
  const lookNow = useRef(look);
  lookNow.current = look;
  const pressedNow = useRef<(action: unknown) => Promise<void>>(async () => {});
  useEffect(() => {
    if (!on) return;
    void lookNow.current();
    const offs = [
      mini.on("visibility", (visible) => { if (visible) void lookNow.current(); }),
      mini.on("command", (e) => { if (e.name === "toast.action") void pressedNow.current((e.args as { action?: unknown } | undefined)?.action); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [on]);

  const refresh = useCallback(() => {
    const next = now.current.settings().labsRunTime;
    setOn(next);
    if (!next) { setOpen(null); setBook(null); setPlans([]); setCan(false); }
  }, []);

  // ---- how long it takes
  /** The running command of each session, and whether its time was the person's too: they typed into it, or it took the whole screen. */
  const runs = useRef(new Map<string, { theirs: boolean; off(): void }>());
  const paces = useRef(new Map<string, { since: number; words: string }>());
  const started = (id: string) => {
    runs.current.get(id)?.off();
    const s = now.current.live(id);
    if (!going() || !s) return;
    const run = { theirs: false, off: () => {} };
    const sub = s.term.buffer.onBufferChange((b) => { if (b.type === "alternate") run.theirs = true; });
    run.off = () => sub.dispose();
    runs.current.set(id, run);
  };
  const typed = (id: string, data: string) => {
    const run = runs.current.get(id);
    // What starts with Escape is an arrow, or the terminal's own answer to the program.
    if (run && !data.startsWith("\x1b")) run.theirs = true;
  };
  const usualFor = (command: string, cwd: string): Usual | null => (code && book ? code.usualOf(book, code.keyOf(book.salt, command, cwd)) : null);
  const ended = (id: string) => {
    const run = runs.current.get(id);
    if (!run) return;
    run.off();
    runs.current.delete(id);
    paces.current.delete(id);
    const e = going() && !run.theirs ? now.current.live(id)?.last.entry : null;
    if (!e || e.running || e.exit !== 0 || !e.command || e.startedAt === null || e.endedAt === null || now.current.view(id)?.agent) return;
    const { command, cwd } = e, ms = e.endedAt - e.startedAt, usual = usualFor(command, cwd);
    if (code?.worthSaying(usual)) paces.current.set(id, { since: e.startedAt, words: code.paceWords(ms, usual) });
    void inTurn(async () => {
      const c = await load();
      if (ms < c.LEARN_FROM_MS) return;
      const kept = c.readBook(await mini.kv.get<unknown>(c.USUAL_KEY), newSalt);
      const next = c.withRun(kept, c.keyOf(kept.salt, command, cwd), ms);
      if (!going()) return;
      await mini.kv.set(c.USUAL_KEY, next);
      setBook(next);
    }).catch(() => {});
  };

  /** The clock ticks once a second; the hash is made once for each command. */
  const known = useRef<{ book: Book; command: string; cwd: string; usual: Usual | null } | null>(null);
  const pill = (run: CmdRun, at: number, short: boolean) => {
    const id = d.activeId;
    if (!on || !code || !book || !id) return null;
    const e = d.live(id)?.last.entry;
    if (!e?.command || e.startedAt === null) return null;
    if (run.took !== undefined) {
      const pace = paces.current.get(id);
      return pace?.words && Math.abs(pace.since - run.since) < 1000 ? { face: null, tip: pace.words } : null;
    }
    const k = known.current;
    if (!e.running || d.view(id)?.agent) return null;
    if (!k || k.book !== book || k.command !== e.command || k.cwd !== e.cwd) known.current = { book, command: e.command, cwd: e.cwd, usual: usualFor(e.command, e.cwd) };
    const usual = known.current?.usual ?? null;
    if (!code.worthSaying(usual)) return null;
    const gone = at - run.since;
    // A range is too long for a narrow bar: there the clock stays, and the tooltip has it.
    const face = short && usual.varies ? null : <code.LeftFace clock={`Running ${elapsed(gone)}`} elapsed={gone} usual={usual} short={short} />;
    return { face, tip: code.usualWords(usual) };
  };

  // ---- a time to run it later
  const show = (next: () => Promise<typeof open>) => {
    void (dialogs.current ? Promise.resolve(dialogs.current) : import("./PlanDialogs")).then(async (m) => {
      dialogs.current = m;
      const it = await next();
      if (going()) setOpen(it);
    }).catch(() => mini.ui.toastError("Could not open your plans. Try again."));
  };
  const close = () => { setOpen(null); now.current.focus(); };

  const takeBack = async (c: Code, p: Plan): Promise<{ removed: boolean; words: string }> => {
    if (!p.eventId || p.version === undefined) return { removed: false, words: "The event stays on your Schedule." };
    const r = await mini.invokeOrWait(c.UNDO_EVENT, { id: p.eventId, version: p.version }, { onPending: () => mini.ui.toast("Taking it off your Schedule waits for your approval in Mini") }).catch(() => null);
    const out = (r?.status === "ok" ? r.output ?? {} : {}) as { removed?: unknown; message?: unknown };
    return { removed: out.removed === true, words: said(out.message) || "Schedule did not answer, so the event may still be there." };
  };

  /** The plan the last message is about, for its two buttons. */
  const last = useRef<Plan | null>(null);
  const add = async (draft: Draft): Promise<string | null> => {
    const c = await load(), plan: Plan = { ...draft };
    // Kept first, so that there is never an event Terminal knows nothing about.
    try { await changePlans((l) => c.withPlan(l, plan)); } catch { return UNSAVED; }
    // Mini may ask the person first. The dialog goes then, and what came of it is said in a message: after Allow the SDK sends the same call once more.
    let failed = "", asked = false;
    const waits = () => { asked = true; close(); mini.ui.toast("Adding it to your Schedule waits for your approval in Mini"); };
    const r = await mini.invokeOrWait(c.ADD_EVENT, c.eventInput(plan), { onPending: waits }).catch((e: unknown) => { failed = e instanceof Error ? said(e.message) : ""; return null; });
    const out = (r?.status === "ok" ? r.output ?? {} : {}) as { id?: unknown; version?: unknown; message?: unknown; created?: unknown };
    if (typeof out.id !== "string") {
      await changePlans((l) => l.filter((x) => x.id !== plan.id)).catch(() => {});
      const no = r?.status === "denied" ? r.error : undefined;
      const why = no?.code === "request_denied" ? "The time was not added to your Schedule. You did not allow it." : no?.code === "request_expired" ? "The time was not added to your Schedule. The request was not answered in time." : said(no ? no.message : out.message) || failed || NOT_ADDED;
      if (!asked) return why;
      mini.ui.toastError(why);
      return null;
    }
    // `created` false with an id is a second try after a lost answer: the event is there.
    const kept: Plan = { ...plan, eventId: out.id, ...(typeof out.version === "number" ? { version: out.version } : {}) };
    await changePlans((l) => l.map((x) => (x.id === plan.id ? kept : x))).catch(() => {});
    last.current = kept;
    if (!asked) close();
    const more = out.created === true ? said(out.message).replace(/^Added\. /, "") : "";
    mini.ui.toast(`${c.plannedWords(plan.start, Date.now())}${more ? `. ${more}` : ""}`, "Show", kept.version === undefined ? undefined : "Undo");
    return null;
  };
  const pressed = async (action: unknown) => {
    const plan = last.current;
    if (!plan || (action !== "Show" && action !== "Undo")) return;
    last.current = null;
    const c = await load();
    if (action === "Show") { mini.ui.openView(c.openDay(plan.start, Date.now())); return; }
    const { removed, words } = await takeBack(c, plan);
    if (removed) await changePlans((l) => l.filter((x) => x.id !== plan.id)).catch(() => {});
    mini.ui.toast(removed ? "Taken off your Schedule" : words);
  };

  pressedNow.current = pressed;

  /** Take a plan off the list, and its event off Schedule where that is still possible. The words say what became of the event. */
  const remove = async (p: Plan): Promise<string> => {
    const c = await load(), { removed, words } = await takeBack(c, p);
    await changePlans((l) => l.filter((x) => x.id !== p.id));
    return removed ? "Removed, and taken off your Schedule." : `Removed from this list. ${words}`;
  };

  // ---- a planned event was pressed in Schedule
  const seen = useRef(0);
  const find = async (press: { task: string; at: number }): Promise<TerminalAsk | null> => {
    try {
      const c = await load(), plan = c.readPlans(await mini.kv.get<unknown>(c.PLANS_KEY)).find((p) => p.id === press.task);
      if (!plan) { mini.ui.toast("Terminal no longer has the command of that event, so nothing was put at the prompt"); return null; }
      if (plan.opened === press.at) return null;
      await changePlans((l) => l.map((p) => (p.id === plan.id ? { ...p, opened: press.at } : p))).catch(() => {});
      return { command: plan.command, ...(plan.cwd ? { cwd: plan.cwd } : {}) };
    } catch { mini.ui.toastError(UNREAD); return null; }
  };
  const take = (params: unknown) => {
    const press = pressOf(params);
    if (!press || seen.current === press.at) return;
    seen.current = press.at;
    if (going()) now.current.open(find(press));
    else mini.ui.toast(`Turn on ${NAME} in Settings › Advanced › Labs to put this command at the prompt`);
  };

  useEffect(() => {
    dead.current = false;
    take(mini.view.params);
    return () => { dead.current = true; for (const r of runs.current.values()) r.off(); };
  }, []);

  const D = dialogs.current;
  return {
    refresh, take, started, typed, ended, pill,
    rows: (shut) => {
      if (!on || !code) return null;
      const id = d.activeId, e = id ? d.live(id)?.last.entry : null, command = code.plannable(e?.command) ? e?.command ?? "" : "";
      const some = code.listed(plans, null, Date.now()).length > 0;
      return <>
        {can && <MenuItem icon="cal" onClick={() => { shut(); show(async () => ({ kind: "plan", command, cwd: (command && e?.cwd) || (id ? d.folder(id) : "") })); }}>{command ? "Plan the last command…" : "Plan a command…"}</MenuItem>}
        {some && <MenuItem icon="clock" onClick={() => {
          shut();
          show(async () => {
            const r = await mini.invoke(code.PLANNED, { app: code.TERMINAL_APP, tasks: plans.map((p) => p.id) }).catch(() => null);
            return { kind: "list", on: r?.status === "ok" ? code.readOnSchedule(r.output) : null };
          });
        }}>Planned commands…</MenuItem>}
      </>;
    },
    dialog: !on || !open || !D ? null : open.kind === "plan"
      ? <D.PlanDialog command={open.command} cwd={open.cwd} usual={usualFor} onAdd={add} onClose={close} />
      : <D.PlannedList plans={plans} on={open.on} onRemove={remove} onClose={close}
          onPut={(p) => { close(); d.open(Promise.resolve({ command: p.command, ...(p.cwd ? { cwd: p.cwd } : {}), ...(d.activeId ? { session: d.activeId } : {}) })); }} />,
  };
}
