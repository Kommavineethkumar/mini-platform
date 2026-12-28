// The chores of the team in front: the same list as one's own, with whose turn each is and who did it last.
import { mini } from "@mini/sdk";
import { AskForAccess, Button, EmptyPanel, IconButton, MenuItem, Popover, Skeleton } from "@mini/kit";
import { formIn, LeftForm } from "@mini/kit/src/keptForm";
import { useWide } from "@mini/kit/src/useWide";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AheadDialog } from "./AheadDialog";
import { AwayDialog } from "./AwayDialog";
import { ChoreForm, type FormValues, type StartsWith } from "./ChoreForm";
import type { ListedChore } from "./ChoreList";
import { ChoreMenu, type MenuAsk, type MenuAt } from "./ChoreMenu";
import { nextRow, summaryText, type ChoreRow } from "./core";
import { dateText } from "./days";
import { DeletedDialog } from "./DeletedDialog";
import { EntryDialog } from "./EntryDialog";
import { HandDialog } from "./HandDialog";
import type { Idea } from "./ideas";
import { IdeasDialog } from "./IdeasDialog";
import { LatelyDialog } from "./LatelyDialog";
import { leftOff, smallForm } from "./leftOff";
import { NoteDialog } from "./NoteDialog";
import { FilteredList, focusRow, Frame, Summary, useMessages } from "./parts";
import { PutOffDialog } from "./PutOffDialog";
import { clock } from "./remind";
import { RemindDialog, type useReminder } from "./RemindDialog";
import { type Away, doneWhen, handFor, helping, lastText, noteText, onItFor, partsText, thanksForMe, turnText, waitsFor, type SharedChore, type SharedDone } from "./shared";
import { SharedPage } from "./SharedPage";
import { ShareSomeDialog } from "./ShareSomeDialog";
import { LIST, show } from "./told";
import type { Back, Shared } from "./useShared";

type Open = { kind: "add"; start?: StartsWith } | { kind: "ideas" } | { kind: "some" } | { kind: "edit"; id: string; was: SharedChore } | { kind: "done-on"; id: string } | { kind: "put-off"; id: string } | { kind: "ask-hand"; id: string } | { kind: "note"; id: string } | { kind: "entry"; id: string; entry: SharedDone; noting?: boolean } | { kind: "gone" } | { kind: "away" } | { kind: "ahead" } | { kind: "lately" } | { kind: "remind" };

/** What the row says of a shared chore: who did it last, whose turn it is, and what the others said. */
export function listed(c: SharedChore, me: string, today: string): ListedChore {
  const turn = turnText(c, me), last = lastText(c, me), thanked = thanksForMe(c, me, today), parts = partsText(c), note = noteText(c, me);
  return { ...c.row, ...((c.on ?? c.turn)?.id === me ? { mine: true } : {}), ...(last ? { last } : {}), ...(turn ? { turn, yours: (c.on ?? c.turn)?.id === me } : {}), ...(parts ? { parts } : {}), ...(note ? { note } : {}), ...(thanked ? { thanked } : {}) };
}

export function SharedChores({ shared, today, switcher, reminding: [reminder, setReminder], own, onShareOwn, wanted, onWanted }: { shared: Shared; today: string; switcher: ComponentChildren; reminding: ReturnType<typeof useReminder>; /** One's own chores, and the way to move some of them here. */ own: readonly ChoreRow[]; onShareOwn: (rows: ChoreRow[]) => Promise<{ ids: string[]; back: Back }>; wanted: string | null; onWanted: () => void }) {
  const wide = useWide(), nowShared = useRef(shared); nowShared.current = shared;
  const [openId, setOpenId] = useState<string | null>(null);
  const [added, setAdded] = useState("");
  /** The place the list shows, "" for all. */
  const place = useRef("");
  const [dialog, setDialog] = useState<Open | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const { held, hold, say, failed, attempt, stack } = useMessages();
  const { list, me, mayWrite, away } = shared;
  const find = (id: string) => list?.find((c) => c.chore.id === id);
  const open = openId ? find(openId) : undefined;
  const rows = (list ?? []).map((c) => listed(c, me.id, today));
  const places = [...new Map(rows.flatMap((r) => (r.place ? [[r.place.toLowerCase(), r.place] as const] : []))).values()].sort();
  const due = rows.filter((r) => r.status === "due").length;

  useEffect(() => { if (list) mini.ui.setTitle("Chores", !rows.length ? undefined : due ? `${due} due` : "Nothing due"); }, [list, due]);
  // Mini draws who else has it open, its discussion and "Hand to a teammate" around the list, or the chore that is open.
  const key = open?.chore.id ?? (list ? LIST : undefined), title = open?.chore.name ?? "Shared chores";
  useEffect(() => { show(key ? { key, title } : null); }, [key, title]);
  useEffect(() => { mini.shared?.linkable?.(open ? { key: open.chore.id, title: open.chore.name } : null); }, [open?.chore.id, open?.chore.name]);
  useEffect(() => () => { show(null); mini.shared?.linkable?.(null); }, []);
  useEffect(() => {
    if (!wanted || !list) return;
    if (wanted === LIST) setOpenId(null); else if (find(wanted)) setOpenId(wanted); else failed(new Error("That chore is not on the shared list any more."));
    onWanted();
  }, [wanted, list]);

  /** `from` is the row as it was drawn, so it keeps its place until the message goes. */
  function done(row: ChoreRow) {
    const c = find(row.id);
    if (!c || held.has(row.id)) return;
    hold(row.id, row);
    void attempt(async () => {
      try {
        const back = await shared.done(c);
        say(`Marked done: ${row.name}`, !c.helps && c.line.length - c.back.size > 1 && c.turn?.id === me.id ? "The turn goes to the next person." : undefined, back, row.id, { label: "Add a note", run: () => { hold(row.id); setDialog({ kind: "entry", id: row.id, entry: { day: today, mine: true, thanks: [] }, noting: true }); } });
      } catch (e) { hold(row.id); throw e; }
    });
  }
  const pause = async (c: SharedChore, yes: boolean) => say(yes ? `Paused for everyone: ${c.chore.name}` : `On again: ${c.chore.name}`, yes ? "Not due until someone turns it on again." : undefined, await shared.pause(c, yes));
  function resume(row: ChoreRow) {
    const c = find(row.id);
    if (c) void attempt(async () => { await pause(c, false); });
  }
  function ask(what: MenuAsk, row: ChoreRow) {
    hold(row.id);
    const c = find(row.id);
    if (!c || what === "share") return;
    if (what === "edit") { setDialog({ kind: what, id: row.id, was: c }); return; }
    if (what === "done-on" || what === "put-off" || what === "ask-hand" || what === "note") { setDialog({ kind: what, id: row.id }); return; }
    void attempt(async () => {
      if (what === "pause") { await pause(c, row.status !== "paused"); return; }
      if (what === "help") { say(helping(c), undefined, await shared.help(c, true)); return; }
      if (what === "on-it" || what === "not-on-it") { say(what === "on-it" ? `You are on it: ${row.name}` : `You are not on it after all: ${row.name}`, undefined, await shared.onIt(c, what === "on-it")); return; }
      if (what === "delete") {
        const back = await shared.takeOff(c);
        if (openId === row.id) setOpenId(null);
        say(`Taken off the shared list: ${row.name}`, undefined, back);
        return;
      }
      if (what === "not-today") { say(`Not done today: ${row.name}`, undefined, await shared.changeDone(c, today, null)); return; }
      const back = await shared.putOff(c, what === "put-back" ? null : what);
      say(what === "put-back" ? `Back on its usual day: ${row.name}` : `Put off for everyone: ${row.name}`, undefined, back);
    });
  }
  /** Runs a dialog's change, then closes it; a problem stays in the dialog. */
  const save = async (text: string, work: Promise<() => Promise<void>>) => { const back = await work; setDialog(null); say(text, undefined, back); };
  /** Refused because somebody changed the same: what was typed stays, and the next time it goes over what is there now. */
  const edit = async (was: SharedChore, changed: Parameters<Shared["edit"]>[1]) => {
    try { return await shared.edit(was, changed); } catch (e) { const id = was.chore.id, now = find(id); if (now) setDialog({ kind: "edit", id, was: now }); throw e; }
  };
  async function add(v: FormValues, _changed: unknown, again?: boolean) { const r = await shared.add(v); if (!again) setDialog(null); setAdded(r.id); say(`Added: ${r.name}`, nowShared.current.offline ? "It is sent once you are back online." : `Everyone in ${shared.place} sees it.`, r.back); }
  async function addIdeas(ideas: Idea[]) {
    const r = await shared.addMany(ideas);
    setDialog(null); setAdded(r.ids[0] ?? "");
    say(ideas.length === 1 ? `Added: ${ideas[0]?.name}` : `Added ${ideas.length} chores`, "Open one to take turns on it.", r.back);
  }
  async function shareSome(some: ChoreRow[]) {
    const r = await onShareOwn(some);
    setDialog(null); setAdded(r.ids[0] ?? "");
    say(some.length === 1 ? `Shared with ${shared.place}: ${some[0]?.name}` : `Shared ${some.length} chores with ${shared.place}`, "Open one to take turns on it.", r.back);
  }
  const tell = (text: string, work: () => Promise<() => Promise<void>>) => void attempt(async () => { const back = await work(); say(text, undefined, back); });

  const tick = (c: SharedChore, part: string, yes: boolean) => void attempt(async () => { const back = await shared.tick(c, part, yes); if (back) say(`Marked done: ${c.chore.name}`, "That was the last part.", back); });

  const iAmBack = async (work: Promise<() => Promise<void>>) => { const planned = !!away && away.from > today; await save(planned ? "You are not away" : "Welcome back", work); };
  const goAway = (a: Away) => save(`Away until ${dateText(a.until, today)}`, shared.setAway(a));

  const at = dialog && "id" in dialog ? find(dialog.id) : undefined;
  const shut = () => setDialog(null);
  /** A paused one is not due for anybody, so it stays. */
  const mayGo = own.filter((r) => r.status !== "paused");
  const dialogs = !dialog ? null
    : dialog.kind === "add" ? <ChoreForm form={formIn("add", shared.listKey)} start={dialog.start} parts="" sub={`Everyone in ${shared.place} sees it and can mark it done.`} places={places} today={today} onSave={add} onClose={shut} />
    : dialog.kind === "ideas" ? <IdeasDialog have={rows.map((r) => r.name)} sharedIn={shared.place} onAdd={addIdeas} onClose={shut} />
    : dialog.kind === "some" ? <ShareSomeDialog own={mayGo} have={rows.map((r) => r.name)} shared={shared} onShare={shareSome} onClose={shut} />
    : dialog.kind === "ahead" ? <AheadDialog shared={shared} today={today} onOpen={(id) => { shut(); setOpenId(id); }} onClose={shut} />
    : dialog.kind === "lately" ? <LatelyDialog shared={shared} today={today} onOpen={(id) => { shut(); setOpenId(id); }} onThank={({ chore, done: h }) => tell(`You thanked ${h.by?.name}`, () => shared.thank(chore, h.day))} onClose={shut} />
    : dialog.kind === "away" ? <AwayDialog away={away} place={shared.place} today={today} onSave={goAway} onClear={() => iAmBack(shared.setAway(null))} onClose={shut} />
    : dialog.kind === "remind" ? <RemindDialog was={reminder} team onClose={shut} onSave={async (next) => { await setReminder(next); shut(); say(next.on ? `Reminder on, at ${clock(next.at)}` : "Reminder off"); }} />
    : dialog.kind === "gone" ? <DeletedDialog title="Taken off the shared list" load={async () => shared.gone.map((g) => ({ id: g.id, name: g.name, when: `taken off ${doneWhen(g.on, today)}` }))} onRestore={shared.bringBack} onClose={shut} />
    : !at ? null
    : dialog.kind === "edit" ? <ChoreForm form={formIn(`edit:${dialog.id}`, shared.listKey)} row={at.row} parts={at.parts.map((p) => p.name).join("\n")} sub={`Changes it for everyone in ${shared.place}.`} places={places} today={today} onSave={(v, changed) => save(`Saved: ${v.name.trim()}`, edit(dialog.was, changed))} onClose={shut} />
    : dialog.kind === "done-on" ? <EntryDialog form={formIn(smallForm("done", dialog.id), shared.listKey)} name={at.chore.name} today={today} onSave={(day, note) => save(`Marked done: ${at.chore.name}`, shared.done(at, day, note))} onClose={shut} />
    : dialog.kind === "put-off" ? <PutOffDialog row={at.row} today={today} onSave={(to) => save(`Put off for everyone: ${at.chore.name}`, shared.putOff(at, { to }))} onClose={shut} />
    : dialog.kind === "ask-hand" ? <HandDialog form={formIn(smallForm("hand", dialog.id), shared.listKey)} name={at.chore.name} place={shared.place} onSave={(note) => save(`You asked for a hand: ${at.chore.name}`, shared.askForHand(at, note))} onClose={shut} />
    : dialog.kind === "note" ? <NoteDialog form={formIn(smallForm("note", dialog.id), shared.listKey)} name={at.chore.name} was={at.notes.find((n) => n.by.id === me.id)?.note} onSave={(note) => save(`Note left: ${at.chore.name}`, shared.leaveNote(at, note))}
        onRemove={() => save(`Note taken away: ${at.chore.name}`, shared.leaveNote(at, null))} onClose={shut} />
    : dialog.kind !== "entry" ? null
    : <EntryDialog form={formIn(smallForm("entry", dialog.id, dialog.entry.day), shared.listKey)} name={at.chore.name} entry={{ date: dialog.entry.day, ...(dialog.entry.note ? { note: dialog.entry.note } : {}) }} noting={dialog.noting} today={today}
        onSave={(day, note) => save(`${dialog.noting ? "Note kept" : "Entry changed"}: ${at.chore.name}`, shared.changeDone(at, dialog.entry.day, { day, note }))}
        onRemove={() => save(`Entry removed: ${at.chore.name}`, shared.changeDone(at, dialog.entry.day, null))} onClose={shut} />;

  const next = nextRow(rows), after = next ? `Next: ${next.name}, ${next.when}` : "", openMenu = mayWrite ? setMenu : () => {};
  // One line at a time, the one that explains most.
  const looks = !shared.offline && !!list && !mayWrite;
  const stuck = shared.offline ? "You are offline. What you change is sent when you are back." : looks ? "You can look at these chores but not change them." : "";
  const absent = !stuck && shared.takesTurns ? away : undefined;
  const notice = !absent ? stuck : absent.from > today ? `You are away from ${dateText(absent.from, today)} until ${dateText(absent.until, today)}. Your turns go to the others.` : `You are away until ${dateText(absent.until, today)}. Your turns go to the others.`;
  const page = open && <SharedPage key={open.chore.id} c={open} shared={shared} today={today} onDone={() => done(listed(open, me.id, today))} onDoneOn={() => setDialog({ kind: "done-on", id: open.chore.id })} onAskHand={() => setDialog({ kind: "ask-hand", id: open.chore.id })} onNote={() => setDialog({ kind: "note", id: open.chore.id })} onOnIt={(what) => ask(what, open.row)} onResume={() => resume(open.row)} onMenu={openMenu} onEntry={(entry) => setDialog({ kind: "entry", id: open.chore.id, entry })} onTell={tell} onTick={(part, yes) => tick(open, part, yes)} />;
  return (
    <Frame wide={wide} view={list ? (rows.length ? "list" : "empty") : undefined} open={open?.chore} page={page} onClose={() => { const id = openId; setOpenId(null); if (id) requestAnimationFrame(() => focusRow(id)); }} rest={<>
      {menu && <ChoreMenu at={menu} today={today} doneToday={!!find(menu.row.id)?.history.some((h) => h.mine && h.day === today)} shared hand={handFor(find(menu.row.id), me.id)} onIt={onItFor(find(menu.row.id), me.id)} onAsk={ask} onClose={() => setMenu(null)} />}
      {more && <Popover x={more.x} y={more.y} width={230} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="users" onClick={() => { setMore(null); setDialog({ kind: "ahead" }); }}>Who does what</MenuItem>
        <MenuItem icon="check" onClick={() => { setMore(null); setDialog({ kind: "lately" }); }}>What got done</MenuItem>
        {mayWrite && <MenuItem icon="list" onClick={() => { setMore(null); setDialog({ kind: "ideas" }); }}>Ideas</MenuItem>}
        {mayWrite && mayGo.length > 0 && <MenuItem icon="share" onClick={() => { setMore(null); setDialog({ kind: "some" }); }}>Share some of yours</MenuItem>}
        {mayWrite && shared.takesTurns && <MenuItem icon="cal" onClick={() => { setMore(null); setDialog({ kind: "away" }); }}>{away ? "Change when you are away" : "Say when you are away"}</MenuItem>}
        <MenuItem icon="bell" check={reminder.on} onClick={() => { setMore(null); setDialog({ kind: "remind" }); }}>Remind me in the morning</MenuItem>
        {mayWrite && shared.gone.length > 0 && <MenuItem icon="trash" onClick={() => { setMore(null); setDialog({ kind: "gone" }); }}>Taken off the list</MenuItem>}
      </Popover>}
      {dialogs}
      {stack}
    </>}>
      {switcher}
        {!list ? (shared.unreachable
          ? <EmptyPanel size="compact" icon="users" announce title="Mini cannot reach your team just now" body="The shared chores show here once it can. Your own are under Yours." />
          : <div aria-hidden="true" class="ch-wait"><Skeleton width="40%" height={24} /><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /></div>)
        : <>
          <div class={absent ? "ch-notice ch-away" : notice ? "ch-notice" : "sr-only"}><p role="status">{notice}{looks && <>{" "}<AskForAccess collab={mini.collab} /></>}</p>
            {absent && (absent.from > today ? <Button size="sm" haspopup="dialog" onClick={() => setDialog({ kind: "away" })}>Change</Button> : <Button size="sm" onClick={() => void attempt(() => iAmBack(shared.setAway(null)))}>I’m back</Button>)}</div>
          {mayWrite && <LeftForm key={shared.listKey} host={mini} list={shared.listKey} what="a chore" busy={!!dialog} nameOf={(id) => find(id)?.chore.name}
            onGoOn={(id) => { const was = id && find(id); setDialog(was ? { kind: "edit", id: was.chore.id, was } : { kind: "add" }); }}
            other={(form) => leftOff(form, (id) => find(id)?.chore.name, (kind, id, day) => {
              if (kind !== "entry") { setDialog({ kind: ({ done: "done-on", hand: "ask-hand", note: "note" } as const)[kind], id }); return; }
              const entry = find(id)?.history.find((h) => h.mine && h.day === day);
              if (entry) setDialog({ kind: "entry", id, entry });
            })} />}
          {rows.length === 0 ? (
            <EmptyPanel fill level={2} icon="users" title="Chores you do together" body={`Everyone in ${shared.place} sees what is due and who did it last. ${mayWrite ? mayGo.length ? "Add one here, or share some of yours." : "Add the first one here." : "Nothing is shared yet."}`}
              action={mayWrite ? { label: "Add shared chore", onClick: () => setDialog({ kind: "add" }), haspopup: "dialog" } : undefined}
              secondary={mayWrite ? { label: "Pick from ideas", onClick: () => setDialog({ kind: "ideas" }), haspopup: "dialog" } : undefined}>
              {mayWrite && mayGo.length > 0 && <Button size="sm" haspopup="dialog" onClick={() => setDialog({ kind: "some" })}>Share some of yours</Button>}
              {mayWrite && shared.gone.length > 0 && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setDialog({ kind: "gone" })}>Taken off the list</Button>}
            </EmptyPanel>
          ) : <>
            <Summary due={due} text={due ? summaryText(rows, today, (list ?? []).filter((c) => waitsFor(c, me.id)).length) : ""} next={after}>
              {mayWrite && <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "add", start: { place: place.current } })}>Add chore</Button>}
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: r.right - 230, y: r.bottom + 4 }); }} />
            </Summary>
            <FilteredList rows={rows} added={added} places={places} above={due ? "" : after} held={held} openId={wide ? openId : null} look={!mayWrite} onOpen={(r) => setOpenId(r.id)} onDone={done} onResume={resume} onMenu={openMenu} onAdd={mayWrite ? (name) => setDialog({ kind: "add", start: { name, place: place.current } }) : undefined} onPlace={(p) => { place.current = p; }} />
          </>}
        </>}
    </Frame>
  );
}
