import { sayDate } from "@mini/sdk/days";
import { mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { Button, Chip, ChipGroup, Disclosure, EmptyPanel, ErrorNote, RollingFigures, RollingTally, Skeleton, ToastStack, useKeepFocus, useListMotion, type StackToast } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { summary, TONES, type Fields, type Row } from "./core";
import { CountdownForm } from "./CountdownForm";
import { localDay } from "./days";
import { sentLine } from "./sent";
import { toSchedule } from "./toSchedule";
import { counts, explain, useCountdowns } from "./useCountdowns";
import type { Undo } from "./worker";

const TITLE = "Countdowns", TOAST_MS = 8000;
const STARTERS = [
  { name: "New Year", line: `New Year ${sayDate(1, "January")} every year` }, { name: "Exam", line: `Exam ${sayDate(14, "March")}` }, { name: "Stopped smoking", line: `Stopped smoking ${sayDate(1, "January")}` },
];
const BUSY = "Finish or close what is open in Countdowns first.";
/** `turn`: goes up with every line another app hands over, so that the form starts again with it. */
type Open = { row?: Row; line?: string; turn?: number };

const asked = (params: unknown): string => { const id = (params as { countdown?: unknown } | null | undefined)?.countdown; return typeof id === "string" ? id : ""; };

/** `folded`: the row is under Passed and not on screen, so nothing travels to it. */
function CountRow({ row, folded, onOpen }: { row: Row; folded?: boolean; onOpen: (row: Row) => void }) {
  return (
    <li data-id={row.id} data-group={row.group} data-flip-key={folded ? undefined : row.id}>
      <button type="button" class="cd-row" aria-haspopup="dialog" onClick={() => onOpen(row)}>
        <span class="cd-num" data-peer-hue={TONES.find((t) => t.id === row.tone)?.hue} data-small={row.count.length > 4 ? "" : undefined}><b><RollingTally value={row.count} /></b>{row.unit && <span> {row.unit}</span>}</span>
        <span class="sr-only">, </span>
        <span class="cd-what"><span class="cd-name">{row.name}</span><span class="sr-only">, </span><span class="cd-when">{row.when}</span>{row.note && <><span class="sr-only">, </span><span class="cd-note">{row.note}</span></>}</span>
      </button>
    </li>
  );
}

/** Whether a fold was opened or closed in this render: the fold moves its own rows (the kit's unfold.ts). */
function useFolding(open: boolean): boolean {
  const last = useRef(open), now = last.current !== open;
  useLayoutEffect(() => { last.current = open; });
  return now;
}

export function App() {
  const { rows, error, reload } = useCountdowns();
  const [open, setOpen] = useState<Open | null>(null), [toasts, setToasts] = useState<StackToast[]>([]), [want, setWant] = useState("");
  /** Words another app handed over, as a line for the form. They wait for the list, and for what is half written. */
  const [sent, setSent] = useState<string | null>(null);
  const main = useRef<HTMLElement>(null), column = useRef<HTMLDivElement>(null), toastId = useRef(0), [old, setOld] = useState(false);
  /** The key of one that is linked to something in another app, until the list is here. */
  const [linked, setLinked] = useState<string | null>(null), typed = useRef(false);
  useKeepFocus(main);
  useEffect(() => mini.onViewParams((params, handoff) => {
    const line = sentLine(params, localDay(Date.now()));
    if (line === null) setWant(asked(params));
    // A view that was drawn again is told what it was opened with once more: those words have been here already.
    else if (!handoff?.resume) setSent(line);
  }), []);
  useEffect(() => {
    if (sent === null || !rows) return;
    setSent(null);
    if (typed.current) failed(new Error(BUSY)); else setOpen({ line: sent, turn: ++toastId.current });
  }, [sent, rows]);
  useEffect(() => { if (!want || !rows) return; const row = rows.find((r) => r.id === want); setWant(""); if (row && !open) setOpen({ row }); }, [want, rows]);
  useEffect(() => mini.shared?.onOpen(setLinked), []);
  useEffect(() => {
    if (linked === null || !rows) return;
    const row = rows.find((r) => mineKey(r.id) === linked);
    setLinked(null);
    if (!row) failed(new Error("That countdown is not there any more."));
    else if (typed.current) failed(new Error(BUSY));
    else setOpen({ row });
  }, [linked, rows]);
  useEffect(() => { mini.shared?.linkable?.(open?.row ? { key: mineKey(open.row.id), title: open.row.name } : null); }, [open?.row?.id, open?.row?.name]);
  // The title can be seen by others, so it holds no name.
  useEffect(() => { if (rows) mini.ui.setTitle(TITLE, rows.length ? summary(rows) : undefined); }, [rows]);

  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  function say(text: string, undo?: Undo) {
    const id = ++toastId.current;
    const back = async () => {
      drop(id);
      try { await mini.call(undo?.action ?? "", undo?.input ?? {}); await reload(); } catch (e) { failed(e); }
    };
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(undo ? { actions: [{ label: "Undo", run: back }] } : {}) }]);
  }
  async function done(text: string, undo: Undo | null) { setOpen(null); await reload(); say(text, undo ?? undefined); }
  async function save(f: Fields, row?: Row) {
    const r = row ? await counts.call("countdowns.update.v1", { id: row.id, ...f }) : await counts.call("countdowns.add.v1", f);
    await done(`${row ? "Saved" : "Added"}: ${r.countdown.name}`, r.undo);
  }
  async function remove(row: Row) { const r = await counts.call("countdowns.delete.v1", { id: row.id }); await done(`Deleted: ${row.name}`, r.undo); }

  const of = (g: Row["group"]) => (rows ?? []).filter((r) => r.group === g), coming = of("coming"), since = of("since"), passed = of("passed");
  // A countdown that is added, deleted or given another day: it comes, goes or travels to where it stands now, between the groups too.
  useListMotion(column, [...coming, ...since, ...(old ? passed : [])].map((r) => r.id), { view: rows?.length ? "list" : "none", ready: !!rows, still: useFolding(old) });
  const list = (all: Row[], folded = false) => <ul class="cd-card mini-home-list">{all.map((r) => <CountRow key={r.id} row={r} folded={folded} onOpen={(row) => setOpen({ row })} />)}</ul>;
  return (
    <main ref={main} class="mini-root countdowns" data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      <div ref={column} class="cd-main">
        {!rows ? (error ? <EmptyPanel fill kind="error" level={2} title="Your countdowns could not be opened" body={error} action={{ label: "Try again", onClick: () => void reload() }} /> : <div class="cd-wait" aria-hidden="true"><Skeleton height={28} width="55%" />{[0, 1, 2].map((n) => <Skeleton key={n} height={64} />)}</div>)
          : rows.length === 0 ? (
            <EmptyPanel fill level={2} icon="clock" title="What are you counting to?" body="Write a day in one line and see how long until it comes, or how long it has been." action={{ label: "Add countdown", onClick: () => setOpen({}) }}>
              <ChipGroup label="Start with one of these" class="cd-starters">{STARTERS.map((s) => <Chip key={s.name} icon="plus" haspopup="dialog" onClick={() => setOpen({ line: s.line })}>{s.name}</Chip>)}</ChipGroup>
            </EmptyPanel>
          ) : <>
            <header class="cd-head"><p class="cd-sum mini-home-figure"><RollingFigures text={summary(rows)} /></p><Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setOpen({})}>Add countdown</Button></header>
            <ErrorNote error={error} />
            {coming.length > 0 && <section aria-label="Coming up">{since.length > 0 && <h2 class="cd-group mini-home-label">Coming up</h2>}{list(coming)}</section>}
            {since.length > 0 && <section aria-label="Counting up"><h2 class="cd-group mini-home-label">Counting up</h2>{list(since)}</section>}
            {passed.length > 0 && <Disclosure title={`Passed (${passed.length})`} open={old} onToggle={setOld}>{list(passed, !old)}</Disclosure>}
          </>}
      </div>
      {open && <CountdownForm key={open.row?.id ?? open.turn} row={open.row} line={open.line} onTyped={(on) => { typed.current = on; }} onSave={(f) => save(f, open.row)} {...(open.row ? { onDelete: () => remove(open.row as Row), onSchedule: async (f: Fields) => { if (await toSchedule((open.row as Row).id, f)) { if (!typed.current) setOpen(null); } } } : {})} onClose={() => setOpen(null)} />}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}
