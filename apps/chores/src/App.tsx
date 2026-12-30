import { saveCsv, saveIcs } from "@mini/bring/save";
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineId, mineKey } from "@mini/sdk/linked";
import { onStartWith } from "@mini/sdk/startWith";
import { Badge, Button, EmptyPanel, ErrorNote, IconButton, LinkButton, MenuItem, MenuSep, Popover, Segmented, Skeleton } from "@mini/kit";
import { LeftForm } from "@mini/kit/src/keptForm";
import { useWide } from "@mini/kit/src/useWide";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { ChoreForm, ChorePage, ImportChores, SharedChores, YearDialog } from "./later";
import type { FormValues, StartsWith } from "./ChoreForm";
import { capital } from "./days";
import { ChoreMenu, type MenuAsk, type MenuAt } from "./ChoreMenu";
import { ALL } from "./ChorePage";
import type { ChoreFields, ChoreRow } from "./core";
import { DeletedDialog } from "./DeletedDialog";
import { EntryDialog } from "./EntryDialog";
import type { Idea } from "./ideas";
import { IdeasDialog } from "./IdeasDialog";
import { leftOff, smallForm } from "./leftOff";
import { FilteredList, focusRow, Frame, Summary, useMessages } from "./parts";
import { PutOffDialog } from "./PutOffDialog";
import { clock } from "./remind";
import { RemindDialog, useReminder } from "./RemindDialog";
import { ShareDialog } from "./ShareDialog";
import { movedTo, shareOwn } from "./shareOwn";
import { waitsFor } from "./shared";
import { focusLine, StartLine } from "./StartLine";
import { chores, useChores, type Loaded } from "./useChores";
import { useShared, type Shared } from "./useShared";
import { useTeam } from "./useTeamRoom";
import type { Entry, Undo } from "./worker";

const TITLE = "Chores";
const IN_THE_WAY = "Finish or close what is open in Chores first.";
type Open = { kind: "add"; start?: StartsWith } | { kind: "edit"; row: ChoreRow } | { kind: "done-on"; row: ChoreRow } | { kind: "put-off"; row: ChoreRow } | { kind: "entry"; row: ChoreRow; entry: Entry; noting?: boolean } | { kind: "share"; row: ChoreRow } | { kind: "ideas" } | { kind: "year" } | { kind: "remind" } | { kind: "deleted" } | { kind: "import"; brought?: BroughtFile[] };

const choreOf = (params: unknown): string | null => {
  const id = (params as { chore?: unknown } | null | undefined)?.chore;
  return typeof id === "string" ? id : null;
};
/** A shared chore that the widget or the launcher names. */
const sharedOf = (params: unknown): string | null => {
  const id = (params as { shared?: unknown } | null | undefined)?.shared;
  return typeof id === "string" && id ? id : null;
};
type Side = "yours" | "shared";
const sideOf = (params: unknown): Side => ((params as { side?: unknown } | null | undefined)?.side === "shared" || sharedOf(params) ? "shared" : "yours");

export function App() {
  const own = useChores();
  const [workspace, setWorkspace] = useState(mini.context.workspace);
  useEffect(() => mini.on("context", () => setWorkspace(mini.context.workspace)), []);
  const team = useTeam(workspace);
  const shared = useShared(team, own.list?.today ?? "");
  const [side, setSide] = useState<Side>(() => sideOf(mini.view?.params));
  // Kept here and not on one side, so a change made in Settings reaches Mini's schedule whichever list is in front.
  const reminding = useReminder();
  /** A chore of the person's own that the widget, the launcher or a link asked for. */
  const [asked, setAsked] = useState(() => choreOf(mini.view?.params));
  /** A shared chore the widget, the launcher or a teammate's link asked for, until the list is here. */
  const [wanted, setWanted] = useState(() => sharedOf(mini.view?.params));
  /** A form is open, and something may be half written in it: a link, a widget or the launcher does not take its place. A chore's own page makes room. */
  const inTheWay = (): boolean => { const on = !!document.querySelector('[role="dialog"] :is(input, textarea, select)'); if (on) mini.ui.toast(IN_THE_WAY); return on; };
  useEffect(() => mini.on("params", (p) => { const id = choreOf(p); if ((id || sideOf(p) === "shared") && inTheWay()) return; if (id) { setSide("yours"); setAsked(id); } else if (sideOf(p) === "shared") { setSide("shared"); setWanted(sharedOf(p)); } }), []);
  /** One of the person's own chores, from what it is linked to in another app, until the list is here. */
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => mini.shared?.onOpen((key) => {
    if (inTheWay()) return;
    const id = mineId(key);
    setSide(id === null ? "shared" : "yours"); setWanted(id === null ? key : null); setLinked(id);
  }), []);
  // A file chosen in Mini's "Bring something in" opens the import of the person's own list; something half written stays.
  const [brought, setBrought] = useState<BroughtFile[] | null>(null);
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    if (windowOpen()) return IN_THE_WAY;
    setSide("yours");
    setBrought(files);
  });
  const yourTurn = shared?.list?.filter((c) => waitsFor(c, shared.me.id)).length ?? 0;
  // In a personal workspace there is nobody to share with, and nothing here says so.
  const switcher = shared && <Segmented label="Whose chores" value={side} onChange={setSide} items={[
    { value: "yours", label: "Yours" }, { value: "shared", label: <><span class="ch-place">{shared.place}</span>{yourTurn > 0 && <span class="ch-yours"><Badge>{yourTurn}</Badge><span class="sr-only"> waiting for you</span></span>}</> }]} />;
  return shared && side === "shared"
    ? <SharedChores key={team?.key} shared={shared} today={own.list?.today ?? ""} switcher={switcher} reminding={reminding} own={own.list?.chores ?? []} onShareOwn={(rows) => shareOwn(rows, shared, own.reload)} wanted={wanted} onWanted={() => setWanted(null)} />
    : <OwnChores own={own} shared={shared} switcher={switcher} reminding={reminding} asked={asked} onAsked={() => setAsked(null)} linked={linked} onLinked={() => setLinked(null)} onMoved={(key) => { setSide("shared"); setWanted(key); }} brought={brought} onBrought={() => setBrought(null)} />;
}

function OwnChores({ own: { list, version, error, reload }, shared, switcher, reminding: [reminder, setReminder], asked, onAsked, linked, onLinked, onMoved, brought, onBrought }: {
  own: Loaded; shared?: Shared; switcher: ComponentChildren; reminding: ReturnType<typeof useReminder>; asked: string | null; onAsked: () => void; linked: string | null; onLinked: () => void; onMoved: (key: string) => void; brought: BroughtFile[] | null; onBrought: () => void;
}) {
  const wide = useWide();
  const [openId, setOpenId] = useState(asked);
  /** The newest one added, which a search or a place never hides. */
  const [added, setAdded] = useState("");
  const [dialog, setDialog] = useState<Open | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const { held, hold, say: tell, drop, failed, attempt, stack } = useMessages();
  /** The place the list shows, "" for all. */
  const place = useRef("");
  /** The message of the last import. */
  const imported = useRef(0);
  const say = (text: string, sub?: string, undo?: Undo | null, holds?: string, beside?: { label: string; run: () => void }) => tell(text, sub, !undo ? undefined : (async () => {
    let said: string | undefined;
    // Taking an import back says what stayed, because the person had done or changed it.
    try { const r = await mini.call<{ message?: string } | undefined>(undo.action, undo.input); if (undo.action === "chores.import.undo.v1") said = r?.message; } finally { await reload(); }
    if (said) tell(said);
  }), holds, beside);

  useEffect(() => { if (brought) { setDialog({ kind: "import", brought }); onBrought(); } }, [brought]);
  useEffect(() => { if (asked) { setOpenId(asked); onAsked(); } }, [asked]);
  useEffect(() => {
    if (linked === null || !list) return;
    onLinked();
    if (list.chores.some((c) => c.id === linked)) { setOpenId(linked); return; }
    void movedTo(linked).catch(() => null).then((key) => (key ? onMoved(key) : failed(new Error("That chore is not there any more."))));
  }, [linked, list]);
  useEffect(() => { if (list) mini.ui.setTitle(TITLE, !list.chores.length ? undefined : list.due ? `${list.due} due` : "Nothing due"); }, [list]);
  // Nothing of a person's own list has a name for anyone else.
  useEffect(() => { mini.shared?.show(null); }, []);

  // Nothing here yet: the line for the first chore has the keyboard, and stays for the next ones until Chores is opened again.
  const none = !!list && !list.chores.length, [starting, setStarting] = useState(false), [startAsked, setStartAsked] = useState(false);
  useEffect(() => onStartWith(mini, "first", () => setStartAsked(true)), []);
  useEffect(() => { if (none) setStarting(true); if (none || starting) focusLine(); }, [none]);
  useEffect(() => { if (startAsked && list) { setStartAsked(false); if (none && !dialog) focusLine(); } }, [startAsked, list]);

  const rows = list?.chores ?? [];
  const today = list?.today ?? "";
  const open = rows.find((r) => r.id === openId);
  useEffect(() => { mini.shared?.linkable?.(open ? { key: mineKey(open.id), title: open.name } : null); }, [open?.id, open?.name]);
  useEffect(() => () => mini.shared?.linkable?.(null), []);

  function done(row: ChoreRow) {
    if (held.has(row.id)) return;
    hold(row.id, row);
    void attempt(async () => {
      try {
        const r = await chores.call("chores.done.v1", { id: row.id });
        await reload();
        say(`Marked done: ${row.name}`, capital(r.chore.when), r.undo, row.id, { label: "Add a note", run: () => { hold(row.id); setDialog({ kind: "entry", row, entry: { date: r.date }, noting: true }); } });
      } catch (e) { hold(row.id); throw e; }
    });
  }
  const setPaused = (row: ChoreRow, paused: boolean) => attempt(async () => {
    const r = await chores.call("chores.update.v1", { id: row.id, paused });
    await reload();
    say(paused ? `Paused: ${row.name}` : `On again: ${row.name}`, paused ? "It is not due until you turn it on again." : capital(r.chore.when), r.undo);
  });
  function ask(what: MenuAsk, row: ChoreRow) {
    hold(row.id); // anything else done to it ends the wait in its old place
    if (what === "done-on" || what === "put-off" || what === "edit" || what === "share") { setDialog({ kind: what, row }); return; }
    if (what === "ask-hand" || what === "help" || what === "note" || what === "on-it" || what === "not-on-it") return; // only of a shared one
    if (what === "pause") { void setPaused(row, row.status !== "paused"); return; }
    void attempt(async () => {
      if (what === "delete") {
        const r = await chores.call("chores.delete.v1", { id: row.id });
        if (openId === row.id) setOpenId(null);
        await reload();
        say(`Deleted: ${row.name}`, undefined, r.undo);
        return;
      }
      if (what === "not-today") {
        const r = await chores.call("chores.entry.remove.v1", { id: row.id, date: today });
        await reload();
        say(`Not done today: ${row.name}`, capital(r.chore.when), r.undo);
        return;
      }
      const r = await chores.call("chores.putoff.v1", { id: row.id, ...(what === "put-back" ? { clear: true } : { by: what }) });
      await reload();
      say(`${capital(r.chore.when)}: ${row.name}`, undefined, r.undo);
    });
  }

  // Each of these closes its dialog once the change is kept; a problem stays in the dialog, beside what was typed.
  /** `changed`: of one that is there already, only what the form changed. The Agent or another window may have changed the rest while it was open. */
  async function saveChore(v: FormValues, row?: ChoreRow, again = false, changed: ChoreFields = {}) {
    const r = await (row ? chores.call("chores.update.v1", { id: row.id, ...changed }) : chores.call("chores.add.v1", v));
    if (!again) setDialog(null);
    await reload();
    if (row) say(`Saved: ${r.chore.name}`, capital(r.chore.when), r.undo);
    else { setAdded(r.chore.id); say(`Added: ${r.chore.name}`, capital(r.chore.when), r.undo); }
  }
  async function savePutOff(row: ChoreRow, to: string) {
    const r = await chores.call("chores.putoff.v1", { id: row.id, to });
    setDialog(null);
    await reload();
    say(`${capital(r.chore.when)}: ${row.name}`, undefined, r.undo);
  }
  async function saveDone(row: ChoreRow, date: string, note: string) {
    const r = await chores.call("chores.done.v1", { id: row.id, date, note });
    setDialog(null);
    await reload();
    say(r.already ? `Already in the history: ${row.name}` : `Marked done: ${row.name}`, capital(r.chore.when), r.undo);
  }
  async function saveEntry(row: ChoreRow, entry: Entry, change: { to: string; note: string } | null, noting = false) {
    const at = { id: row.id, date: entry.date };
    const r = await (change ? chores.call("chores.entry.update.v1", { ...at, ...change }) : chores.call("chores.entry.remove.v1", at));
    hold(row.id);
    setDialog(null);
    await reload();
    say(noting ? `Note kept: ${row.name}` : change ? `Entry changed: ${row.name}` : `Entry removed: ${row.name}`, capital(r.chore.when), r.undo);
  }
  async function share(row: ChoreRow) {
    if (!shared) return;
    const r = await shareOwn([row], shared, reload);
    setDialog(null);
    if (openId === row.id) setOpenId(null);
    tell(`Shared with ${shared.place}: ${row.name}`, undefined, r.back);
  }
  async function addIdeas(ideas: Idea[]) {
    const r = await chores.call("chores.addmany.v1", { chores: ideas });
    setDialog(null);
    setAdded(r.added[0]?.id ?? "");
    await reload();
    say(r.added.length === 1 ? `Added: ${r.added[0]?.name}` : `Added ${r.added.length} chores`, "Open one to say when it was last done.", r.undo);
  }

  const exportAs = (format: "csv" | "ics") => attempt(async () => {
    const f = await chores.call("chores.export.v1", { format });
    if (format === "ics" && !f.count) throw new Error("Every chore is paused, so there is nothing for a calendar.");
    if (!(format === "csv" ? saveCsv(f.name, f.text) : saveIcs(f.name, f.text))) throw new Error("The file could not be saved from this window.");
    say(`Exported ${f.name}`, format === "ics" ? "Each chore is in it once, on the day it is due next." : undefined);
  });

  const close = () => { const id = openId; setOpenId(null); if (id) requestAnimationFrame(() => focusRow(id)); };
  const page = open && <ChorePage key={open.id} row={open} today={today} version={version} onDone={done} onDoneOn={(row) => setDialog({ kind: "done-on", row })} onResume={(row) => void setPaused(row, false)} onMenu={setMenu} onEntry={(row, entry) => setDialog({ kind: "entry", row, entry })} />;
  const dialogs = dialog && (
    dialog.kind === "add" ? <ChoreForm form="add" start={dialog.start} places={list?.places ?? []} names={rows.map((r) => r.name)} today={today} onSave={(v, _changed, again) => saveChore(v, undefined, again)} onClose={() => setDialog(null)} />
    : dialog.kind === "edit" ? <ChoreForm form={`edit:${dialog.row.id}`} row={dialog.row} places={list?.places ?? []} names={rows.map((r) => r.name)} today={today} onSave={(v, changed) => saveChore(v, dialog.row, false, changed)} onClose={() => setDialog(null)} />
    : dialog.kind === "done-on" ? <EntryDialog form={smallForm("done", dialog.row.id)} name={dialog.row.name} today={today} onSave={(date, note) => saveDone(dialog.row, date, note)} onClose={() => setDialog(null)} />
    : dialog.kind === "put-off" ? <PutOffDialog row={dialog.row} today={today} onSave={(to) => savePutOff(dialog.row, to)} onClose={() => setDialog(null)} />
    : dialog.kind === "entry" ? <EntryDialog form={smallForm("entry", dialog.row.id, dialog.entry.date)} name={dialog.row.name} entry={dialog.entry} noting={dialog.noting} today={today} onSave={(to, note) => saveEntry(dialog.row, dialog.entry, { to, note }, dialog.noting)} onRemove={() => saveEntry(dialog.row, dialog.entry, null)} onClose={() => setDialog(null)} />
    : dialog.kind === "share" ? (shared ? <ShareDialog name={dialog.row.name} shared={shared} onShare={() => share(dialog.row)} onClose={() => setDialog(null)} /> : null)
    : dialog.kind === "ideas" ? <IdeasDialog have={rows.map((r) => r.name)} onAdd={addIdeas} onClose={() => setDialog(null)} />
    : dialog.kind === "year" ? <YearDialog version={version} today={today} onOpen={(id) => { setDialog(null); setOpenId(id); }} onClose={() => setDialog(null)} />
    : dialog.kind === "import" ? <ImportChores brought={dialog.brought} onDone={async (message, undo) => {
        await reload();
        // One import at a time can be taken back: the message of the one before offers nothing any more.
        drop(imported.current);
        imported.current = say(message, undefined, undo);
      }} onFail={failed} onClose={() => setDialog(null)} />
    : dialog.kind === "remind" ? <RemindDialog was={reminder} team={!!shared} onClose={() => setDialog(null)} onSave={async (next) => { await setReminder(next); setDialog(null); say(next.on ? `Reminder on, at ${clock(next.at)}` : "Reminder off"); }} />
    : <DeletedDialog onRestore={async (id) => { await chores.call("chores.restore.v1", { id }); await reload(); }} onClose={() => setDialog(null)} />
  );

  const start = <StartLine have={rows.map((r) => r.name)} today={today} first={!rows.length} onAdd={(v) => saveChore(v)} onForm={() => setDialog({ kind: "add" })} onIdeas={() => setDialog({ kind: "ideas" })} />;
  const next = list?.summary.replace(/^Nothing due\. ?/, "") ?? "";
  return (
    <Frame wide={wide} view={list ? (rows.length ? "list" : "empty") : undefined} open={open} page={page} onClose={close} rest={<>
      {menu && <ChoreMenu at={menu} today={today} doneToday={menu.row.doneToday} shareWith={shared?.mayWrite && menu.row.status !== "paused" ? shared.place : undefined} onAsk={ask} onClose={() => setMenu(null)} />}
      {more && <Popover x={more.x} y={more.y} width={250} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="chart" onClick={() => { setMore(null); setDialog({ kind: "year" }); }}>The year</MenuItem>
        <MenuItem icon="list" onClick={() => { setMore(null); setDialog({ kind: "ideas" }); }}>Ideas</MenuItem>
        <MenuItem icon="bell" check={reminder.on} onClick={() => { setMore(null); setDialog({ kind: "remind" }); }}>Remind me in the morning</MenuItem>
        {(list?.deleted ?? 0) > 0 && <MenuItem icon="trash" onClick={() => { setMore(null); setDialog({ kind: "deleted" }); }}>Deleted chores</MenuItem>}
        <MenuSep />
        <MenuItem icon="upload" onClick={() => { setMore(null); setDialog({ kind: "import" }); }}>Import chores</MenuItem>
        <MenuItem icon="download" onClick={() => { setMore(null); void exportAs("csv"); }}>Export as CSV</MenuItem>
        <MenuItem icon="cal" onClick={() => { setMore(null); void exportAs("ics"); }}>Export to a calendar</MenuItem>
      </Popover>}
      {dialogs}
      {stack}
    </>}>
      {!list ? (error ? <EmptyPanel fill kind="error" title="Your chores could not be read" body={error} action={{ label: "Try again", onClick: () => void reload() }} /> : <div aria-hidden="true" class="ch-wait"><Skeleton width="40%" height={24} /><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /></div>)
        : <>
          {switcher}
          {error && <ErrorNote error={error} />}
          <LeftForm key={mini.context?.workspace} host={mini} what="a chore" busy={!!dialog} nameOf={(id) => rows.find((r) => r.id === id)?.name}
            onGoOn={(id) => { const row = rows.find((r) => r.id === id); setDialog(row ? { kind: "edit", row } : { kind: "add" }); }}
            other={(form) => leftOff(form, (id) => rows.find((r) => r.id === id)?.name, (kind, id, day) => {
              const row = rows.find((r) => r.id === id);
              if (!row) return;
              if (kind === "done") { setDialog({ kind: "done-on", row }); return; }
              void attempt(async () => { const entry = (await chores.call("chores.last.v1", { id, limit: ALL })).history.find((e) => e.date === day); if (entry) setDialog({ kind: "entry", row, entry }); });
            })} />
          {rows.length === 0 ? (
            <EmptyPanel fill level={2} icon="sync" title="When did I last do that?" body="Add the things you do every so often. Chores remembers when each was done and says when it is due again.">
              <div class="ch-first">{start}
              <p class="muted ch-import">{"Do you have a list already? "}<LinkButton size="inline" onClick={() => setDialog({ kind: "import" })}>Import it</LinkButton></p>
              {list.deleted > 0 && <Button size="sm" kind="ghost" onClick={() => setDialog({ kind: "deleted" })}>Deleted chores</Button>}</div>
            </EmptyPanel>
          ) : <>
            <Summary due={list.due} text={list.summary} next={next}>
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "add", start: { place: place.current } })}>Add chore</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: r.right - 250, y: r.bottom + 4 }); }} />
            </Summary>
            <FilteredList rows={rows} added={added} places={list.places} above={list.due ? "" : next} held={held} openId={wide ? openId : null} onOpen={(r) => setOpenId(r.id)} onDone={done} onResume={(r) => void setPaused(r, false)} onMenu={setMenu} onAdd={(name) => setDialog({ kind: "add", start: { name, place: place.current } })} onPlace={(p) => { place.current = p; }} />
            {starting && start}
          </>}
        </>}
    </Frame>
  );
}
