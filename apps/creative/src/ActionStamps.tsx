// Action items (Labs: Creative `labsActionItems`; actionItems.ts). What a person sees:
//
// - On a card: a small stamp under its words, the owner's face in their colour and the day ("P · Fri"), pressed on with a
//   rubber-stamp landing when it is made, and a quiet "I'll take it" while no one owns it. A card that reads like an
//   action (labelled Action, or in a meeting's Actions lane) offers "Who's on it?" in the same place.
// - The card's ⋯ menu: "Make it an action" (or "Who and when"), which opens one small card: who does it and by when, both
//   suggested from the card's words, each a single press, written live for everyone.
// - Under the session's lines: the action items tray, "3 action items" with the owners' faces, Send to Tasks, and a list
//   grouped by who does what. When the host ends the session it opens by itself once: what everyone leaves with.
// - Sending: each item becomes its card's one task on the Board (Mini's Tasks, CardTask.tsx), labelled "creative", saying which
//   session it came from; its owner is assigned when the board knows them. On the card, the task's chip then says who, where it
//   stands and when, and takes the stamp's place; the tray and the recap say "In Tasks", and Open takes you to the task in Board.
// - The recap (and the wrap-up, once it shows it): "Action items", one line each with the owner's face, the day and
//   "In Tasks", and Send to Tasks for the rest. Copy summary and Save as file add them after the lanes.
//
// Reduced motion (Settings, else the system) or a hidden frame: nothing moves; the words say the same.
import { createContext, type ComponentChildren, type JSX } from "preact";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, frameHidden, Icon, motionLevel, peerHue, peerInitials, Popover } from "@mini/kit";
import {
  actionCount, actionId, actionItemsLab, byOwner, heldBy, inTasksText, looksLikeAction, newAction, ownerChoices, sentText, TASK_LABEL, toSend,
  type ActionItem, type ActionView, actionsOf,
} from "./actionItems";
import type { BoardMaking, CardTasks } from "./CardTask";
import { oneLine, type Card, type CardView, type Entry, type Item, type Kind, type Person } from "./model";
import type { Room } from "./rooms";
import { RecapRow, type GoToCard } from "./RecapGo";
import { runTasks } from "./taskRun";
import { saidBy, whensOf } from "./cardDays";
import { addressOf, boardPersonOf, dayOf, dueLong, dueWords, isDay, quickDays, type BoardPerson } from "./whoWhen";
import "./actionItems.css";

const EDIT_WIDTH = 300;
/** How long a fresh stamp or a fresh "In Tasks" keeps its landing class. */
const FRESH_MS = 900;

export function useActionItemsLab(): boolean {
  const [on, setOn] = useState(() => { try { return actionItemsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(actionItemsLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** An owner as the Board takes them, or undefined when it does not list them. You are yours on any board, without a list. */
const addressIn = (owner: Person, me: Person, people: readonly BoardPerson[]): string | undefined => {
  if (owner.id === me.id) return "me";
  const p = boardPersonOf(owner, people);
  return p ? addressOf(p.id) : undefined;
};

interface Editing { card: string; room: Room<Item>; actor: string; x: number; y: number; from: HTMLElement | null; guessed: boolean }

export interface ActionItems {
  of(card: string): ActionView | undefined;
  /** A card that reads like an action without being one, or a task. */
  looks(id: string, card: Card): boolean;
  /** What the card's menu offers; null for a card that is a task without having been an action item: the task says who and when. */
  step(card: string): string | null;
  /** The card shows its task's own mark, or is about to: no second one. */
  marked(a: ActionView): boolean;
  /** Make the card an action item (with what its words suggest) if it is not one, and open who and when. */
  edit(card: string, from: HTMLElement | null): void;
  /** This person takes an action item no one owns yet. */
  claim(card: string): void;
  open(task: string): void;
  readonly: boolean; me: Person; today: string; hues: ReadonlyMap<string, number>;
  /** Cards whose stamp has just landed, or just turned to "In Tasks": they play their landing once. */
  fresh: ReadonlyMap<string, "stamp" | "sent">;
  // For the layer.
  actions: ActionView[]; editing: Editing | null; close(): void; set(card: string, change: Partial<Pick<ActionItem, "owner" | "due">>): void; remove(card: string): void;
  send(cards?: string[]): Promise<void>; sending: boolean; said: string; problem: string | null; clearProblem(): void;
  choices: Person[]; ended: boolean; now: number;
  /** The Board is here, and this person can make tasks on it. */
  canSend: boolean;
}

export const ActionItemsContext = createContext<ActionItems | null>(null);
export const useActionItemsHere = (): ActionItems | null => useContext(ActionItemsContext);

const moving = () => motionLevel() === "full" && !frameHidden();

export interface ActionItemsArgs {
  on: boolean; room: Room<Item> | null; entries: readonly Entry<Item>[]; cards: ReadonlyMap<string, CardView>; me: Person;
  here: readonly Person[]; hues: ReadonlyMap<string, number>; kind: Kind; readonly: boolean; ended: boolean;
  /** The cards' tasks, and how one is made; null where this person can make none (CardTask.tsx). */
  tasks: CardTasks; making: BoardMaking | null;
}

/** The session's action items and what can be done with them; null while the lab is off. */
export function useActionItems({ on, room, entries, cards, me, here, hues, kind, readonly, ended, tasks, making }: ActionItemsArgs): ActionItems | null {
  const [now, setNow] = useState(() => Date.now());
  const plain = useMemo(() => new Map([...cards].map(([id, v]) => [id, v.card] as const)), [cards]);
  const actions = useMemo(() => (on ? actionsOf(entries, plain, tasks) : []), [on, entries, plain, tasks]);
  const byCard = useMemo(() => new Map(actions.map((a) => [a.card, a] as const)), [actions]);
  const whens = useRef<ReturnType<typeof whensOf>>(new Map());
  whens.current = useMemo(() => whensOf(entries), [entries]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // Both are new on every render of the session.
  const makingNow = useRef(making), roomNow = useRef(room), canSend = making !== null;
  makingNow.current = making;
  roomNow.current = room;
  const [fresh, setFresh] = useState<ReadonlyMap<string, "stamp" | "sent">>(new Map());
  // A stamp lands for everyone, not only for whoever pressed: each item seen for the first time (after the first look) lands.
  const seen = useRef<Map<string, boolean> | null>(null);
  useEffect(() => {
    if (!on) { seen.current = null; return; }
    const before = seen.current;
    const next = new Map(actions.map((a) => [a.card, a.task !== null] as const));
    seen.current = next;
    if (!before || !moving()) return;
    const landed = new Map<string, "stamp" | "sent">();
    for (const [card, sent] of next) {
      if (!before.has(card)) landed.set(card, "stamp");
      else if (sent && before.get(card) === false) landed.set(card, "sent");
    }
    if (!landed.size) return;
    setFresh((f) => new Map([...f, ...landed]));
    const t = setTimeout(() => setFresh((f) => { const m = new Map(f); for (const k of landed.keys()) m.delete(k); return m; }), FRESH_MS);
    return () => clearTimeout(t);
  }, [on, actions]);
  // "Someone is sending" holds an item for a minute: the screen looks again when that minute is up.
  useEffect(() => {
    const held = actions.map((a) => a.sending?.at).filter((x): x is number => x !== undefined && !Number.isNaN(x));
    if (!held.length) return;
    const t = setTimeout(() => setNow(Date.now()), 15_000);
    return () => clearTimeout(t);
  }, [actions, now]);
  // An editor belongs to the room and person that opened it, even if the same card id is still visible.
  const editingHere = on && !readonly && editing && editing.room === room && editing.actor === me.id && byCard.has(editing.card) ? editing : null;
  useLayoutEffect(() => { if (editing && !editingHere) setEditing(null); }, [editing, editingHere]);

  const writers = useMemo(() => {
    const out = new Map<string, Person>();
    for (const v of cards.values()) if (v.card.by) out.set(v.card.by.id, v.card.by);
    return [...out.values()];
  }, [cards]);
  const choices = useMemo(() => ownerChoices(me, here, writers), [me, here, writers]);
  const today = dayOf(now);

  const write = useCallback(async (item: ActionItem) => {
    if (!room || readonly) return false;
    try { await room.update(actionId(item.card), item); return true; } catch { setProblem("The action item could not be saved. Try again."); return false; }
  }, [room, readonly]);

  const api = useMemo<ActionItems | null>(() => {
    if (!on) return null;
    const people = [...here, ...writers];
    const edit = (card: string, from: HTMLElement | null) => {
      if (!room || readonly) return;
      const r = from?.getBoundingClientRect();
      const at = r ? { x: Math.max(8, Math.min(r.left, window.innerWidth - EDIT_WIDTH - 8)), y: r.bottom + 4 } : { x: 16, y: 96 };
      const have = byCard.get(card);
      if (!have) {
        const c = cards.get(card)?.card;
        if (!c || readonly) return;
        // Who and when it has on the timeline already, else what its words say.
        const had = saidBy(whens.current.get(card)), item = { ...newAction(c, card, people, me, Date.now()), ...had };
        void write(item);
        setEditing({ card, room, actor: me.id, ...at, from, guessed: item.owner !== null || item.due !== null });
        return;
      }
      setEditing({ card, room, actor: me.id, ...at, from, guessed: false });
    };
    const follow = async (task: string, { owner, due }: Partial<Pick<ActionItem, "owner" | "due">>) => {
      const via = makingNow.current, to = !owner ? owner : addressIn(owner, me, via && via.where !== null && owner.id !== me.id ? await via.people() : []);
      if (!via || (owner && !to)) throw new Error("The Board has nobody to give it to.");
      await via.change(task, { ...(due === undefined ? {} : { due }), ...(to === undefined ? {} : { assignee: to }) });
    };
    const set = (card: string, change: Partial<Pick<ActionItem, "owner" | "due">>) => {
      const have = byCard.get(card);
      if (!have) return;
      void write({ ...have.item, ...change });
      // A task already in Tasks follows: the Board's own update, on this person's press, as the task was made.
      if (have.task) follow(have.task.id, change).catch(() => setProblem("Changed here. The task in Tasks still has the old details: change it in Board."));
    };
    const remove = (card: string) => {
      if (!room || readonly) return;
      setEditing(null);
      room.remove(actionId(card)).catch(() => setProblem("The action item could not be removed. Try again."));
    };
    const claim = (card: string) => { const have = byCard.get(card); if (have && !have.owner) set(card, { owner: me }); };
    const send = async (only?: string[]) => {
      const via = makingNow.current;
      if (!room || !via || readonly || sending) return;
      const list = toSend(actions, me.id, Date.now()).filter((a) => !only || only.includes(a.card));
      if (!list.length) return;
      setSending(true); setProblem(null); setSaid("");
      // Who the board can assign: read once; on a board that lists nobody (a personal one), the owner goes in the notes.
      const people = via.where === null ? [] : await via.people().catch(() => []);
      let unassigned = 0;
      const end = await runTasks(list.map((a) => ({ id: a.card, text: a.text, on: true })), async (card) => {
        const { owner, due } = list.find((a) => a.card === card) as ActionView;
        const to = owner ? addressIn(owner, me, people) : undefined;
        const out = await via.make(card, { labels: [TASK_LABEL], ...(to ? { to } : {}), ...(owner ? { name: owner.name } : {}), ...(due ? { due } : {}) });
        if (out.is === "made" && owner && (!to || out.spare)) unassigned++;
        return out;
      }, () => {}, () => roomNow.current === room);
      setSending(false);
      if (!end) return;
      const failed = end.refused.length, text = sentText(end.made, failed, unassigned, end.taken, [...new Set(end.refused.map((r) => r.why))].join(" "));
      setSaid(text);
      if (failed) setProblem(text);
    };
    return {
      of: (card) => byCard.get(card),
      looks: (id, card) => looksLikeAction(card, kind) && !tasks.task(id),
      step: (card) => (byCard.has(card) ? "Who and when" : tasks.task(card) ? null : "Make it an action"),
      marked: (a) => tasks.shown.has(a.card) || (a.task !== null && tasks.waiting),
      edit, claim, set, remove, send,
      open: tasks.open,
      close: () => { const from = editingHere?.from; setEditing(null); if (from?.isConnected) from.focus(); },
      readonly, me, today, hues, fresh, actions, editing: editingHere, sending, said, problem, clearProblem: () => setProblem(null), choices, ended, now, canSend,
    };
  }, [on, byCard, actions, cards, editingHere, sending, said, problem, fresh, choices, readonly, me, today, hues, here, writers, kind, room, tasks, canSend, write, ended, now]);
  return api;
}

/** A face: the person's initials in their colour here (a steady one of their own when they are not here). */
export const hueOf = (person: Person, hues: ReadonlyMap<string, number>): number =>
  hues.get(person.name.trim()) ?? peerHue([...person.id].reduce((h, ch) => h + ch.charCodeAt(0), 0));

export function Face({ person, hues, size = "sm" }: { person: Person | null; hues: ReadonlyMap<string, number>; size?: "sm" | "md" }) {
  if (!person) return <span class={`ai-face nobody ${size}`} aria-hidden="true">?</span>;
  const hue = hueOf(person, hues);
  return <span class={`ai-face ${size}`} data-peer-hue={hue} aria-hidden="true">{peerInitials(person.name)}</span>;
}

const ownerName = (owner: Person | null, me: string) => (!owner ? "No one yet" : owner.id === me ? "You" : owner.name);

/** The words a stamp says to a screen reader and in its title. */
export function stampLabel(a: Pick<ActionView, "owner" | "due" | "task">, me: string): string {
  const who = a.owner ? (a.owner.id === me ? "you" : a.owner.name) : "no one yet";
  const when = a.due ? `, by ${dueLong(a.due)}` : "";
  return `Action item for ${who}${when}${a.task ? ". In Tasks" : ""}. Change who and when`;
}

/** Under a card's words: its action item's stamp until its task has a mark of its own there (`CardTaskChip`), or "Who's on it?" for a card that reads like an action. */
export function ActionStamp({ card, view }: { card: string; view: Card }) {
  const ai = useActionItemsHere();
  if (!ai) return null;
  const a = ai.of(card);
  if (!a) {
    if (ai.readonly || !ai.looks(card, view)) return null;
    return (
      <div class="ai-row">
        <button type="button" class="ai-ask" onClick={(e) => ai.edit(card, e.currentTarget)}>
          <Icon name="flag" size={12} />Who's on it?
        </button>
      </div>
    );
  }
  if (ai.marked(a)) return null;
  const fresh = ai.fresh.get(card);
  const held = heldBy(a, ai.me.id, ai.now);
  return (
    <div class="ai-row">
      <button
        type="button" data-peer-hue={a.owner ? hueOf(a.owner, ai.hues) : undefined} class={`ai-stamp${a.task ? " sent" : ""}${!a.owner ? " open" : ""}${fresh ? ` fresh-${fresh}` : ""}`}
        aria-label={stampLabel(a, ai.me.id)} title={stampLabel(a, ai.me.id)} disabled={ai.readonly && !a.task}
        onClick={(e) => (ai.readonly ? a.task && ai.open(a.task.id) : ai.edit(card, e.currentTarget))}
      >
        <span class="ai-ink" aria-hidden="true" />
        <Face person={a.owner} hues={ai.hues} />
        <span class="ai-who">{ownerName(a.owner, ai.me.id)}</span>
        {a.due && <span class={`ai-when${a.due < ai.today && !a.task ? " late" : ""}`}><Icon name="cal" size={11} />{dueWords(a.due, ai.today)}</span>}
        {a.task && <span class="ai-in"><Icon name="check" size={11} />In Tasks</span>}
        {held && <span class="ai-in muted">{held.name} is sending…</span>}
      </button>
      {!a.owner && !ai.readonly && (
        <button type="button" class="ai-take" onClick={() => ai.claim(card)}>I'll take it</button>
      )}
    </div>
  );
}

/** The who-and-when card and the action items tray: one mount in the session. */
export function ActionItemsLayer({ cardText }: { cardText: (card: string) => string }) {
  const ai = useActionItemsHere();
  if (!ai) return null;
  return (
    <>
      {ai.actions.length > 0 && <ActionTray ai={ai} cardText={cardText} />}
      {ai.editing && ai.of(ai.editing.card) && <WhoAndWhen ai={ai} item={ai.of(ai.editing.card) as ActionView} at={ai.editing} />}
    </>
  );
}

function WhoAndWhen({ ai, item, at }: { ai: ActionItems; item: ActionView; at: Editing }) {
  const days = quickDays(ai.today);
  const custom = item.due !== null && !days.some((d) => d.day === item.due);
  const pick = (change: Partial<Pick<ActionItem, "owner" | "due">>) => ai.set(item.card, change);
  return (
    <Popover role="dialog" x={at.x} y={at.y} width={EDIT_WIDTH} label="Action item" onClose={ai.close}>
      <div class="ai-edit">
        <p class="ai-edit-card">{oneLine(item.text, 80)}</p>
        <fieldset class="ai-field">
          <legend>Who does it</legend>
          <div class="ai-chips">
            {ai.choices.map((p, i) => (
              <button key={p.id} type="button" class="ai-chip" autofocus={i === 0} aria-pressed={item.owner?.id === p.id} onClick={() => pick({ owner: p })}>
                <Face person={p} hues={ai.hues} />{p.id === ai.me.id ? "Me" : p.name}
              </button>
            ))}
            <button type="button" class="ai-chip" aria-pressed={item.owner === null} onClick={() => pick({ owner: null })}>No one yet</button>
          </div>
        </fieldset>
        <fieldset class="ai-field">
          <legend>By when</legend>
          <div class="ai-chips">
            {days.map((d) => (
              <button key={d.day} type="button" class="ai-chip" aria-pressed={item.due === d.day} title={dueLong(d.day)} onClick={() => pick({ due: d.day })}>{d.label}</button>
            ))}
            <button type="button" class="ai-chip" aria-pressed={item.due === null} onClick={() => pick({ due: null })}>No date</button>
            <label class={`ai-chip ai-date${custom ? " on" : ""}`}>
              <Icon name="cal" size={12} /><span class="sr-only">Another day</span>
              <input type="date" value={item.due ?? ""} min={ai.today} onChange={(e) => { const v = e.currentTarget.value; if (isDay(v)) pick({ due: v }); }} />
            </label>
          </div>
        </fieldset>
        {at.guessed && <p class="ai-guess muted">Filled in from the card's words. Change anything.</p>}
        <div class="ai-edit-foot">
          <Button size="sm" kind="ghost" class="ai-remove" onClick={() => ai.remove(item.card)}>Not an action</Button>
          <span class="grow" />
          {item.task && <Button size="sm" kind="ghost" onClick={() => item.task && ai.open(item.task.id)}><Icon name="kanban" size={14} />Open in Board</Button>}
          <Button size="sm" kind="primary" onClick={ai.close}>Done</Button>
        </div>
      </div>
    </Popover>
  );
}

function ActionTray({ ai, cardText }: { ai: ActionItems; cardText: (card: string) => string }) {
  const [open, setOpen] = useState(false);
  // When the host ends the session, the tray opens once by itself: what everyone leaves with.
  const opened = useRef(false);
  useEffect(() => { if (ai.ended && !opened.current) { opened.current = true; setOpen(true); } }, [ai.ended]);
  const groups = useMemo(() => byOwner(ai.actions, ai.me.id), [ai.actions, ai.me.id]);
  const waiting = toSend(ai.actions, ai.me.id, ai.now);
  const owners = groups.map((g) => g.owner).filter((p): p is Person => p !== null);
  const where = inTasksText(ai.actions);
  const listId = "ai-tray-list";
  return (
    <section class={`ai-tray${ai.ended ? " ended" : ""}${open ? " open" : ""}`} aria-label="Action items">
      <div class="ai-tray-bar">
        <button type="button" class="ai-tray-head" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
          <span class="ai-tray-mark" aria-hidden="true"><Icon name="flag" size={14} /></span>
          <strong>{ai.ended ? `You leave with ${actionCount(ai.actions.length)}` : actionCount(ai.actions.length)}</strong>
          {owners.length > 0 && (
            <span class="ai-faces" aria-hidden="true">{owners.slice(0, 5).map((p) => <Face key={p.id} person={p} hues={ai.hues} />)}</span>
          )}
          {where && <span class="muted"> · {where}</span>}
          <Icon name={open ? "up" : "down"} size={12} />
        </button>
        <span class="grow" />
        {ai.canSend && waiting.length > 0 && (
          <Button size="sm" kind={ai.ended ? "primary" : ""} disabled={ai.sending} onClick={() => void ai.send()}>
            <Icon name="send" size={14} />{ai.sending ? "Sending…" : waiting.length === ai.actions.length ? "Send to Tasks" : `Send ${waiting.length} to Tasks`}
          </Button>
        )}
      </div>
      {open && (
        <ul id={listId} class="ai-groups">
          {groups.map((g) => (
            <li key={g.owner?.id ?? ""} class="ai-group">
              <p class="ai-group-head"><Face person={g.owner} hues={ai.hues} size="md" /><strong>{ownerName(g.owner, ai.me.id)}</strong><span class="muted"> · {g.items.length}</span></p>
              <ul class="ai-items">
                {g.items.map((a, i) => (
                  <li key={a.card} class={`ai-item${a.task ? " sent" : ""}${ai.fresh.get(a.card) === "sent" ? " fresh-sent" : ""}`} style={{ "--i": i } as JSX.CSSProperties}>
                    <span class="ai-item-text">{oneLine(cardText(a.card) || a.text, 90)}</span>
                    {a.due && <span class={`ai-when${a.due < ai.today && !a.task ? " late" : ""}`} title={dueLong(a.due)}>{dueWords(a.due, ai.today)}</span>}
                    {a.task ? (
                      <Button size="sm" kind="ghost" class="ai-open" onClick={() => a.task && ai.open(a.task.id)}><Icon name="check" size={12} />In Tasks</Button>
                    ) : !ai.readonly && (
                      <Button size="sm" kind="ghost" onClick={(e: MouseEvent) => ai.edit(a.card, e.currentTarget as HTMLElement)}>Who and when</Button>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {ai.problem && <p class="ai-problem" role="alert">{ai.problem}</p>}
      <span class="sr-only" role="status">{ai.said}</span>
    </section>
  );
}

/**
 * The recap's action items: who leaves with what, by when, and whether it is in Tasks, with one press to send the rest.
 * It stands alone, so the session's recap and the wrap-up at its end can both show it; with no `ai` it reads the
 * session's own (the context). Nothing while the lab is off or there are no action items.
 */
export function ActionItemsRecap({ ai: given, rowStyle, heading = "Action items", onCard }: {
  /** Goes to an item's card on the board, as every row of the recap does. */
  onCard?: GoToCard;
  ai?: ActionItems | null; rowStyle?: (i: number) => JSX.CSSProperties; heading?: string;
}) {
  const here = useActionItemsHere();
  const ai = given === undefined ? here : given;
  if (!ai || ai.actions.length === 0) return null;
  const waiting = toSend(ai.actions, ai.me.id, ai.now);
  const where = inTasksText(ai.actions);
  return (
    <section class="ai-recap" aria-label={heading}>
      <h3 class="ai-recap-head">
        <span>{heading}</span>{where && <span class="muted ai-recap-where">{where}</span>}
      </h3>
      <ul class="ai-recap-list">
        {ai.actions.map((a, i) => (
          <RecapRow key={a.card} id={a.card} text={a.text} onGo={onCard} class={`ai-recap-item${a.task ? " sent" : ""}${ai.fresh.get(a.card) === "sent" ? " fresh-sent" : ""}`} style={rowStyle?.(i)}>
            <Face person={a.owner} hues={ai.hues} />
            <span class="ai-recap-body">
              <span class="ai-recap-text">{oneLine(a.text, 90) || "A card"}</span>
              <span class="ai-recap-meta muted">
                {ownerName(a.owner, ai.me.id)}
                {a.due && <>{" · "}<span class={a.due < ai.today && !a.task ? "ai-when late" : ""} title={dueLong(a.due)}>{dueWords(a.due, ai.today)}</span></>}
              </span>
            </span>
            {a.task && (
              <Button size="sm" kind="ghost" class="ai-open" aria-label={`Open in Board: ${oneLine(a.text, 60)}`} onClick={() => a.task && ai.open(a.task.id)}>
                <Icon name="check" size={12} />In Tasks
              </Button>
            )}
          </RecapRow>
        ))}
      </ul>
      {ai.canSend && waiting.length > 0 && (
        <p class="ai-recap-send">
          <Button size="sm" disabled={ai.sending} onClick={() => void ai.send()}>
            <Icon name="send" size={14} />{ai.sending ? "Sending…" : waiting.length === ai.actions.length ? "Send to Tasks" : `Send ${waiting.length} to Tasks`}
          </Button>
        </p>
      )}
      {ai.problem && <p class="ai-problem" role="alert">{ai.problem}</p>}
    </section>
  );
}

/** For a session that wraps its board in this: the action items for the cards inside. */
export function ActionItemsScope({ value, children }: { value: ActionItems | null; children: ComponentChildren }) {
  return <ActionItemsContext.Provider value={value}>{children}</ActionItemsContext.Provider>;
}
