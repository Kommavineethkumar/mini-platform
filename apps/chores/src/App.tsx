import { saveCsv, saveIcs } from "@mini/bring/save";
import { mini } from "@mini/sdk";
import { Button, Chip, ChipGroup, EmptyPanel, ErrorNote, Field, IconButton, LinkButton, MenuItem, MenuSep, Popover, Select, Sheet, Skeleton, ToastStack, type StackToast } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ChoreForm, type FormValues } from "./ChoreForm";
import { ChoreList, type Held } from "./ChoreList";
import { ChoreMenu, type MenuAsk, type MenuAt } from "./ChoreMenu";
import { ChorePage } from "./ChorePage";
import type { ChoreRow } from "./core";
import { DeletedDialog } from "./DeletedDialog";
import { EntryDialog } from "./EntryDialog";
import { capital } from "./glances";
import { STARTERS, type Idea } from "./ideas";
import { IdeasDialog } from "./IdeasDialog";
import { ImportChores } from "./ImportChores";
import { chores, explain, useChores, useWide } from "./useChores";
import type { Entry, Undo } from "./worker";

const TITLE = "Chores";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 11;

type Open = { kind: "add"; idea?: Idea } | { kind: "edit"; row: ChoreRow } | { kind: "done-on"; row: ChoreRow } | { kind: "entry"; row: ChoreRow; entry: Entry } | { kind: "ideas" } | { kind: "deleted" } | { kind: "import" };

const choreOf = (params: unknown): string | null => {
  const id = (params as { chore?: unknown } | null | undefined)?.chore;
  return typeof id === "string" ? id : null;
};
const focusRow = (id: string) => document.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)?.focus();

export function App() {
  const { list, version, error, reload } = useChores();
  const wide = useWide();
  const [openId, setOpenId] = useState<string | null>(() => choreOf(mini.view?.params));
  const [dialog, setDialog] = useState<Open | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [held, setHeld] = useState<Held>(new Map());
  const [toasts, setToasts] = useState<(StackToast & { holds?: string })[]>([]);
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState("");
  const toastId = useRef(0);

  useEffect(() => mini.on("params", (p) => { const id = choreOf(p); if (id) setOpenId(id); }), []);
  useEffect(() => { if (list) mini.ui.setTitle(TITLE, !list.chores.length ? undefined : list.due ? `${list.due} due` : "Nothing due"); }, [list]);

  const rows = list?.chores ?? [];
  const today = list?.today ?? "";
  const here = list?.places.some((p) => p === place) ? place : "";
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => (!here || r.place?.toLowerCase() === here.toLowerCase()) && words.every((w) => `${r.name} ${r.place ?? ""} ${r.notes ?? ""}`.toLowerCase().includes(w)));
  }, [rows, query, here]);
  const open = rows.find((r) => r.id === openId);

  const hold = (id: string, row?: ChoreRow) => setHeld((all) => { const next = new Map(all); if (row) next.set(id, row); else next.delete(id); return next; });
  function drop(id: StackToast["id"]) {
    const holds = toasts.find((t) => t.id === id)?.holds;
    if (holds) hold(holds);
    setToasts((all) => all.filter((t) => t.id !== id));
  }
  function say(text: string, sub?: string, undo?: Undo, holds?: string) {
    const id = ++toastId.current;
    const back = undo && (async () => {
      let said = "";
      // Taking an import back says what stayed, because the person had done or changed it.
      try { const r = (await mini.call(undo.action, undo.input)) as { message?: string } | null; if (undo.action === "chores.import.undo.v1") said = r?.message ?? ""; } catch (e) { failed(e); }
      if (holds) hold(holds);
      setToasts((all) => all.filter((t) => t.id !== id));
      await reload();
      if (said) say(said);
    });
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(sub ? { sub } : {}), ...(holds ? { holds } : {}), ...(back ? { actions: [{ label: "Undo", run: back }] } : {}) }]);
  }
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); } };

  function done(row: ChoreRow) {
    if (held.has(row.id)) return;
    hold(row.id, row);
    void attempt(async () => {
      try {
        const r = await chores.call("chores.done.v1", { id: row.id });
        await reload();
        say(`Marked done: ${row.name}`, capital(r.chore.when), r.undo, row.id);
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
    if (what === "done-on" || what === "edit") { setDialog({ kind: what, row }); return; }
    if (what === "pause") { void setPaused(row, row.status !== "paused"); return; }
    void attempt(async () => {
      if (what === "delete") {
        const r = await chores.call("chores.delete.v1", { id: row.id });
        if (openId === row.id) setOpenId(null);
        await reload();
        say(`Deleted: ${row.name}`, undefined, r.undo);
        return;
      }
      const r = await chores.call("chores.putoff.v1", { id: row.id, ...(what === "put-back" ? { clear: true } : { by: what }) });
      await reload();
      say(`${capital(r.chore.when)}: ${row.name}`, undefined, r.undo);
    });
  }

  // Each of these closes its dialog once the change is kept; a problem stays in the dialog, beside what was typed.
  async function saveChore(v: FormValues, row?: ChoreRow) {
    const r = await (row ? chores.call("chores.update.v1", { id: row.id, ...v }) : chores.call("chores.add.v1", v));
    setDialog(null);
    await reload();
    if (row) say(`Saved: ${r.chore.name}`, capital(r.chore.when), r.undo);
    else say(`Added: ${r.chore.name}`, capital(r.chore.when), r.undo);
  }
  async function saveDone(row: ChoreRow, date: string, note: string) {
    const r = await chores.call("chores.done.v1", { id: row.id, date, note });
    setDialog(null);
    await reload();
    say(r.already ? `Already in the history: ${row.name}` : `Marked done: ${row.name}`, capital(r.chore.when), r.undo);
  }
  async function saveEntry(row: ChoreRow, entry: Entry, change: { to: string; note: string } | null) {
    const at = { id: row.id, date: entry.date };
    const r = await (change ? chores.call("chores.entry.update.v1", { ...at, ...change }) : chores.call("chores.entry.remove.v1", at));
    hold(row.id);
    setDialog(null);
    await reload();
    say(change ? `Entry changed: ${row.name}` : `Entry removed: ${row.name}`, capital(r.chore.when), r.undo);
  }
  async function addIdeas(ideas: Idea[]) {
    const r = await chores.call("chores.addmany.v1", { chores: ideas });
    setDialog(null);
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
  const page = open && <ChorePage key={open.id} row={open} version={version} onDone={done} onDoneOn={(row) => setDialog({ kind: "done-on", row })} onResume={(row) => void setPaused(row, false)} onMenu={setMenu} onEntry={(row, entry) => setDialog({ kind: "entry", row, entry })} />;
  const dialogs = dialog && (
    dialog.kind === "add" ? <ChoreForm idea={dialog.idea} places={list?.places ?? []} today={today} onSave={(v) => saveChore(v)} onClose={() => setDialog(null)} />
    : dialog.kind === "edit" ? <ChoreForm row={dialog.row} places={list?.places ?? []} today={today} onSave={(v) => saveChore(v, dialog.row)} onClose={() => setDialog(null)} />
    : dialog.kind === "done-on" ? <EntryDialog name={dialog.row.name} today={today} onSave={(date, note) => saveDone(dialog.row, date, note)} onClose={() => setDialog(null)} />
    : dialog.kind === "entry" ? <EntryDialog name={dialog.row.name} entry={dialog.entry} today={today} onSave={(to, note) => saveEntry(dialog.row, dialog.entry, { to, note })} onRemove={() => saveEntry(dialog.row, dialog.entry, null)} onClose={() => setDialog(null)} />
    : dialog.kind === "ideas" ? <IdeasDialog have={rows.map((r) => r.name)} onAdd={addIdeas} onClose={() => setDialog(null)} />
    : dialog.kind === "import" ? <ImportChores onDone={async (message, undo) => { await reload(); say(message, undefined, undo); }} onFail={failed} onClose={() => setDialog(null)} />
    : <DeletedDialog onRestore={async (id) => { await chores.call("chores.restore.v1", { id }); await reload(); }} onClose={() => setDialog(null)} />
  );

  const next = list?.summary.replace(/^Nothing due\. ?/, "");
  const filters = rows.length >= SEARCH_FROM || !!query || (list?.places.length ?? 0) > 1;
  return (
    <main class="mini-root chores" data-beside={wide && open ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      {!list ? (error ? <ErrorNote error={error} /> : <div class="ch-main" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>)
        : <div class="ch-main">
          {error && <ErrorNote error={error} />}
          {rows.length === 0 ? (
            <EmptyPanel fill level={2} icon="refresh" title="When did I last do that?" body="Add the things you do every so often. Chores remembers when each was done and says when it is due again."
              action={{ label: "Add chore", onClick: () => setDialog({ kind: "add" }), haspopup: "dialog" }} secondary={{ label: "Pick from ideas", onClick: () => setDialog({ kind: "ideas" }), haspopup: "dialog" }}>
              <div class="ch-first"><ChipGroup label="Start with one of these" class="ch-starters">{STARTERS.map((i) => <Chip key={i.name} icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "add", idea: i })}>{i.name}</Chip>)}</ChipGroup>
              <p class="muted ch-import">{"Do you have a list already? "}<LinkButton size="inline" onClick={() => setDialog({ kind: "import" })}>Import it</LinkButton></p>
              {list.deleted > 0 && <Button size="sm" kind="ghost" onClick={() => setDialog({ kind: "deleted" })}>Deleted chores</Button>}</div>
            </EmptyPanel>
          ) : <>
            <header class="ch-head">
              <p class="ch-sum">{list.due ? list.summary : "Nothing due"}</p>
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "add" })}>Add chore</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: r.right - 210, y: r.bottom + 4 }); }} />
            </header>
            {!list.due && next && <p class="ch-next">{next}</p>}
            {filters && <div class="ch-filters">
              {(rows.length >= SEARCH_FROM || query) && <Field ariaLabel="Search chores" type="search" icon="search" placeholder="Search" value={query} onInput={setQuery} />}
              {list.places.length > 1 && <Select ariaLabel="Place" width={140} value={here} onChange={setPlace} options={[{ value: "", label: "All places" }, ...list.places.map((p) => ({ value: p, label: p }))]} />}
            </div>}
            {shown.length === 0
              ? <EmptyPanel size="compact" icon="search" announce title="No chores fit" action={{ label: "Show all", onClick: () => { setQuery(""); setPlace(""); } }} />
              : <ChoreList rows={shown} held={held} openId={wide ? openId : null} showPlace={!here} onOpen={(r) => setOpenId(r.id)} onDone={done} onResume={(r) => void setPaused(r, false)} onMenu={setMenu} />}
          </>}
        </div>}
      {wide && open && (
        // Escape puts the chore away, as it does the sheet a narrow pane shows it in.
        <aside class="ch-beside" aria-label={open.name} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) close(); }}>
          <div class="ch-beside-card"><header class="ch-beside-head"><h2>{open.name}</h2><IconButton icon="x" label="Close" onClick={close} /></header>
          {page}</div>
        </aside>
      )}
      {!wide && open && <Sheet title={open.name} width={420} scrim onClose={close}>{page}</Sheet>}
      {menu && <ChoreMenu at={menu} today={today} onAsk={ask} onClose={() => setMenu(null)} />}
      {more && <Popover x={more.x} y={more.y} width={210} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="list" onClick={() => { setMore(null); setDialog({ kind: "ideas" }); }}>Ideas</MenuItem>
        {(list?.deleted ?? 0) > 0 && <MenuItem icon="trash" onClick={() => { setMore(null); setDialog({ kind: "deleted" }); }}>Deleted chores</MenuItem>}
        <MenuSep />
        <MenuItem icon="upload" onClick={() => { setMore(null); setDialog({ kind: "import" }); }}>Import chores</MenuItem>
        <MenuItem icon="download" onClick={() => { setMore(null); void exportAs("csv"); }}>Export as CSV</MenuItem>
        <MenuItem icon="cal" onClick={() => { setMore(null); void exportAs("ics"); }}>Export to a calendar</MenuItem>
      </Popover>}
      {dialogs}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}
