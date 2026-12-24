import { mini } from "@mini/sdk";
import { Button, Chip, ChipGroup, EmptyPanel, ErrorNote, Field, IconButton, MenuItem, Popover, Select, Sheet, SETTLE_SM, Skeleton, ToastStack, useListMotion, useSettle, type StackToast } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { belongings, explain } from "./api";
import { currencyOf } from "./currencies";
import { CurrencyDialog, DeletedDialog, InsuranceDialog, LendDialog, MorningDialog } from "./dialogs";
import { type Picture, readPicture } from "./image";
import { coming, search, type Filter, type ThingRow } from "./rows";
import { fold, PHOTOS_MAX, type ThingFields } from "./thing";
import { ThingForm } from "./ThingForm";
import { ThingList } from "./ThingList";
import { ThingPage } from "./ThingPage";
import type { Morning } from "./reminder";
import { clockText, useMorning } from "./useMorning";
import { useThings, useWide } from "./useThings";
import type { Undo } from "./worker";

const TITLE = "Belongings";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** Room for “Remind me in the morning” with its time. */
const MORE_WIDTH = 290;
/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 8;
const STARTERS = ["Washing machine", "Laptop", "Bicycle", "Drill"];
const FILTER_WORDS: readonly [Exclude<Filter, "gone">, string][] = [["warranty", "Under warranty"], ["lent", "Lent out"], ["returnable", "Can still be returned"]];

const NONE: readonly string[] = [];

type Open = { kind: "add"; name?: string } | { kind: "edit" | "lend"; row: ThingRow } | { kind: "insurance" | "currency" | "deleted" | "morning" };

const thingOf = (params: unknown): string | null => {
  const id = (params as { thing?: unknown } | null | undefined)?.thing;
  return typeof id === "string" ? id : null;
};
const focusRow = (id: string | undefined) => requestAnimationFrame(() => (id && document.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`) || document.querySelector<HTMLElement>("[data-page-scroll] .btn.primary"))?.focus());

/** What the second column holds. The column itself comes and goes beside the list; another thing in it settles into its place. */
function BesideCard({ id, children }: { id: string; children: ComponentChildren }) {
  const card = useRef<HTMLDivElement>(null);
  useSettle(card, id, SETTLE_SM);
  return <div ref={card} class="bl-beside-card">{children}</div>;
}

export function App() {
  const { list, version, error, reload } = useThings();
  const wide = useWide();
  const { morning, setMorning } = useMorning();
  const [openId, setOpenId] = useState<string | null>(() => thingOf(mini.view?.params));
  const [dialog, setDialog] = useState<Open | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [chosenPlace, setPlace] = useState("");
  const [filter, setFilter] = useState<Filter | undefined>();
  const toastId = useRef(0);
  const beside = useRef<HTMLElement>(null), goAlong = useRef(false);
  const close = () => setDialog(null);

  const rows = list?.things ?? [], today = list?.today ?? "", currency = list?.currency ?? "USD";
  const place = list?.places.find((p) => fold(p) === fold(chosenPlace)) ?? "";
  const shown = useMemo(() => search(rows, { query, place, filter }), [rows, query, place, filter]);
  const narrowed = query.trim() || place || filter ? `${query}\n${place}\n${filter ?? ""}` : "";
  const open = rows.find((r) => r.id === openId);
  // The list moves aside for the thing opened beside it, and back; the first thing takes the place of the empty page.
  const all = useRef<HTMLElement>(null), first = useRef<HTMLDivElement>(null);
  useListMotion(all, wide && open ? ["list", "beside"] : ["list"], { selector: ":scope > :is(.bl-main, .bl-beside)", ready: !!list });
  useListMotion(first, NONE, { view: rows.length ? "" : "none", ready: !!list });

  useEffect(() => mini.on("params", (p) => { const id = thingOf(p); if (id) setOpenId(id); }), []);
  useEffect(() => {
    if (!list) return;
    const soon = coming(list.things, list.today).length;
    mini.ui.setTitle(TITLE, soon ? `${soon} coming up` : list.things.length ? list.summary : undefined);
  }, [list]);

  /** In a wide pane the page opens after the whole list, so a thing opened with the keyboard takes it along; Escape brings it back. */
  const openThing = (id: string, keyboard: boolean) => { goAlong.current = keyboard; setOpenId(id); };
  useEffect(() => { if (goAlong.current && openId) beside.current?.focus(); goAlong.current = false; }, [openId]);

  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  function say(text: string, undo?: Undo, show?: string) {
    const id = ++toastId.current;
    const back = async () => {
      drop(id);
      try { if (undo) await mini.call(undo.action, undo.input); } catch (e) { failed(e); }
      await reload();
    };
    const actions = [...(show ? [{ label: "Open", run: () => { drop(id); openThing(show, true); } }] : []), ...(undo ? [{ label: "Undo", run: () => void back() }] : [])];
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(actions.length ? { actions } : {}) }]);
  }
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); await reload(); } };

  // Each of these closes its dialog once the change is kept; a problem stays in the dialog, beside what was typed.
  async function add(fields: ThingFields, pictures: Picture[]) {
    const { thing, undo } = await belongings.call("belongings.add.v1", fields);
    close();
    await attempt(async () => { for (const p of pictures) await belongings.call("belongings.photo.add.v1", { id: thing.id, ...p }); });
    await reload();
    say(`Added: ${thing.name}`, undo, thing.id);
  }
  async function edit(row: ThingRow, fields: ThingFields) {
    const { thing, undo } = await belongings.call("belongings.update.v1", { id: row.id, ...fields });
    close();
    await reload();
    say(`Saved: ${thing.name}`, undo);
  }
  async function lend(row: ThingRow, loan: { to: string; since: string; back: string }) {
    const { thing, undo } = await belongings.call("belongings.lend.v1", { id: row.id, ...loan, change: !!row.lent });
    close();
    await reload();
    say(row.lent ? `Loan changed: ${thing.name}` : `Lent to ${thing.lent?.to}: ${thing.name}`, undo);
  }
  const isBack = (row: ThingRow) => attempt(async () => {
    const { thing, undo } = await belongings.call("belongings.returned.v1", { id: row.id });
    await reload();
    say(`Back: ${thing.name}`, undo);
  });
  const markGone = (row: ThingRow, gone: boolean) => attempt(async () => {
    const { thing, undo } = await belongings.call("belongings.gone.v1", { id: row.id, gone });
    await reload();
    say(gone ? `Marked sold or gone: ${thing.name}` : `Back in your list: ${thing.name}`, undo);
  });
  const remove = (row: ThingRow) => attempt(async () => {
    const at = shown.findIndex((r) => r.id === row.id), next = (shown[at + 1] ?? shown[at - 1])?.id;
    const { undo } = await belongings.call("belongings.delete.v1", { id: row.id });
    setOpenId(null);
    await reload();
    say(`Deleted: ${row.name}`, undo);
    focusRow(next);
  });

  async function addPictures(row: ThingRow, files: File[]) {
    if (adding) return;
    setAdding(true);
    const room = PHOTOS_MAX - row.photos;
    for (const file of files.slice(0, room)) {
      await attempt(async () => {
        const { undo } = await belongings.call("belongings.photo.add.v1", { id: row.id, ...await readPicture(file) });
        say(`Photo added: ${row.name}`, undo);
      });
    }
    if (files.length > room) failed(new Error(`A thing can have ${PHOTOS_MAX} photos. The others were left out.`));
    await reload();
    setAdding(false);
  }
  const firstPhoto = (row: ThingRow, photo: string) => attempt(async () => { await belongings.call("belongings.photo.first.v1", { id: row.id, photo }); await reload(); });
  const removePhoto = (row: ThingRow, photo: string) => attempt(async () => {
    const { undo } = await belongings.call("belongings.photo.remove.v1", { id: row.id, photo });
    await reload();
    say(`Photo removed: ${row.name}`, undo);
  });
  async function setCurrency(code: string) {
    const { undo } = await belongings.call("belongings.currency.set.v1", { currency: code });
    close();
    await reload();
    say(`Prices are now in ${currencyOf(code).name}`, undo);
  }

  async function remind(m: Morning) {
    await setMorning(m);
    close();
    say(m.on ? `Reminder on, at ${clockText(m.at)}` : "Reminder off");
  }

  const closePage = () => { const id = openId; setOpenId(null); if (id) focusRow(id); };
  const page = open && <ThingPage key={open.id} row={open} today={today} version={version} currency={currency} adding={adding}
    onEdit={(row) => setDialog({ kind: "edit", row })} onLend={(row) => setDialog({ kind: "lend", row })} onBack={(row) => void isBack(row)} onGone={(row, gone) => void markGone(row, gone)} onDelete={(row) => void remove(row)}
    onPictures={(row, files) => void addPictures(row, files)} onFirst={(row, photo) => void firstPhoto(row, photo)} onRemovePhoto={(row, photo) => void removePhoto(row, photo)} onFail={(m) => failed(new Error(m))} />;
  const form = { places: list?.places ?? [], today, currency, onClose: close };
  const dialogs = dialog && (
    dialog.kind === "add" ? <ThingForm {...form} name={dialog.name} onSave={add} />
    : dialog.kind === "edit" ? <ThingForm {...form} row={dialog.row} onSave={(f) => edit(dialog.row, f)} />
    : dialog.kind === "lend" ? <LendDialog row={dialog.row} today={today} onSave={(loan) => lend(dialog.row, loan)} onClose={close} />
    : dialog.kind === "insurance" ? <InsuranceDialog today={today} onClose={close} />
    : dialog.kind === "currency" ? <CurrencyDialog currency={currency} onSave={setCurrency} onClose={close} />
    : dialog.kind === "morning" ? <MorningDialog morning={morning} onSave={remind} onClose={close} />
    : <DeletedDialog onRestore={async (id) => { await belongings.call("belongings.restore.v1", { id }); setToasts([]); await reload(); }} onClear={async () => { await belongings.call("belongings.deleted.clear.v1", {}); setToasts([]); await reload(); }} onClose={close} />
  );
  const addButton = { label: "Add thing", onClick: () => setDialog({ kind: "add" }), haspopup: "dialog" as const };
  const chips = FILTER_WORDS.filter(([f]) => list && (list.counts[f] > 0 || filter === f));
  const searching = rows.length >= SEARCH_FROM || !!query;

  return (
    <main ref={all} class="mini-root belongings" data-beside={wide && open ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      {!list ? (error ? <ErrorNote error={error} /> : <div class="bl-main" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>)
        : <div ref={first} class="bl-main">
          {error && <ErrorNote error={error} />}
          {rows.length === 0 ? (
            <EmptyPanel fill level={2} icon="box" title="What do you own, and where is it?" body="Write a thing down once. Years later you still find its serial number, its warranty and who borrowed it." action={addButton}>
              <div class="bl-first"><ChipGroup label="Start with one of these" class="bl-starters">{STARTERS.map((name) => <Chip key={name} icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "add", name })}>{name}</Chip>)}</ChipGroup>
              {list.deleted > 0 && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setDialog({ kind: "deleted" })}>Deleted things</Button>}</div>
            </EmptyPanel>
          ) : <>
            <header class="bl-head">
              <p class="bl-sum">{list.summary}</p>
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={addButton.onClick}>Add thing</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: Math.max(8, r.right - MORE_WIDTH), y: r.bottom + 4 }); }} />
            </header>
            {(searching || list.places.length > 1 || chips.length > 0) && <div class="bl-filters">
              {searching && <Field ariaLabel="Search your things" type="search" icon="search" placeholder="Search" value={query} onInput={setQuery} />}
              {list.places.length > 1 && <Select ariaLabel="Place" width={140} value={place} onChange={setPlace} options={[{ value: "", label: "All places" }, ...list.places.map((p) => ({ value: p, label: p }))]} />}
              {chips.length > 0 && <ChipGroup label="Show only">{chips.map(([f, words]) => <Chip key={f} pressed={filter === f} count={list.counts[f]} onClick={() => setFilter(filter === f ? undefined : f)}>{words}</Chip>)}</ChipGroup>}
            </div>}
            {/* Nothing found is said by the panel below. */}
            <p class="sr-only" role="status">{narrowed && shown.length > 0 ? `${shown.length} ${shown.length === 1 ? "thing" : "things"} found` : ""}</p>
            {shown.length === 0
              ? <EmptyPanel size="compact" icon="search" announce title="Nothing fits" action={{ label: "Show all things", onClick: () => { setQuery(""); setPlace(""); setFilter(undefined); } }} />
              : <ThingList rows={shown} today={today} narrowed={narrowed} version={version} openId={wide ? openId : null} onOpen={(r, keyboard) => openThing(r.id, keyboard)} onBack={(r) => void isBack(r)} />}
          </>}
        </div>}
      {wide && open && (
        // Escape puts the thing away, as it does the sheet a narrow pane shows it in.
        <aside ref={beside} tabIndex={-1} class="bl-beside" aria-label={open.name} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) closePage(); }}>
          <BesideCard id={open.id}><header class="bl-beside-head"><h2>{open.name}</h2><IconButton icon="x" label="Close" onClick={closePage} /></header>{page}</BesideCard>
        </aside>
      )}
      {!wide && open && <Sheet title={open.name} width={420} scrim onClose={closePage}>{page}</Sheet>}
      {more && <Popover x={more.x} y={more.y} width={MORE_WIDTH} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="shield" onClick={() => { setMore(null); setDialog({ kind: "insurance" }); }}>For insurance</MenuItem>
        <MenuItem icon="gear" sub={currency} onClick={() => { setMore(null); setDialog({ kind: "currency" }); }}>Currency</MenuItem>
        <MenuItem icon="bell" sub={morning.on ? clockText(morning.at) : undefined} onClick={() => { setMore(null); setDialog({ kind: "morning" }); }}>Remind me in the morning</MenuItem>
        {(list?.deleted ?? 0) > 0 && <MenuItem icon="trash" onClick={() => { setMore(null); setDialog({ kind: "deleted" }); }}>Deleted things</MenuItem>}
      </Popover>}
      {dialogs}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}
