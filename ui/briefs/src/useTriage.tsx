// What the two inboxes do the same around their own lists (Labs): whose turn each conversation is on, what waits for the reader,
// what is put aside and what came back, the undo of the last one, and the single keys. Each app keeps its own rows and focus.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Address, MailItem, Message } from "@mini/types";
import { conversationTitle, type KindFilter, type Names } from "@mini/sdk/conversations";
import { backWords, placeOf, type Aside } from "./aside";
import { standingOf, type Standing, type Turn } from "./brief";
import { AttentionTabs, KindMenu, NothingWaits, WaitingFirst, turnWords, type Attention, type ChipKind, type Put, type Waiting } from "./Briefs";
import { WithBots } from "./BotLine";
import { useAsides } from "./useAsides";
import type { Bots } from "./useBots";

export interface Triage<C extends MailItem> {
  standings: ReadonlyMap<string, Standing>;
  turnOf: (id: string) => Turn | null;
  /** In the Inbox now, those whose day has come on top. */
  inside: C[];
  away: ReadonlyMap<string, Aside>;
  waiting: Waiting[];
  /** How many wait for someone else. */
  theirs: number;
  place: Put;
  setPlace: (p: Put) => void;
  chipOf: (c: C) => { kind: ChipKind; words: string } | null;
  put: (c: C, how: Aside["how"], until?: number) => void;
  back: (c: C) => void;
  undone: { words: string; undo: () => void } | null;
}

export function useTriage<C extends MailItem>({ on, convs, recents, names, me, scope, workspace, onLost }: {
  on: boolean; convs: readonly C[]; recents: Readonly<Record<string, Message[] | undefined>>; names: Names; me: Address; scope: string; workspace: string; onLost: () => void;
}): Triage<C> {
  // One whose last messages are not here yet says nothing.
  const standings = useMemo(() => {
    const out = new Map<string, Standing>();
    if (on) for (const c of convs) {
      const recent = recents[c.id];
      if (recent?.at(-1)?.seq === c.head) out.set(c.id, standingOf(c, recent, me, names));
    }
    return out;
  }, [on, convs, recents, me, names]);
  const asides = useAsides(on, scope, workspace, onLost);
  const { inside, away, due } = useMemo(() => {
    const inside: C[] = [], away = new Map<string, Aside>(), due = new Set<string>();
    for (const c of convs) {
      const aside = asides.all.get(c.id), place = placeOf(aside, c.head, recents[c.id], me, asides.now);
      if (aside && place === "away") { away.set(c.id, aside); continue; }
      if (place === "due") due.add(c.id);
      inside.push(c);
    }
    // One whose day has come is as new as that moment.
    const at = (c: C) => (due.has(c.id) ? Math.max(c.lastAt, asides.all.get(c.id)?.until ?? 0) : c.lastAt);
    if (due.size) inside.sort((a, b) => at(b) - at(a));
    return { inside, away, due };
  }, [convs, recents, asides.all, asides.now, me]);
  const waiting = useMemo<Waiting[]>(() => inside.flatMap((c) => {
    const ask = standings.get(c.id)?.ask;
    return ask ? [{ c, title: conversationTitle(c, names, me), ask }] : [];
  }), [inside, standings, names, me]);
  const [place, setPlace] = useState<Put>("in");
  useEffect(() => { if (!on) setPlace("in"); }, [on]);

  const [last, setLast] = useState<{ id: string; words: string; was: Aside | null }>();
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => setLast(undefined), 8_000);
    return () => clearTimeout(t);
  }, [last]);
  const turnOf = (id: string) => standings.get(id)?.turn ?? null;
  return {
    standings, turnOf, inside, away, waiting, place, setPlace,
    theirs: inside.filter((c) => turnOf(c.id) === "theirs").length,
    chipOf: (c) => {
      const aside = away.get(c.id), turn = turnOf(c.id);
      if (aside) return { kind: aside.how, words: backWords(aside, asides.now) };
      if (due.has(c.id)) return { kind: "due", words: "Back now" };
      return turn ? { kind: turn, words: turnWords(turn, c, names, me) } : null;
    },
    put: (c, how, until) => {
      const aside: Aside = { how, seq: c.head, at: Date.now(), ...(until === undefined ? {} : { until }) };
      setLast({ id: c.id, was: asides.all.get(c.id) ?? null, words: `${how === "done" ? "Done" : backWords(aside, Date.now())}: ${conversationTitle(c, names, me)}` });
      asides.put(c.id, aside);
    },
    back: (c) => { setLast(undefined); asides.put(c.id, null); },
    undone: last ? { words: last.words, undo: () => { asides.put(last.id, last.was); setLast(undefined); } } : null,
  };
}

/** "8 conversations · 3 for you" */
export function TriageSum({ t }: { t: Triage<MailItem> }) {
  const n = t.inside.length;
  return <p class="brief-sum ell">{n} conversation{n === 1 ? "" : "s"}{t.waiting.length ? ` · ${t.waiting.length} for you` : ""}</p>;
}
export function TriageMenu({ t, convs, kind, onKind, onPlace }: { t: Triage<MailItem>; convs: readonly MailItem[]; kind: KindFilter; onKind: (k: KindFilter) => void; onPlace: () => void }) {
  if (kind === "all" && t.place === "in" && !t.away.size && new Set(convs.map((c) => c.kind)).size < 2) return null;
  const later = [...t.away.values()].filter((a) => a.how === "later").length;
  return <KindMenu value={kind} onChange={(k) => { t.setPlace("in"); onKind(k); }} place={t.place} later={later} done={t.away.size - later} onPlace={(p) => { onPlace(); t.setPlace(p); }} />;
}
export function TriageTabs({ t, value, unread, drafts = 0, onChange }: { t: Triage<MailItem>; value: Attention; unread: number; drafts?: number; onChange: (v: Attention) => void }) {
  if (t.place !== "in") return <div class="brief-place"><b>{t.place === "later" ? "Comes back later" : "Done"}</b><Button size="sm" onClick={() => t.setPlace("in")}>Back to Inbox</Button></div>;
  return <AttentionTabs value={value} counts={{ all: t.inside.length, yours: t.waiting.length, theirs: t.theirs, unread, drafts }} onChange={onChange} />;
}
/** The way back from the last one put aside, at the foot of the list. */
export function TriageUndo({ t }: { t: Triage<MailItem> }) {
  return t.undone && <div class="brief-undo" role="status"><span class="ell">{t.undone.words}</span><Button size="sm" title="Take it back (Z)" onClick={t.undone.undo}>Undo</Button></div>;
}
/** Where a conversation will open: the questions that wait, or that none does. */
export function TriageFirst({ t, convs, names, me, bots, onAsk, onOpen, onLine, onTheirs }: {
  t: Triage<MailItem>; convs: readonly MailItem[]; names: Names; me: Address; onAsk: (id: string, e: MouseEvent) => void; onOpen: (id: string, e: MouseEvent) => void; onTheirs: () => void;
  bots?: Bots; onLine?: (id: string, at: { message: string; line: { start: number } } | null, e: MouseEvent) => void;
}) {
  // Only conversations still here; Board has the others' work.
  const given = bots && onLine ? bots.open.filter((x) => convs.some((c) => c.id === x.conversation)) : [];
  const first = <FirstOf t={t} convs={convs} names={names} me={me} onAsk={onAsk} onOpen={onOpen} onTheirs={onTheirs} />;
  return given.length && onLine ? <div class="brief-firsts">{first}<WithBots rows={given} onOpen={onLine} /></div> : first;
}
function FirstOf({ t, convs, names, me, onAsk, onOpen, onTheirs }: {
  t: Triage<MailItem>; convs: readonly MailItem[]; names: Names; me: Address; onAsk: (id: string, e: MouseEvent) => void; onOpen: (id: string, e: MouseEvent) => void; onTheirs: () => void;
}) {
  if (t.waiting.length) return <WaitingFirst rows={t.waiting} names={names} me={me} onOpen={onAsk} />;
  const rows = convs.flatMap((c) => { const aside = t.away.get(c.id); return aside?.how === "later" ? [{ c, title: conversationTitle(c, names, me), back: t.chipOf(c)?.words ?? "", until: aside.until }] : []; });
  return <NothingWaits rows={rows} theirs={t.theirs} onOpen={onOpen} onTheirs={() => { t.setPlace("in"); onTheirs(); }} />;
}
/** Which conversations a tab shows; a search looks everywhere, so nothing put aside is ever lost. */
export function triageRows<C extends MailItem>(t: Triage<C>, convs: readonly C[], attention: Attention, searching: boolean): readonly C[] {
  if (t.place !== "in") return convs.filter((c) => t.away.get(c.id)?.how === t.place);
  if (attention === "yours" || attention === "theirs") return t.inside.filter((c) => t.turnOf(c.id) === attention);
  return attention === "all" && searching ? convs : t.inside;
}
/** Why a tab is empty, when it is one of these; else null. */
export function triageEmpty(t: Triage<MailItem>, attention: Attention, filtered: boolean): string | null {
  if (t.place === "later") return "Nothing here comes back later.";
  if (t.place === "done") return "Nothing here is done.";
  if (t.away.size && !filtered) return "Nothing left here.";
  if (attention === "yours") return "Nothing waits for your reply here.";
  return attention === "theirs" ? "You are not waiting for anyone here." : null;
}

const typing = (el: Element | null): boolean => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable);

/**
 * J and K through the list, E done, L later, R reply, Z take back: each does what a control on screen does, and stays out of
 * fields, menus and dialogs. After a row goes, the keyboard is on the one that takes its place.
 */
export function useTriageKeys({ on, root, ids, openId, blocked, onDone }: {
  on: boolean; root: () => HTMLElement | null; ids: readonly string[]; openId: string | null; blocked: boolean; onDone: (id: string) => boolean;
}): { leaving: (id: string) => void } {
  const rowAt = (id: string | undefined) => (id === undefined ? undefined : [...(root()?.querySelectorAll<HTMLButtonElement>("button[data-conversation]") ?? [])].find((b) => b.dataset.conversation === id));
  const onward = useRef<string>();
  useLayoutEffect(() => {
    const to = onward.current;
    onward.current = undefined;
    if (to && document.hasFocus() && (document.activeElement === document.body || !document.activeElement?.isConnected)) rowAt(to)?.focus();
  }, [ids, openId]);
  const onKey = useRef<(e: KeyboardEvent) => void>();
  onKey.current = (e) => {
    const step = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || (e.repeat && !step)) return;
    const from = e.target instanceof Element ? e.target : null, box = root();
    if (blocked || !box || typing(from) || document.querySelector('[role="menu"], [role="dialog"]')) return;
    const focused = from?.closest<HTMLElement>("button[data-conversation]")?.dataset.conversation;
    const press = (selector: string) => { const b = box.querySelector<HTMLButtonElement>(selector); b?.click(); return !!b; };
    const move = () => {
      const at = ids.indexOf(focused ?? openId ?? "");
      const row = rowAt(ids[at < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, at + step))]);
      row?.focus();
      return !!row;
    };
    const reply = () => { const field = box.querySelector<HTMLTextAreaElement>("form textarea[role=combobox]"); field?.focus(); return !!field; };
    const id = focused ?? openId;
    const did = step ? move() : e.key === "e" ? !!id && onDone(id) : e.key === "l" ? press(".brief-later button") : e.key === "r" ? reply()
      : e.key === "z" ? press(".brief-held button") || press(".brief-undo button") : false;
    if (did) e.preventDefault();
  };
  useEffect(() => {
    if (!on) return;
    const press = (e: KeyboardEvent) => onKey.current?.(e);
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [on]);
  return { leaving: (id) => { const at = ids.indexOf(id); onward.current = ids[at + 1] ?? ids[at - 1]; } };
}
