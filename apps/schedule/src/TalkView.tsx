// What to talk about: the room the points live in, and what the event dialog shows of them (talk.ts has the rules). The room is
// opened beside the shared schedule and only there: a personal workspace has none, and an Only me event never shows this.
//
// Who may do what: everyone who may write adds points, ticks any of them off and changes their order. A point's words are only
// ever its author's to change. It is removed by its author, or by the event's host, who runs the meeting: a point that does
// not belong there should not have to be ticked off as if it had been talked about.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, CollabError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, Checkbox, ErrorNote, Field, Icon, IconButton, MenuItem, MenuSep, Popover, TextArea, formatShortcut, useCollabRoom, useListMotion } from "@mini/kit";
import type { Person, ScheduleEvent, Stored } from "./model";
import {
  AGENDA_MAX, BATCH_MAX, PASTE_MAX, POINT_MAX, TALK_ROOM, addOps, cut, lastTime, linesOf, linesProblem, linkId, moveOps, newsOf, placeId, pointsSaid, readTalk,
  removeOps, staleTalk, talkProblem, tickId, type LastTime, type Link, type Meeting, type Place, type Point, type TalkEntry, type TalkOp, type TalkPoint, type TalkValue,
} from "./talk";

type TalkRoom = CollabRoom<TalkValue, never>;
type EventRoom = CollabRoom<ScheduleEvent, never>;
const NO_WRITE = "Your role can see the points here, but not change them.";
const CHANGED = "This schedule changed. Open the event again.";
const GONE = "That point was removed a moment ago.";
const explain = (e: unknown): string =>
  isCollabPermissionError(e) ? NO_WRITE
    : e instanceof CollabConflictError ? "That point changed in another window. Look at it, then try again."
    : e instanceof CollabError && (e as { collabCode?: unknown }).collabCode === "collab_too_large" ? "There is no room for more points in this schedule. Remove some, then try again."
    : e instanceof Error ? e.message : String(e);

export interface TalkRoomView {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  readOnly: boolean;
  offline: boolean;
  me: Person | null;
  points: (m: Pick<Meeting, "event" | "day">) => readonly TalkPoint[];
  /** Whether anything is to be talked about on that day of a series or a later one. */
  from: (event: string, day: string) => boolean;
  /** How many points are still open. */
  open: (event: string, day: string) => number;
  last: (m: Meeting) => LastTime | null;
  /** Adds what fits of `lines`, in one go, once the room is open. Answers how many that were. */
  add: (m: Meeting, lines: readonly string[]) => Promise<number>;
  edit: (p: TalkPoint, text: string) => Promise<void>;
  tick: (p: TalkPoint, done: boolean) => Promise<void>;
  /** Answers where the point now stands, from 1, or 0 when it stayed. */
  move: (m: Meeting, id: string, to: (at: number, count: number) => number) => Promise<number>;
  /** Answers what puts it back, when it was this person's own. */
  remove: (p: TalkPoint) => Promise<(() => Promise<void>) | null>;
  /** Brings last time's open points here. Answers how many, and what takes them back. */
  bring: (m: Meeting, from: LastTime) => Promise<{ count: number; undo: () => Promise<void> }>;
  /** Once one date of a series is an event by itself, or with `onwards` a series with every later date: the points of those dates go with it. */
  follow: (from: Link, to: string) => Promise<void>;
  /** What was typed and not added, by the time of the event it was typed for: closing the dialog keeps it. */
  drafts: Map<string, string>;
  retry: () => void;
}

/** `room`: the shared schedule, and `read` whether it was. `owns`: the page is still in the workspace the room belongs to. */
export function useTalk({ room, read, stored, known, now, owns }: {
  room: EventRoom | null; read: boolean; stored: Stored[]; known: Person[]; now: number; owns: () => boolean;
}): TalkRoomView {
  const [opened, setOpened] = useState<{ of: EventRoom; room: TalkRoom } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<TalkRoom | null>(null);
  const waiting = useRef<{ go: () => void; stop: (e: Error) => void }[]>([]);
  const drafts = useRef(new Map<string, string>());
  /** Whoever waits for the room to open goes on, or is told why not. */
  const settle = (problem?: string) => { for (const w of waiting.current.splice(0)) if (problem) w.stop(new Error(problem)); else w.go(); };
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let mine: TalkRoom | null = null;
    setFailed(false);
    const open = async () => {
      const r = await (mini as { collab: MiniCollab }).collab.room<TalkValue, never>(TALK_ROOM, { validate: talkProblem, presenceMs: 0 });
      // The workspace can change while a room opens: points stay with the schedule they were written beside.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r;
      live.current = r;
      setOpened({ of: room, room: r });
    };
    open().catch(() => { if (alive) { setFailed(true); settle("What to talk about could not be loaded."); } });
    return () => { alive = false; live.current = null; mine?.close(); setOpened(null); };
  }, [room, self?.id, attempt]);
  // Another schedule: nothing typed or pressed for the last one is written here.
  useEffect(() => () => { settle(CHANGED); drafts.current.clear(); }, [room]);

  const mine = opened?.of === room ? opened.room : null;
  const rs = useCollabRoom<TalkValue, never>(mine);
  const ready = mine !== null && read && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";
  const isReady = useRef(ready);
  isReady.current = ready;
  useEffect(() => { if (ready) settle(); }, [ready]);
  const events = useMemo(() => new Map(stored.filter((s) => !s.private).map((s) => [s.id, s.value])), [stored]);
  const names = useMemo(() => new Map(known.filter((p) => !p.id.startsWith("name:")).map((p) => [p.id, p.name])), [known]);
  const talk = useMemo(() => readTalk(ready ? rs.entries as TalkEntry[] : [], events, names), [ready, rs.entries, events, names]);

  // Once for each opening, after both rooms were read: what this person wrote here that no longer says anything.
  const pruned = useRef(new WeakSet<TalkRoom>());
  const settled = read && room?.status === "live";
  useEffect(() => {
    if (!mine || !room || !self?.id || rs.status !== "live" || rs.readOnly || !settled || pruned.current.has(mine)) return;
    pruned.current.add(mine);
    const ids = staleTalk(mine.entries() as TalkEntry[], self.id, Date.now(), events, (id) => room.get(id) !== undefined);
    if (ids.length > 0) mine.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => { /* they go another time */ });
  }, [mine, room, self?.id, rs.status, rs.readOnly, settled]);

  const latest = useRef(events);
  latest.current = events;
  /** The room as it is now, only while the page is still where it belongs. */
  const here = () => {
    if (!mine || !self || live.current !== mine || !owns()) throw new Error(CHANGED);
    // Read again at each press: two quick presses come before the next draw.
    return { mine, self, now: readTalk(mine.entries() as TalkEntry[], latest.current, names) };
  };
  const current = useRef(here);
  current.current = here;
  const opening = () => (isReady.current ? Promise.resolve() : new Promise<void>((go, stop) => { waiting.current.push({ go, stop }); }));
  const write = (r: TalkRoom, ops: TalkOp[]): Promise<void> => (ops.length > 0 ? r.batch(ops) : Promise.resolve());
  const still = (r: TalkRoom, p: TalkPoint) => { const e = r.get(p.id); if (!e || e.by !== p.by) throw new Error(GONE); return e; };
  const placeOf = (m: Pick<Meeting, "event" | "start">): Place => {
    const event = latest.current.get(m.event);
    if (!event) throw new Error(CHANGED);
    return { event: m.event, start: m.start, of: event.start };
  };

  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    // Until this room says so itself, what the schedule beside it says: one role holds for both.
    readOnly: ready ? rs.readOnly : room?.readOnly ?? true, offline: rs.status === "offline", me: self ? { id: self.id, name: self.name } : null, drafts: drafts.current,
    points: (m) => talk.of(m.event, m.day),
    from: (event, day) => talk.all.some((p) => p.home.event === event && p.home.day >= day),
    open: (event, day) => talk.of(event, day).filter((p) => !p.done).length,
    last: (m) => (ready ? lastTime(talk, m, events, now) : null),
    add: async (m, lines) => {
      await opening();
      const at = current.current(), points = at.now.of(m.event, m.day);
      const fit = lines.slice(0, Math.max(0, Math.min(PASTE_MAX, AGENDA_MAX - points.length)));
      await write(at.mine, addOps(fit, { place: placeOf(m), points, me: at.self, now: Date.now(), newKey: () => crypto.randomUUID() }));
      return fit.length;
    },
    edit: async (p, text) => {
      const at = here(), entry = still(at.mine, p);
      // `p` is as it was when the editing began: words changed in another window since are not written over.
      await at.mine.update(p.id, { ...(entry.value as Point), text }, p.pending ? undefined : { ifSeq: p.seq });
    },
    tick: async (p, done) => {
      const at = here();
      still(at.mine, p);
      const id = tickId(p.id);
      await write(at.mine, done ? [{ op: "set", id, value: { done: true } }] : at.mine.get(id) ? [{ op: "del", id }] : []);
    },
    move: async (m, id, to) => {
      const at = here(), points = at.now.of(m.event, m.day), from = points.findIndex((p) => p.id === id);
      if (from < 0) throw new Error(GONE);
      const ops = moveOps(points, id, to(from, points.length));
      await write(at.mine, ops);
      return ops.length > 0 ? Math.min(points.length - 1, Math.max(0, to(from, points.length))) + 1 : 0;
    },
    remove: async (p) => {
      const at = here(), ops = removeOps(p.id, (id) => at.mine.get(id) !== undefined);
      if (!ops.some((o) => o.id === p.id)) return null;
      const was = ops.map((o) => ({ op: "set" as const, id: o.id, value: at.mine.get(o.id)?.value as TalkValue }));
      await write(at.mine, ops);
      // Only its author's own word makes a point, so what the host took away the host cannot write again.
      return p.by !== at.self.id ? null : async () => {
        const back = current.current();
        if (back.mine !== at.mine) throw new Error(CHANGED);
        if (!back.mine.get(p.id)) await write(back.mine, was);
      };
    },
    bring: async (m, from) => {
      const at = here(), place = placeOf(m), room = AGENDA_MAX - at.now.of(m.event, m.day).length;
      // Another window may have been first: what is ticked, gone or here already stays as it is.
      const left = from.points.filter((p) => at.now.all.some((q) => q.id === p.id && !q.done && q.home.event === p.home.event && q.home.day === p.home.day)).slice(0, Math.max(0, Math.min(room, BATCH_MAX)));
      const undo = left.map((p): TalkOp => { const id = placeId(p.id), was = at.mine.get(id)?.value as Place | undefined; return was ? { op: "set", id, value: was } : { op: "del", id }; });
      await write(at.mine, left.map((p) => ({ op: "set" as const, id: placeId(p.id), value: place })));
      return { count: left.length, undo: async () => {
        const back = current.current();
        if (back.mine !== at.mine) throw new Error(CHANGED);
        // One that somebody brought further since, or removed, is left.
        await write(back.mine, undo.filter((o) => { const v = back.mine.get(o.id)?.value as Place | undefined; return v?.event === place.event && v.start === place.start; }));
      } };
    },
    follow: async (from, to) => {
      if (!ready || rs.readOnly) return;
      const at = here(), id = linkId(to);
      await write(at.mine, [{ op: "set", id, value: from }]);
    },
    retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ in the event dialog

/** Escape in one of these fields leaves the field, not the dialog. */
const OWN_ESCAPE = "data-own-escape";
export const escapeIsDialogs = (): boolean => !document.activeElement?.closest(`[${OWN_ESCAPE}]`);
const MENU_WIDTH = 220;

/** What a person can do with one point, behind the button of its row; none at all when there is nothing. */
function PointMenu({ point, at, count, mine, host, onEdit, onMove, onRemove }: {
  point: TalkPoint; at: number; count: number; mine: boolean; host: boolean; onEdit: () => void; onMove: (to: (at: number, count: number) => number) => void; onRemove: () => void;
}) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  if (!mine && !host && count < 2) return null;
  const item = (icon: string, words: string, run: () => void, shortcut?: string) => <MenuItem icon={icon} shortcut={shortcut && formatShortcut(shortcut)} onClick={() => { setOpen(null); run(); }}>{words}</MenuItem>;
  return (
    <>
      <IconButton icon="more" label={`More for “${cut(point.text, 60)}”`} title="More" haspopup="menu" expanded={!!open} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setOpen(open ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
      }} />
      {open && (
        <Popover x={open.x} y={open.y} width={MENU_WIDTH} label="What to do with this point" onClose={() => setOpen(null)}>
          {mine && item("edit", "Edit", onEdit)}
          {mine && count > 1 && <MenuSep />}
          {at > 1 && item("up", "Move to the top", () => onMove(() => 0))}
          {at > 0 && item("up", "Move up", () => onMove((i) => i - 1), "Alt+ArrowUp")}
          {at < count - 1 && item("down", "Move down", () => onMove((i) => i + 1), "Alt+ArrowDown")}
          {(mine || host) && count > 1 && <MenuSep />}
          {(mine || host) && item("trash", mine ? "Remove" : "Remove for everyone", onRemove)}
        </Popover>
      )}
    </>
  );
}

/** The author's words, being changed. Enter and leaving the field save, Escape does not. */
function EditPoint({ text, onSave, onCancel }: { text: string; onSave: (text: string, left: boolean) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(text);
  const box = useRef<HTMLFieldSetElement>(null);
  const over = useRef(false);
  useLayoutEffect(() => { const i = box.current?.querySelector("input"); i?.focus(); i?.select(); }, []);
  const long = draft.trim().length > POINT_MAX, empty = !draft.trim();
  const end = (left: boolean) => {
    // Too long a point stays open with what is wrong with it, so nothing typed is lost.
    if (over.current || long || (empty && !left)) return;
    over.current = true;
    if (empty || draft.trim() === text) onCancel(); else onSave(draft, left);
  };
  return (
    <fieldset ref={box} class="talk-edit" aria-label="Change your point" {...{ [OWN_ESCAPE]: "" }} onFocusOut={() => end(true)}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); over.current = true; onCancel(); } }}>
      <Field ariaLabel="Your point" value={draft} onInput={setDraft} onEnter={() => end(false)}
        error={long ? `Keep a point under ${POINT_MAX} characters.` : empty ? "Write a few words, or press Escape to leave it as it was." : undefined} />
    </fieldset>
  );
}

export interface TalkAboutProps {
  talk: TalkRoomView;
  meeting: Meeting;
  /** The day this is for, for a series ("Tue, Feb 6"). */
  day?: string | undefined;
  /** This time of the event is over: points are still ticked off, and new ones belong to the next. */
  over: boolean;
  /** This person hosts the event. */
  hosts: boolean;
}

export function TalkAbout({ talk, meeting, day, over, hosts }: TalkAboutProps) {
  const heading = useId();
  const root = useRef<HTMLElement>(null);
  const draftKey = `${meeting.event}@${meeting.day}`;
  const points = talk.points(meeting), me = talk.me?.id ?? "";
  const canWrite = !talk.readOnly, full = points.length >= AGENDA_MAX;
  // Whoever had this open when the time ran out can still write down what came up.
  const [late] = useState(over);
  const closed = over && late;
  const canAdd = canWrite && !closed && !full;
  const last = canAdd ? talk.last(meeting) : null;
  const [draft, setDraftNow] = useState(() => talk.drafts.get(draftKey) ?? "");
  const draftNow = useRef(draft);
  const setDraft = (text: string) => { draftNow.current = text; setDraftNow(text); if (text) talk.drafts.set(draftKey, text); else talk.drafts.delete(draftKey); };
  const [adding, setAdding] = useState(() => !!draft);
  const [editing, setEditing] = useState<TalkPoint | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** What just happened: `heard` for a screen reader only, `note` in sight, with a way back. */
  const [said, setSaid] = useState<{ text: string; shown?: boolean; undo?: () => Promise<void> } | null>(null);
  const [waits, setWaits] = useState(0);
  const alive = useRef(true), bringing = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useListMotion(root, points.map((p) => p.id), { ready: talk.state === "ready" });

  // What the others do to the list while it is open.
  const before = useRef<readonly TalkPoint[]>();
  useEffect(() => {
    const was = before.current;
    if (talk.state !== "ready") return;
    before.current = points;
    const news = was ? newsOf(was, points, me) : "";
    // Never in place of a way back that is still offered.
    if (news) setSaid((s) => (s?.undo ? s : { text: news }));
  }, [points, talk.state]);

  // Focus: where it was asked to go, or, when the point that had it is gone, on the one that took its place.
  const wanted = useRef<(() => HTMLElement | null | undefined) | null>(null);
  const had = useRef<{ el: HTMLElement; at: number } | null>(null);
  const rows = () => [...(root.current?.querySelectorAll<HTMLElement>(".talk-row") ?? [])];
  const rowOf = (id: string) => rows().find((r) => r.dataset.flipKey === id);
  const boxOf = (row: HTMLElement | undefined) => row?.querySelector<HTMLElement>('input[type="checkbox"]');
  const adder = () => root.current?.querySelector<HTMLElement>(".talk-add textarea, .talk-quiet button");
  useEffect(() => {
    const letGo = () => { had.current = null; };
    document.addEventListener("pointerdown", letGo, true);
    return () => document.removeEventListener("pointerdown", letGo, true);
  }, []);
  useLayoutEffect(() => {
    const to = wanted.current?.();
    if (to) { wanted.current = null; to.focus(); return; }
    const was = had.current, on = document.activeElement;
    if (!was || (on && on !== document.body) || !document.hasFocus()) return;
    had.current = null;
    if (was.el.isConnected) { was.el.focus(); return; }
    const left = rows();
    (boxOf(left[Math.min(was.at, left.length - 1)]) ?? adder())?.focus();
  });

  const run = async (work: () => Promise<void>, failed: string) => {
    setProblem(null);
    setSaid(null);
    try { await work(); }
    catch (e) { wanted.current = null; if (alive.current) setProblem(`${failed} ${explain(e)}`); }
  };
  const add = () => {
    const text = draftNow.current, lines = linesOf(text);
    if (!canAdd || lines.length === 0) return;
    const wrong = linesProblem(lines);
    if (wrong) { setProblem(wrong); return; }
    // The field is free for the next one at once. What does not get there comes back to it.
    setDraft("");
    setWaits((n) => n + 1);
    const giveBack = (rest: readonly string[]) => {
      const more = draftNow.current, all = rest.join("\n") + (more ? `\n${more}` : "");
      if (alive.current) { setAdding(true); setDraft(all); } else talk.drafts.set(draftKey, all);
    };
    void run(async () => {
      let count = 0;
      try { count = await talk.add(meeting, lines); }
      catch (e) { giveBack(lines); throw e; }
      if (count < lines.length) giveBack(lines.slice(count));
      const rest = lines.length - count;
      const left = rest > 0 ? ` ${count < PASTE_MAX ? `One meeting holds ${AGENDA_MAX}, so ` : ""}${rest} ${rest === 1 ? "line is" : "lines are"} still in the field.` : "";
      if (alive.current) setSaid({ text: `Added ${pointsSaid(count)}.${left}`, shown: rest > 0 });
    }, `${lines.length === 1 ? "Your point was" : "Your points were"} not added.`).finally(() => { if (alive.current) setWaits((n) => n - 1); });
  };
  const move = (p: TalkPoint, to: (at: number, count: number) => number) => void run(async () => {
    const at = await talk.move(meeting, p.id, to);
    if (at && alive.current) setSaid({ text: `Now ${at} of ${points.length}.` });
  }, "The order was not changed.");
  const remove = (p: TalkPoint) => void run(async () => {
    const undo = await talk.remove(p);
    if (alive.current) setSaid({ text: `Removed “${cut(p.text, 60)}”.`, shown: true, ...(undo ? { undo } : {}) });
  }, "The point was not removed.");
  const save = (p: TalkPoint, words: string, left: boolean) => {
    if (!left) wanted.current = () => boxOf(rowOf(p.id));
    setEditing(null);
    const [text] = linesOf(words.replace(/[\r\n]+/g, " "));
    if (!text) return;
    void run(async () => {
      try { await talk.edit(p, text); }
      // The point is gone or says something else now: the new words are kept where a point is written.
      catch (e) { if (canAdd && alive.current) { setAdding(true); setDraft([draftNow.current, text].filter(Boolean).join("\n")); } throw e; }
    }, "Your change was not saved.");
  };
  const bring = (from: LastTime) => {
    if (bringing.current) return;
    bringing.current = true;
    wanted.current = () => boxOf(rowOf(from.points[0]?.id ?? ""));
    void run(async () => {
      const done = await talk.bring(meeting, from);
      if (alive.current && done.count > 0) setSaid({ text: `Brought ${pointsSaid(done.count)} from ${dayOf(from.start)}.`, shown: true, undo: done.undo });
    }, "The points were not brought here.").finally(() => { bringing.current = false; });
  };
  const undo = (back: () => Promise<void>) => {
    wanted.current = null;
    void run(async () => {
      await back();
      if (!alive.current) return;
      setSaid({ text: "Undone." });
      if (!root.current?.contains(document.activeElement)) (boxOf(rows()[0]) ?? adder())?.focus();
    }, "This could not be undone.");
  };
  const closeAdding = () => { wanted.current = adder; setAdding(false); };

  if (talk.state === "off") return null;
  if (talk.state === "failed") return <div class="who who-failed"><p class="who-say" role="status">What to talk about could not be loaded.</p><Button size="sm" onClick={talk.retry}>Try again</Button></div>;
  if (points.length === 0 && !canAdd) return null;
  // Lines that did not fit stay in sight, full or not.
  const field = adding && (canAdd || (canWrite && full && !!draft));
  const lines = linesOf(draft);
  const offer = last && <Button size="sm" kind="ghost" icon="down" title={`From ${dayOf(last.start)}`} onClick={() => bring(last)}>Bring {pointsSaid(last.points.length)} from last time</Button>;
  return (
    <section ref={root} class="who talk" aria-labelledby={points.length > 0 || adding ? heading : undefined} aria-label={points.length > 0 || adding ? undefined : "What to talk about"}
      onFocusCapture={(e) => {
        const el = e.target as HTMLElement, row = el.closest<HTMLElement>(".talk-row");
        had.current = row ? { el, at: rows().indexOf(row) } : null;
      }}>
      {(points.length > 0 || adding) && <h3 class="lbl who-head" id={heading}>What to talk about{day ? ` · ${day}` : ""}</h3>}
      {points.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
        <ul role="list" class="talk-list" aria-labelledby={heading}>
          {points.map((p, i) => {
            const mine = p.by === me;
            const words = <><bdi class="talk-text">{p.text}</bdi> <span class="who-more">· <bdi>{mine ? "You" : p.name}</bdi></span></>;
            return (
              <li key={p.id} data-flip-key={p.id} class={`talk-row${p.done ? " done" : ""}`}
                onKeyDown={(e) => {
                  if (!canWrite || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || editing?.id === p.id) return;
                  e.preventDefault();
                  move(p, (at) => at + (e.key === "ArrowUp" ? -1 : 1));
                }}>
                {editing?.id === p.id ? <EditPoint text={editing.text} onSave={(text, left) => save(editing, text, left)} onCancel={() => { wanted.current = () => boxOf(rowOf(p.id)); setEditing(null); }} /> : <>
                  <div class="talk-point">{canWrite
                    ? <Checkbox checked={p.done} onChange={(done) => void run(() => talk.tick(p, done), "The tick was not saved.")} label={words} />
                    : <p class="talk-read"><span class="talk-mark" aria-hidden="true">{p.done && <Icon name="check" size={14} />}</span><span>{p.done && <span class="sr-only">Talked about: </span>}{words}</span></p>}</div>
                  {canWrite && <PointMenu point={p} at={i} count={points.length} mine={mine} host={hosts} onEdit={() => setEditing(p)} onMove={(to) => move(p, to)} onRemove={() => remove(p)} />}
                </>}
              </li>
            );
          })}
        </ul>
      )}
      {field && (
        <fieldset class="talk-add" aria-label="Add a point" {...{ [OWN_ESCAPE]: "" }}
          onKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") { e.preventDefault(); closeAdding(); }
            else if (e.key === "Enter" && !e.shiftKey && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); if (!e.repeat) add(); }
          }}>
          <TextArea ariaLabel="A point to talk about" value={draft} onInput={(text) => { setProblem(null); setDraft(text); }} rows={Math.min(6, draft.split("\n").length)} placeholder="One line for each point" />
          <div class="talk-foot">
            <Button size="sm" disabled={!canAdd || lines.length === 0} onClick={() => { wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-add textarea"); add(); }}>{lines.length > 1 ? `Add ${pointsSaid(lines.length)}` : "Add"}</Button>
            <span class="who-say">Everyone here sees it, with your name.</span>
          </div>
        </fieldset>
      )}
      {canAdd && (!adding || offer) && (
        <div class="talk-quiet">
          {!adding && <Button size="sm" kind="ghost" icon="plus" onClick={() => { wanted.current = () => root.current?.querySelector<HTMLElement>(".talk-add textarea"); setAdding(true); }}>{points.length > 0 ? "Add a point" : "Add something to talk about"}</Button>}
          {offer}
        </div>
      )}
      {canWrite && !closed && full && <p class="who-say">This is as many points as one meeting holds.</p>}
      {waits > 0 && talk.state === "opening" && <p class="who-say">Still loading. What you added goes in as soon as it has.</p>}
      {talk.offline && points.some((p) => p.pending) && <p class="who-say">Not sent yet. It goes out when you are back online.</p>}
      {problem && <ErrorNote error={problem} />}
      <div class={said?.shown ? "talk-said" : "sr-only"}>
        <p class="who-say" role="status">{said?.text ?? ""}</p>
        {said?.undo && <Button size="sm" kind="ghost" onClick={() => { if (said.undo) undo(said.undo); }}>Undo</Button>}
      </div>
    </section>
  );
}

const dayOf = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
