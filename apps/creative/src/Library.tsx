// Decisions and actions: everything the sessions of this workspace or project decided and left to do, in one place. The numbers at the
// top are also the choice of kind; under them a search and who, when and what is still open. Every row goes to its card in its
// session, says where its task stands on the Board, and can become one there, by itself or with others. What is shown can be copied.
//
// It lies over the list of sessions as the team's own page does (TeamSpace.tsx) and reads quietly (useLibrary.ts). What it may show of
// a session, and what it may not, is decided in outcomes.ts.
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Field, frameHidden, Icon, IconButton, LinkButton, mayWriteHere, peerHue, peerInitials, Select, Skeleton, Spinner, useFocusScope } from "@mini/kit";
import { mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { MAKE_A_TASK, OPEN_ITS_TASK, peopleOn, taskFromCard, type BoardMaking } from "./CardTask";
import { cardTaskWords, openTask, standing, standingSentence, standingWords, taskPlace, useBoardReads, type Outcome as Made } from "./cardTasks";
import { landOn } from "./landing";
import {
  boardTasks, copyWords, dayText, EVERYTHING, groupRows, GROUP_TEXT, GROUPS, lookFor, looking, namedIn, narrowed, OUTCOME_ICON, OUTCOME_MANY, OUTCOME_ONE, OUTCOMES, peopleOf, rowOf, rowWords, sessionAt, STATE_TEXT, STATES, tallyOf, tallyText, TIME_TEXT, TIMES, whose,
  type GroupBy, type Look, type Outcome, type Row, type RowGroup, type State, type Tally, type Time,
} from "./outcomes";
import { LIBRARY_TITLE } from "./LibraryDoor";
import { leaveAt, libraryPlace, takeSpot } from "./librarySpot";
import { useMakeTasks } from "./MakeTasks";
import { KIND_ICON, KIND_LABEL, LABEL_ICON, LABEL_TEXT, LIMITS, oneLine, roomOf, validItem, type Item, type Listed, type Opening, type SessionInfo, type SessionList, sessionCount } from "./model";
import { NEXT_LIMITS, tasksShare, type NextCard } from "./nextJobs";
import { copyText, explain, ME, type Room } from "./rooms";
import { hueOfId } from "./teamPulse";
import { roomSettled } from "./trail";
import { groupKept, keepGroup, useLibrary } from "./useLibrary";
import { cardSays, dayOf, dueLong, dueWords } from "./whoWhen";
import "./library.css";

/** A group shows this many rows until the person asks for the rest, and the list this many groups. */
const ROWS_SHOWN = 6, GROUPS_SHOWN = 24;
/** A list narrowed to this many rows shows them all. */
const SHOW_ALL = 40;

export interface LibraryProps {
  room: Room<SessionInfo>;
  /** The sessions as the list has them. */
  list: SessionList;
  readOnly: boolean; now: number;
  /** The session the person comes back from, when they went to one of its cards from here. */
  from?: string;
  onOpen: (o: Opening) => void;
  onClose: () => void;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The words looked for, marked where they stand. */
function Marked({ text, find }: { text: string; find: RegExp | null }) {
  if (!find) return <>{text}</>;
  return <>{text.split(find).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}

/** Whose it is, as a small face in the colour they have in a session (`ids`, by name); someone only the Board names gets one from their name. */
function Face({ name, ids }: { name: string; ids: ReadonlyMap<string, string> }) {
  return <span class="peer-chip lib-face" data-peer-hue={peerHue(hueOfId(ids.get(name) ?? name))} aria-hidden="true">{peerInitials(name)}</span>;
}

interface RowActs { open(r: Row): void; pick(key: string, range: boolean): void; task(task: string): void; make(key: string): void }

const LibRow = memo(function LibRow({ r, by, ids, title, find, picked, canMake, waiting, act, i }: {
  r: Row; by: GroupBy; ids: ReadonlyMap<string, string>; /** Its session's title, where the group does not say it. */ title?: string; find: RegExp | null; picked: boolean;
  /** This person can make a task of it on the Board. */
  canMake: boolean;
  /** The Board has been asked and has not said yet where its task stands. */
  waiting: boolean;
  act: RowActs; i: number;
}) {
  const words = rowWords(r.text), today = dayOf(Date.now()), who = whose(r), known = r.stand?.is === "known";
  // Whoever has it and by when is on the task's own chip once the Board says so.
  const due = r.due && !known ? r.due : undefined, name = by === "person" ? "" : known && r.holder ? r.writer : who || r.writer;
  const kind = by === "outcome" ? null : r.step ?? OUTCOME_ONE[r.outcome];
  return (
    <li class={`lib-row lib-${r.outcome}`} data-key={r.key} data-done={r.done ? "" : undefined} data-picked={picked ? "" : undefined} style={{ "--i": Math.min(i, 8) }}>
      <label class="lib-tick" title={picked ? "Unselect" : "Select"}>
        <input type="checkbox" checked={picked} aria-label={`Select “${oneLine(words)}”`} onClick={(e) => { e.preventDefault(); act.pick(r.key, e.shiftKey); }} />
        <span class="lib-ic" aria-hidden="true"><Icon name={r.done ? "check" : OUTCOME_ICON[r.outcome]} size={14} /></span>
        <span class="lib-box" aria-hidden="true">{picked && <Icon name="check" size={12} />}</span>
      </label>
      <button type="button" class="lib-open" onClick={() => act.open(r)}>
        <span class="lib-words"><span class="sr-only">{`${OUTCOME_ONE[r.outcome]}: `}</span><Marked text={words} find={find} /></span>
        {r.answers.length > 0 && <span class="lib-answer"><Icon name="chat" size={12} /><span class="ell"><Marked text={r.answers[0] ?? ""} find={find} /></span>{r.answers.length > 1 && <span class="lib-more-n">{`and ${r.answers.length - 1} more`}</span>}</span>}
        <span class="lib-meta">
          {kind && <span class="lib-kind">{kind}</span>}
          {r.label && !(r.label === "action" && r.outcome === "action") && !(r.label === "question" && r.outcome === "question") && <span class="lib-bit"><Icon name={LABEL_ICON[r.label]} size={12} />{LABEL_TEXT[r.label]}</span>}
          {r.agreed ? <span class="lib-bit" title={r.agreed.map((p) => p.name).join(", ")}><Icon name="users" size={12} />{`${r.agreed.length} agreed`}</span>
            : name && <span class="lib-bit" title={r.writer && r.writer !== name ? `Written by ${r.writer}` : undefined}>{r.by || who === name ? <Face name={name} ids={ids} /> : null}<span class="ell">{name}</span></span>}
          {due && <span class="lib-bit" data-late={!r.done && due < today ? "" : undefined} title={dueLong(due)}><Icon name="clock" size={12} />{dueWords(due, today)}</span>}
          {r.votes !== undefined && <span class="lib-bit"><Icon name="up" size={12} />{r.votes === 1 ? "1 vote" : `${r.votes} votes`}</span>}
          {title !== undefined && <span class="lib-bit lib-from"><span class="ell"><Marked text={title} find={find} /></span></span>}
          {by !== "session" && <span class="lib-bit">{dayText(r.at, Date.now())}</span>}
        </span>
      </button>
      <span class="lib-end">
        {r.task?.state === "made" && r.stand && !waiting ? (
          <button type="button" class="lib-task" data-done={known && r.done ? "" : undefined} title={`${OPEN_ITS_TASK} on the Board`} aria-label={["Task:", `${oneLine(words)}.`, standingSentence(r.stand), "Open it on the Board"].filter(Boolean).join(" ")} onClick={() => act.task((r.task as { task: string }).task)}>
            <Icon name={known && r.done ? "check" : "kanban"} size={12} /><span class="ell">{standingWords(r.stand)}</span>
          </button>
        ) : r.task?.state === "making" ? <span class="lib-bit muted"><Spinner size={12} label="" />{`${r.task.by.name} is making a task`}</span>
          : canMake && !r.task && !r.done && r.outcome !== "decision" && <Button size="sm" kind="ghost" class="lib-make" icon="kanban" label={`${MAKE_A_TASK}: ${oneLine(words)}`} onClick={() => act.make(r.key)}><span class="lib-make-t">{MAKE_A_TASK}</span></Button>}
      </span>
    </li>
  );
});

const Group = memo(function Group({ g, by, ids, titles, find, picked, canMake, waiting, act, all, opened, onMore, onSession, now }: {
  g: RowGroup; by: GroupBy; ids: ReadonlyMap<string, string>; titles: ReadonlyMap<string, string>; find: RegExp | null; picked: ReadonlySet<string>; canMake: boolean; waiting: boolean; act: RowActs;
  all: boolean; opened: boolean; onMore: (key: string, first: string | undefined) => void; onSession: (s: Listed) => void; now: number;
}) {
  const shown = all || opened ? g.rows : g.rows.slice(0, ROWS_SHOWN), left = g.rows.length - shown.length, s = g.session;
  const id = `lib-g-${g.key.replace(/[^\w-]/g, "_")}`;
  return (
    <section class={`lib-group${s ? ` ${s.kind}` : g.outcome ? ` lib-${g.outcome}` : ""}`} aria-labelledby={id}>
      <div class="lib-head">
        {s ? <span class="lib-head-ic" aria-hidden="true"><Icon name={KIND_ICON[s.kind]} size={14} /></span>
          : g.outcome ? <span class="lib-head-ic" aria-hidden="true"><Icon name={OUTCOME_ICON[g.outcome]} size={14} /></span>
          : g.key !== "p:" ? <Face name={g.title} ids={ids} /> : <span class="lib-head-ic" aria-hidden="true"><Icon name="user" size={14} /></span>}
        <h2 id={id}>{s ? <button type="button" class="lib-session" title="Open this session" onClick={() => onSession(s)}><Marked text={g.title} find={find} /></button> : g.title}</h2>
        {s && <span class="lib-head-when">{`${KIND_LABEL[s.kind]} · ${dayText(sessionAt(s), now)}`}</span>}
        <span class="lib-head-n">{g.rows.length}<span class="sr-only">{g.rows.length === 1 ? " card" : " cards"}</span></span>
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul role="list" class="lib-rows">
        {shown.map((r, i) => <LibRow key={r.key} r={r} by={by} ids={ids} title={s ? undefined : titles.get(r.session)} find={find} picked={picked.has(r.key)} canMake={canMake} waiting={waiting} act={act} i={i} />)}
      </ul>
      {left > 0 && <Button kind="ghost" size="sm" class="lib-more" label={`Show ${left} more in ${g.title}`} onClick={() => onMore(g.key, g.rows[shown.length]?.key)}>{`Show ${left} more`}</Button>}
    </section>
  );
});

/** The numbers, which are the choice of kind too: a press shows only those, and another shows all again. */
function Numbers({ tally, all, chosen, onChoose }: { tally: Record<Outcome, Tally>; /** Kinds there are any of at all. */ all: ReadonlySet<Outcome>; chosen: Outcome | null; onChoose: (o: Outcome | null) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: four toggle buttons in a grid, not fields of a form; a fieldset brings a legend and a border to undo.
    <div class="lib-numbers" role="group" aria-label="Show only one kind">
      {OUTCOMES.filter((o) => all.has(o) || chosen === o).map((o) => {
        const t = tally[o], share = t.all ? t.done / t.all : 0;
        return (
          <button key={o} type="button" class={`lib-number lib-${o}`} aria-pressed={chosen === o} onClick={() => onChoose(chosen === o ? null : o)}>
            <span class="lib-number-top"><span class="lib-number-ic" aria-hidden="true"><Icon name={OUTCOME_ICON[o]} size={16} /></span><span class="lib-number-n">{t.all}</span></span>
            <span class="lib-number-name">{OUTCOME_MANY[o]}</span>
            <span class="lib-number-sub">{tallyText(o, t)}</span>
            {o !== "decision" && <span class="lib-number-bar" aria-hidden="true"><span style={{ transform: `scaleX(${share})` }} /></span>}
          </button>
        );
      })}
    </div>
  );
}

export function Library({ room, list, readOnly, now, from, onOpen, onClose }: LibraryProps) {
  const place = libraryPlace(room), [was] = useState(() => takeSpot(place, from));
  const lib = useLibrary(room, list, was?.limit);
  const [look, setLook] = useState<Look>(was?.look ?? EVERYTHING);
  const [by, setBy] = useState<GroupBy>(() => was?.group ?? groupKept());
  const [opened, setOpened] = useState<ReadonlySet<string>>(was?.opened ?? new Set());
  const [groups, setGroups] = useState(was?.groups ?? GROUPS_SHOWN);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [filters, setFilters] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null), search = useRef<HTMLElement>(null);

  const scope = room.scope as CollabScope, me = room.scope.self ?? ME, tasksPlace = useMemo(() => taskPlace(scope), [scope.key, scope.account]);
  const wanted = useMemo(() => boardTasks(lib.found), [lib.found]);
  const reads = useBoardReads(tasksPlace, wanted);
  // Until the Board has said once where these tasks stand, a chip would only flicker.
  const waiting = wanted.length > 0 && reads.read === null && !wanted.every((t) => reads.tried.has(t));
  const known = useMemo(() => namedIn(lib.found), [lib.found]);
  const ids = useMemo(() => new Map(known.map((p) => [p.name, p.id])), [known]);
  const rows = useMemo(() => lib.found.map((f) => rowOf(f, reads.read, known)), [lib.found, reads.read, known]);
  const byKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows]);
  const sessions = useMemo(() => new Map(lib.order.map((s) => [s.session, s])), [lib.order]);
  const titles = useMemo(() => new Map(lib.order.map((s) => [s.session, s.title])), [lib.order]);
  const people = useMemo(() => peopleOf(rows), [rows]);

  const beforeKind = useMemo(() => lookFor(rows, { ...look, outcome: null }, titles, now), [rows, look, titles, now]);
  const tally = useMemo(() => tallyOf(beforeKind), [beforeKind]);
  const kinds = useMemo(() => new Set(rows.map((r) => r.outcome)), [rows]);
  const shown = useMemo(() => (look.outcome ? beforeKind.filter((r) => r.outcome === look.outcome) : beforeKind), [beforeKind, look.outcome]);
  const grouped = useMemo(() => groupRows(shown, by, lib.order), [shown, by, lib.order]);
  const find = useMemo(() => { const w = look.words.trim().split(/\s+/).filter(Boolean); return w.length ? new RegExp(`(${w.map(escapeRe).join("|")})`, "gi") : null; }, [look.words]);
  // Only what can be seen is picked: a search that hides a picked row lets go of it.
  const chosen = useMemo(() => shown.filter((r) => picked.has(r.key)), [shown, picked]);
  const change = (patch: Partial<Look>) => { setSaid(null); setLook((l) => ({ ...l, ...patch })); };
  const clear = () => { change(EVERYTHING); search.current?.querySelector<HTMLInputElement>("input")?.focus(); };

  // ---------------------------------------------------------------- going to a card, and coming back
  const now_ = useRef({ look, by, opened, groups, limit: lib.limit, shown, picked, sessions, byKey, readOnly });
  now_.current = { look, by, opened, groups, limit: lib.limit, shown, picked, sessions, byKey, readOnly };
  const go = useCallback((session: string, key: string, card?: string) => {
    const s = now_.current.sessions.get(session);
    if (!s) { setSaid({ text: "That session is not on the list any more.", bad: true }); return; }
    const { look: l, by: group, opened: o, groups: g, limit } = now_.current;
    leaveAt({ place, session, key, scroll: scroller.current?.scrollTop ?? 0, look: l, group, opened: o, groups: g, limit });
    landOn(session, card ? { card } : undefined);
    const { title, kind, starts, ends } = s;
    onOpen({ session, title, kind, ...(starts !== undefined && ends !== undefined ? { starts, ends } : {}) });
  }, [place, onOpen]);
  useLayoutEffect(() => {
    if (!was || !scroller.current) return;
    scroller.current.scrollTop = was.scroll;
    const row = scroller.current.querySelector<HTMLElement>(`[data-key="${CSS.escape(was.key)}"] .lib-open`);
    if (document.hasFocus() && !frameHidden()) row?.focus({ preventScroll: true });
  }, []);
  // Escape lets go of one thing at a time: the search (the field's own), what is picked, then the screen.
  const leave = () => { if (now_.current.picked.size) setPicked(new Set()); else onClose(); };
  useFocusScope(box, { onEscape: leave, trap: true, first: ".lib-back" });

  // ---------------------------------------------------------------- tasks
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const mayMake = !readOnly && mayWriteHere(mini) && !!tasksPlace;
  const making = useMemo<BoardMaking | null>(() => {
    if (!mayMake || !reads.installed || !tasksPlace) return null;
    const label = scope.label, taskOf = (key: string) => now_.current.byKey.get(key)?.task;
    return {
      where: tasksPlace.context ? oneLine(label?.project ?? label?.workspace ?? "this workspace") : null, me: me.id,
      people: () => peopleOn(tasksPlace), taskOf,
      open: (task) => { const why = openTask(tasksPlace, task); if (why) setSaid({ text: why, bad: true }); },
      standsAt: (key) => { const t = taskOf(key); return standingWords(t?.state === "made" ? standing(reads.read, t.task) : { is: "unknown" }); },
      says: (key) => { const r = now_.current.byKey.get(key); return r ? cardSays(r, r.item, dayOf(Date.now())) : { due: null, who: () => null }; },
      make: async (key, ask): Promise<Made> => {
        const r = now_.current.byKey.get(key), s = r && now_.current.sessions.get(r.session);
        if (!r || !s) return { is: "gone" };
        const here = () => alive.current && mini.collab.scope().key === scope.key;
        let at: CollabRoom<Item, unknown> | null = null;
        try {
          at = await (mini.collab as MiniCollab).room<Item, unknown>(roomOf(r.session), { validate: validItem, presenceMs: 0 });
          await roomSettled(at as never, 4000);
          if (at.scope.key !== scope.key || !here()) return { is: "gone" };
          const card = at.get(r.card)?.value;
          if (card?.t !== "card") return { is: "gone" };
          if (at.readOnly) return { is: "refused", why: "No task was made. You can only view this session." };
          const out = await taskFromCard({ room: at as Room<Item>, place: tasksPlace, back: { session: r.session, title: s.title, kind: s.kind }, card: r.card, words: cardTaskWords(card.text, s.title), ask, me, current: here });
          if (out.is === "made") lib.made(r.session, r.card, { t: "task", card: r.card, title: oneLine(card.text, 200), by: me, at: Date.now(), state: "made", task: out.task });
          else if (out.is === "taken") lib.refresh(r.session);
          return out;
        } catch (e) { return { is: "refused", why: `No task was made. ${explain(e)}` }; } finally { at?.close(); }
      },
      change: async () => { /* what the list shows of a task is changed on the Board */ },
    };
  }, [mayMake, reads, tasksPlace, scope.key, me.id, lib.made, lib.refresh]);
  const cardOf = (r: Row): NextCard => ({ id: r.key, text: oneLine(rowWords(r.text), NEXT_LIMITS.task), on: true });
  const send = async (cards: readonly NextCard[]): Promise<boolean> => {
    const of = cards.flatMap((c) => byKey.get(c.id) ?? []), first = of[0], s = first && sessions.get(first.session);
    if (!first || !s) return false;
    // From one session they say so and lead back to it, as from the session itself.
    const one = of.every((r) => r.session === first.session) ? tasksShare({ session: s.session, title: s.title, kind: s.kind }, cards) : null;
    try {
      const share = one ?? { intent: "share.text" as const, data: { text: `${cards.map((c) => `- [ ] ${c.text}`).join("\n")}\n`, title: LIBRARY_TITLE } };
      return (await mini.intents.send({ ...share, choose: true })).ok;
    } catch (e) { setSaid({ text: `It could not be sent: ${explain(e)}`, bad: true }); return false; }
  };
  const sheet = useMakeTasks({
    room, making, all: [], pick: (ids) => [...ids].flatMap((id) => { const r = byKey.get(id); return r ? [cardOf(r)] : []; }), send,
    said: (text) => { setSaid({ text }); setPicked(new Set()); }, failed: (text) => setSaid({ text, bad: true }),
  });
  const makeNow = useRef(sheet.open);
  makeNow.current = sheet.open;

  const last = useRef<string | null>(null);
  const act = useMemo<RowActs>(() => ({
    open: (r) => go(r.session, r.key, r.card),
    task: (task) => { const why = tasksPlace && openTask(tasksPlace, task); if (why) setSaid({ text: why, bad: true }); },
    make: (key) => makeNow.current(new Set([key])),
    pick: (key, range) => {
      const order = [...(scroller.current?.querySelectorAll<HTMLElement>(".lib-row") ?? [])].map((el) => el.dataset.key ?? ""), a = last.current === null ? -1 : order.indexOf(last.current), b = order.indexOf(key);
      last.current = key;
      setPicked((p) => {
        const next = new Set(p), on = !p.has(key);
        for (const k of range && a >= 0 && b >= 0 ? order.slice(Math.min(a, b), Math.max(a, b) + 1) : [key]) if (on) next.add(k); else next.delete(k);
        return next;
      });
    },
  }), [go, tasksPlace]);

  // ---------------------------------------------------------------- copying
  const scopeLabel = room.scope.kind === "personal" ? "" : oneLine(room.scope.label.project ?? room.scope.label.workspace ?? "");
  const copy = async (what: readonly Row[]) => {
    const ok = await copyText(copyWords(what, lib.order, scopeLabel ? `in ${scopeLabel}` : "", Date.now()), () => alive.current);
    if (alive.current) setSaid(ok ? { text: what.length === 1 ? "1 card copied" : `${what.length} cards copied` } : { text: "It could not be copied.", bad: true });
  };
  useEffect(() => { if (!said || said.bad) return; const t = setTimeout(() => setSaid(null), 5000); return () => clearTimeout(t); }, [said]);

  // ---------------------------------------------------------------- keys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target, typing = t instanceof HTMLElement && (t.isContentEditable || (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "checkbox") || ["TEXTAREA", "SELECT"].includes(t.tagName));
      if (e.defaultPrevented || e.isComposing || typing || document.querySelector('[role="menu"], [role="alertdialog"], .mini-dialog')) return;
      const key = e.key.toLowerCase(), plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (plain && !e.shiftKey && e.key === "/") { e.preventDefault(); search.current?.querySelector<HTMLInputElement>("input")?.focus(); return; }
      const row = t instanceof Element ? t.closest<HTMLElement>(".lib-row") : null, id = row?.dataset.key;
      if (!row || !id) return;
      if (plain && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const every = [...(scroller.current?.querySelectorAll<HTMLElement>(".lib-row .lib-open") ?? [])], i = every.findIndex((el) => row.contains(el));
        const to = every[i + (e.key === "ArrowDown" ? 1 : -1)];
        if (to) { e.preventDefault(); to.focus(); }
      } else if (plain && key === "x") { e.preventDefault(); act.pick(id, e.shiftKey); }
      else if (plain && key === "t" && !e.shiftKey) {
        const r = now_.current.byKey.get(id);
        if (r?.task?.state === "made") { e.preventDefault(); act.task(r.task.task); } else if (r && making) { e.preventDefault(); act.make(id); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [act, making]);

  // The button that brought more rows goes with its press: the keyboard goes to the first of them.
  const next = useRef<string | undefined>();
  useLayoutEffect(() => {
    const to = next.current;
    next.current = undefined;
    if (to) scroller.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(to)}"] .lib-open`)?.focus();
  }, [opened, groups]);
  const more = useCallback((key: string, first: string | undefined) => { next.current = first; setOpened((o) => new Set(o).add(key)); }, []);

  const on = looking(look), few = shown.length <= SHOW_ALL && on, first = lib.read === 0 && lib.reading, total = sessionCount(list), beside = narrowed(look);
  const status = lib.reading && lib.read < lib.toRead ? `Reading ${lib.read} of ${lib.toRead} sessions…`
    : `From ${lib.read === 1 ? "1 session" : `${lib.read} sessions`}${scopeLabel ? ` in ${scopeLabel}` : ""}`;
  const visible = grouped.slice(0, few ? undefined : groups);
  const personOptions = [{ value: "", label: "Anyone" }, ...people.map((p) => ({ value: p.key, label: `${p.name} (${p.n})` })), ...(look.person !== null && !people.some((p) => p.key === look.person) ? [{ value: look.person, label: "One person" }] : [])];

  return (
    <div ref={box} class="creative-app library" role="dialog" aria-modal="true" aria-labelledby="library-title" tabIndex={-1}>
      <header class="bar">
        <span class="lib-back-slot"><IconButton icon="left" label="All sessions" onClick={onClose} /></span>
        <div class="heading">
          <h1 id="library-title">{LIBRARY_TITLE}</h1>
          <p class="muted" role="status">{lib.reading && lib.read < lib.toRead && <Spinner size={12} label="" />}{status}</p>
        </div>
        <span class="grow" />
        <IconButton icon="refresh" label="Read the sessions again" disabled={lib.reading} onClick={() => lib.again()} />
        {rows.length > 0 && <Button size="sm" icon="copy" disabled={shown.length === 0} title="Copy what is shown as a list" onClick={() => { void copy(shown); }}>Copy</Button>}
      </header>
      <div ref={scroller} class="lib-scroll">
        {rows.length > 0 && <Numbers tally={tally} all={kinds} chosen={look.outcome} onChoose={(outcome) => change({ outcome })} />}
        {rows.length > 0 && (
          <div class="lib-tools">
            <search ref={search} class="lib-search">
              <Field ariaLabel="Search decisions and actions" placeholder="Search" icon="search" value={look.words} onInput={(v) => change({ words: v.slice(0, LIMITS.title) })}
                trailing={look.words === "" ? <span class="kbd key-hint" aria-hidden="true" title="Press / to search">/</span> : undefined} />
              <span class="lib-filter-toggle"><Button size="sm" kind="ghost" icon="filter" expanded={filters} onClick={() => setFilters(!filters)}>{beside ? `Filters (${beside})` : "Filters"}</Button></span>
            </search>
            <div class="lib-filters" data-open={filters || beside > 0 ? "" : undefined}>
              {(people.length > 1 || look.person !== null) && <Select ariaLabel="Person" value={look.person ?? ""} options={personOptions} onChange={(v) => change({ person: v || null })} />}
              <Select<State> ariaLabel="Open or done" value={look.state} options={STATES.map((v) => ({ value: v, label: STATE_TEXT[v] }))} onChange={(state) => change({ state })} />
              <Select<Time> ariaLabel="When" value={look.time} options={TIMES.map((v) => ({ value: v, label: TIME_TEXT[v] }))} onChange={(time) => change({ time })} />
              <Select<GroupBy> ariaLabel="Group" value={by} options={GROUPS.map((v) => ({ value: v, label: GROUP_TEXT[v] }))} onChange={(v) => { setBy(v); keepGroup(v); setOpened(new Set()); setGroups(GROUPS_SHOWN); }} />
            </div>
          </div>
        )}
        <div class="lib-line"><p class={on && shown.length > 0 ? "lib-count muted" : "sr-only"} role="status">{!on ? "" : shown.length === 0 ? "Nothing matches" : `${shown.length} of ${rows.length} shown`}{on && shown.length > 0 && <> <LinkButton size="inline" onClick={clear}>Show all</LinkButton></>}</p></div>

        {first && rows.length === 0 && <div class="lib-wait" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i}><Skeleton height={14} width={180} radius={7} /><Skeleton height={56} radius={12} /><Skeleton height={56} radius={12} /></div>)}</div>}
        {visible.map((g) => <Group key={g.key} g={g} by={by} ids={ids} titles={titles} find={find} picked={picked} canMake={!!making} waiting={waiting} act={act} all={few} opened={opened.has(g.key)} onMore={more} onSession={(s) => go(s.session, g.rows[0]?.key ?? "")} now={now} />)}
        {grouped.length > visible.length && <div class="lib-foot"><Button size="sm" onClick={() => { next.current = grouped[visible.length]?.rows[0]?.key; setGroups(groups + GROUPS_SHOWN); }}>{`Show ${Math.min(GROUPS_SHOWN, grouped.length - visible.length)} more ${by === "session" ? "sessions" : "groups"}`}</Button></div>}

        {rows.length > 0 && shown.length === 0 && <Empty icon="search" level={2} title="Nothing matches" sub={look.state === "open" ? "Nothing here is still open." : "No card has those words, or was written by them then."} action={<Button size="sm" onClick={clear}>Show all</Button>} />}
        {rows.length === 0 && !lib.reading && (
          <Empty icon="flag" level={2} title="Nothing decided yet" sub="What a session decides, its actions, its questions and what is to change show up here." action={<Button size="sm" onClick={onClose}>All sessions</Button>} />
        )}
        {(lib.failed > 0 || lib.older > 0) && !lib.reading && (
          <div class="lib-foot">
            {lib.failed > 0 && <p class="muted">{lib.failed === 1 ? "1 session could not be read." : `${lib.failed} sessions could not be read.`} <LinkButton size="inline" onClick={() => lib.again()}>Try again</LinkButton></p>}
            {lib.older > 0 && <><p class="muted">{`The newest ${lib.toRead} of ${total} sessions are here.`}</p><Button size="sm" onClick={lib.readOlder}>Read older sessions</Button></>}
          </div>
        )}
      </div>
      <div class="lib-dock">
        {said ? <p class="lib-said" data-bad={said.bad ? "" : undefined} role={said.bad ? "alert" : "status"}><Icon name={said.bad ? "warn" : "check"} size={14} />{said.text}{said.bad && <IconButton icon="x" size={14} label="Dismiss" onClick={() => setSaid(null)} />}</p> : null}
        {chosen.length > 0 && (
          <div class="lib-picked" role="toolbar" aria-label="Selected cards">
            <span class="lib-picked-n">{chosen.length === 1 ? "1 selected" : `${chosen.length} selected`}</span>
            {mayMake && <Button size="sm" kind="primary" icon="kanban" haspopup="dialog" onClick={() => sheet.open(new Set(chosen.map((r) => r.key)))}>Make tasks</Button>}
            <Button size="sm" icon="copy" onClick={() => { void copy(chosen); }}>Copy</Button>
            {chosen.length < shown.length && shown.length <= NEXT_LIMITS.tasks && <Button size="sm" kind="ghost" onClick={() => setPicked(new Set(shown.map((r) => r.key)))}>{`Select all ${shown.length}`}</Button>}
            <IconButton icon="x" label="Clear the selection" onClick={() => setPicked(new Set())} />
          </div>
        )}
      </div>
      {sheet.sheet}
    </div>
  );
}
