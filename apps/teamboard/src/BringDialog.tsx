// Import tasks: choose a file, see what it would add and where each list goes, then one button. Everything on screen comes from
// the same plan that is carried out (bringPlan.ts). On a personal board the tasks go in at once; on a shared one they are made one
// after another, with a count and a stop. What an earlier import added can be taken back from here.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BusyButton, Button, Checkbox, Dialog, Disclosure, ErrorNote, LinkButton, Segmented, Select } from "@mini/kit";
import { useGiven } from "@mini/bring/brought";
import { BringFiles, type BroughtFile } from "@mini/bring/drop";
import { TABLE_ACCEPT } from "@mini/bring/sheet";
import { refusalWords } from "@mini/bring/text";
import type { Brought, TableRole, TableRoles } from "./bringBasket";
import { importInto, planOnBoard, takeBack } from "./bringBoard";
import { type FileText, fileText } from "./bringFile";
import { addWords, cardsOf, FINISHED, fromWords, type Group, groupsOf, type ImportRecord, knownWords, leftWords, type NewCard, otherWords, type Plan, type PlanChoices, reasonWords, sourceWords, takenBackWords, targetOf, topicLists } from "./bringPlan";
import { readTasks } from "./bringRead";
import { NOWHERE } from "./bringStatus";
import { addToTeam, planOnTeam, takeBackTeam, TEAM_MAX, type TeamAdded, type TeamImport, teamImports } from "./bringTeam";
import { count, listed, tasksWord } from "./bringText";
import { explain, missingRequired } from "./core";
import type { BoardData, FieldDef, FieldValues, Task } from "./core";
import { FieldControl } from "./fields";
import { dayWords } from "./listTasks";
import { type ChangeBoard, type KvStore, type PersonalState, savedBoard } from "./personal";
import type { BoardApi } from "./portal";
import "./bring.css";

export interface BringDialogProps {
  data: BoardData; api: BoardApi; store: KvStore; workspace: string; today: string; meId: string;
  /** The personal board's own write; null on a shared board. */
  change: ChangeBoard | null;
  /** Fields every new task on this board needs. */
  required: FieldDef[]; agents: string[];
  /** Makes one task on a shared board as the board itself does. */
  onAdd: (card: NewCard) => Promise<Task>;
  onRead: () => Promise<Task[]>;
  onFound: (t: Task) => void;
  onGone: (task: string) => void;
  /** Something outside the board is linked to this task, so it is not taken back. */
  isTied: (task: string) => boolean;
  /** Tasks came or went. With `undo` they can be taken back. */
  onDone: (message: string, undo?: string) => void;
  /** A file chosen already, in Mini's "Bring something in". */
  brought?: BroughtFile[] | undefined;
  /** Opened to take this import back. */
  takeBackId?: string | undefined;
  onClose: () => void;
}

/** The order the person's own country writes a day in, for a file that does not settle it. */
const dayFirstHere = (): boolean => { try { const p = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "numeric" }).formatToParts(); return p.findIndex((x) => x.type === "day") < p.findIndex((x) => x.type === "month"); } catch { return true; } };
const LISTS_SHOWN = 30, LEFT_SHOWN = 50;
const ROLES: readonly (readonly [TableRole, string])[] = [["title", "Name of the task"], ["status", "List or status"], ["due", "Due date"], ["notes", "Notes"], ["labels", "Labels"], ["priority", "Priority"]];
const HOW: readonly (readonly [string, string])[] = [
  ["Trello", "In the board’s menu, choose Print, export and share, then Export as JSON."],
  ["Asana", "In the project’s menu, choose Export, then CSV."],
  ["Todoist", "In the project’s menu, choose Export as a template, then as a file."],
  ["Jira", "Search for the issues, then export them as CSV."],
  ["Linear", "In Settings, choose Import and export, then Export CSV."],
  ["Google Tasks", "On Google Takeout, export only Tasks, then choose the ZIP file here."],
  ["A spreadsheet", "Choose the .xlsx file, or save the sheet as CSV."],
];

/** "12 go to To do, 3 to Doing and 20 to Done." */
function whereWords(add: readonly NewCard[], columns: BoardData["board"]["columns"]): string {
  const parts = columns.flatMap((c) => { const n = add.filter((x) => x.column === c.id).length; return n ? [{ n, name: c.name }] : []; });
  return parts.length ? `${listed(parts.map((p, i) => `${p.n.toLocaleString("en")} ${i ? "" : p.n === 1 ? "goes " : "go "}to ${p.name}`))}.` : "";
}

export function BringDialog(p: BringDialogProps) {
  const personal = p.change !== null, { board } = p.data;
  const [file, setFile] = useState<FileText | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dayFirst, setDayFirst] = useState<boolean | null>(null);
  const [roles, setRoles] = useState<Partial<TableRoles>>({});
  const [to, setTo] = useState<ReadonlyMap<string, string>>(new Map());
  const [archived, setArchived] = useState(false);
  const [keepNames, setKeepNames] = useState(true);
  const [together, setTogether] = useState(false);
  const [placesOpen, setPlacesOpen] = useState<boolean | null>(null);
  const [values, setValues] = useState<FieldValues>({});
  const [mine, setMine] = useState<PersonalState | null>(null);
  const [imports, setImports] = useState<readonly (ImportRecord & Partial<Pick<TeamImport, "tasks">>)[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ at: number; of: number; back: boolean } | null>(null);
  const [asked, setAsked] = useState<string | null>(p.takeBackId ?? null);
  const [refused, setRefused] = useState<TeamAdded["refused"]>([]);
  const stop = useRef(false), live = useRef(true), choosing = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; stop.current = true; }; }, []);

  const look = async () => {
    if (personal) {
      const s = await savedBoard(p.store, p.workspace);
      if (live.current && s) { setMine(s); setImports(s.imports ?? []); }
    } else {
      const list = await teamImports(p.store, board.id);
      if (live.current) setImports(list);
    }
  };
  // Read once when the window opens, and again after each change made here.
  useEffect(() => { look().catch((e) => { if (live.current) setError(explain(e)); }); }, []);

  const choose = async (f: File | undefined) => {
    if (!f || busy) return;
    const turn = ++choosing.current;
    setError(null); setRefused([]); setAsked(null);
    try {
      const next = await fileText(f);
      if (turn !== choosing.current || !live.current) return;
      setDayFirst(null); setRoles({}); setTo(new Map()); setArchived(false); setKeepNames(true); setPlacesOpen(null);
      setFile(next);
    } catch (e) { if (turn === choosing.current && live.current) { setFile(null); setError(refusalWords(e)); } }
  };

  useGiven(p.brought, (files) => choose(files[0]?.file));

  const read = useMemo((): { b: Brought } | { why: string } | null => {
    if (!file) return null;
    try { return { b: readTasks(file.text, file.name, { today: p.today, dayFirst: dayFirst ?? dayFirstHere(), roles }) }; }
    catch (e) { return { why: refusalWords(e) }; }
  }, [file, dayFirst, roles, p.today]);
  const b = read && "b" in read ? read.b : null;
  const target = useMemo(() => targetOf(board), [board]);
  const choices: PlanChoices = { to, archived, keepNames };
  const groups = useMemo(() => (b ? groupsOf(b, target, choices) : []), [b, target, to, archived]);
  const topics = b ? topicLists(groups, b, target) : [];
  const plan = useMemo((): Plan | null => {
    if (!b || !imports) return null;
    const { cards, left } = cardsOf(b, target, choices);
    if (!personal) return planOnTeam(cards, left, p.data.tasks, imports.flatMap((r) => (r.tasks ? [{ ...r, tasks: r.tasks }] : [])));
    return planOnBoard(mine ?? { v: 1, seq: 0, createdAt: 0, tasks: [], comments: [] }, p.workspace, cards, left);
  }, [b, target, to, archived, keepNames, imports, mine, p.data.tasks]);

  const adds = plan?.add.length ?? 0;
  const asks = personal ? [] : p.required.filter((d) => plan?.add.some((c) => !(d.id in c.fields)));
  const missing = missingRequired(asks, values);
  const from = b ? fromWords(b) : "";

  const close = () => { if (progress) { stop.current = true; return; } p.onClose(); }; // the one under way is finished first
  const addHere = async () => {
    if (!b || !p.change) return;
    const { cards, left } = cardsOf(b, target, choices);
    const { id, plan: done } = await p.change((s, now) => importInto(s, p.workspace, now, { cards, left, from, milestone: together ? b.name : undefined }));
    p.onClose();
    p.onDone(done.add.length ? `Added ${tasksWord(done.add.length)} ${sourceWords(b)}.` : "Nothing was added: these tasks are here already.", done.add.length ? id : undefined);
  };
  const addShared = async () => {
    if (!plan) return;
    stop.current = false;
    setProgress({ at: 0, of: adds, back: false });
    const r = await addToTeam(plan.add.map((c) => ({ ...c, fields: { ...values, ...c.fields } })), from, Date.now(), {
      store: p.store, board: board.id, meId: p.meId, add: p.onAdd, read: p.onRead, found: p.onFound,
      stopped: () => stop.current, progress: (at, of) => { if (live.current) setProgress({ at, of, back: false }); },
    });
    const n = r.record.count, message = n ? `Added ${tasksWord(n)} from ${from}.` : "Nothing was added.";
    if (n) p.onDone(message, board && p.data.can.delete ? r.record.id : undefined);
    if (!live.current) return;
    setProgress(null);
    await look();
    if (!r.error && !r.refused.length && !stop.current) { p.onClose(); return; }
    setRefused(r.refused);
    setError(r.error ? `${n ? `${message} ` : ""}${r.error}` : null);
  };
  const add = async () => {
    if (busy || !adds || missing.length) return;
    setBusy(true); setError(null); setRefused([]);
    try { await (personal ? addHere() : addShared()); }
    catch (e) { if (live.current) { setProgress(null); setError(explain(e)); } }
    finally { if (live.current) setBusy(false); }
  };

  const undo = async (id: string) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      if (p.change) {
        const r = await p.change((s) => takeBack(s, id, p.isTied));
        p.onClose();
        p.onDone(r ? takenBackWords(r, r.from) : "That import can no longer be taken back.");
        return;
      }
      const record = (await teamImports(p.store, board.id)).find((r) => r.id === id);
      if (!record) { setAsked(null); setError("That import can no longer be taken back."); return; }
      stop.current = false;
      setProgress({ at: 0, of: record.tasks.length, back: true });
      const r = await takeBackTeam(record, { store: p.store, board: board.id, api: p.api, keep: p.isTied, gone: p.onGone, stopped: () => stop.current, progress: (at, of) => { if (live.current) setProgress({ at, of, back: true }); } });
      p.onDone(takenBackWords(r, r.from));
      if (!live.current) return;
      setProgress(null);
      await look();
      if (!r.rest) { p.onClose(); return; }
      setError(r.error ? `${takenBackWords(r, r.from)} ${r.error}` : `${takenBackWords(r, r.from)} You stopped it with ${tasksWord(r.rest)} left.`);
    } catch (e) { if (live.current) { setProgress(null); setError(explain(e)); } }
    finally { if (live.current) setBusy(false); }
  };

  const last = imports?.[0], back = asked ? imports?.find((r) => r.id === asked) : undefined;
  const footer = progress
    ? <><span class="lst-prog" role="status">{progress.back ? "Taking back" : "Adding"} {Math.min(progress.at + 1, progress.of)} of {progress.of}</span><Button onClick={() => { stop.current = true; }}>Stop</Button></>
    : back
    ? <><Button onClick={() => setAsked(null)}>Keep them</Button><BusyButton kind="danger" busy={busy} busyLabel="Taking back…" onClick={() => void undo(back.id)}>Take them back</BusyButton></>
    : <><Button onClick={close}>{plan && !adds ? "Close" : "Cancel"}</Button>
        {adds > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={missing.length > 0} onClick={() => void add()} label={missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : undefined}>{`Add ${tasksWord(adds)}`}</BusyButton>}</>;

  return (
    <Dialog title="Import tasks" width={560} onClose={close} canEscape={() => !progress} footer={footer} sub={back ? undefined : "You see what a file would add before anything changes."}>
      <div class="brg">
        <ErrorNote error={error ?? (read && "why" in read ? read.why : null)} />
        {refused.length > 0 && <Disclosure title={`${tasksWord(refused.length)} not added`} sub="The board turned them down." defaultOpen>
          <ul class="brg-left">{refused.map((r) => <li key={r.title}><span>{r.title}</span> <span class="muted">{r.why}</span></li>)}</ul>
        </Disclosure>}
        {back ? <p>{`Take back the ${tasksWord(back.count)} from ${back.from}? They are deleted for everyone on this board. A task that was changed or commented on since stays.`}</p> : <>
        <BringFiles label="File with tasks" accept={`.json,.zip,application/json,application/zip,${TABLE_ACCEPT}`} disabled={busy} buttonLabel={file ? "Choose another file" : "Choose file"} fileNames={file ? [file.name] : []}
          hint={file ? undefined : "A board from Trello, or a CSV from Asana, Todoist, Jira, Linear or a spreadsheet. The file is read on this device."} onFiles={(f) => void choose(f[0]?.file)} />
        {!file && <Disclosure title="How to get the file from another tool">
          <dl class="brg-how">{HOW.map(([tool, how]) => <div key={tool}><dt>{tool}</dt><dd>{how}</dd></div>)}</dl>
        </Disclosure>}
        {!file && last && <p class="muted brg-small">{`Last import: ${tasksWord(last.count)} from ${last.from}, ${dayWords(dayOf(last.at), p.today)}. `}
          {(personal || p.data.can.delete) && <LinkButton size="inline" disabled={busy} onClick={() => (personal ? void undo(last.id) : setAsked(last.id))}>Take them back</LinkButton>}</p>}

        {b && plan && <>
          <div class="brg-found" role="status">
            <p><b>{addWords(adds, b)}</b> {whereWords(plan.add, board.columns)}</p>
            {adds > 0 && <table class="brg-sample"><caption class="sr-only">The first tasks</caption><tbody>
              {plan.add.slice(0, 4).map((c) => <tr key={c.key}><td>{c.title}</td><td class="muted">{board.columns.find((x) => x.id === c.column)?.name}</td><td class="muted num">{c.due ? dayWords(c.due, p.today) : ""}</td></tr>)}
            </tbody></table>}
            {knownWords(plan.known) && <p>{knownWords(plan.known)}</p>}
            {otherWords(b, plan.add).map((w) => <p key={w} class="brg-small">{w}</p>)}
            {!personal && adds > 0 && <p class="brg-small" data-tells>Everyone on this board sees them. {p.data.can.delete ? "You can take them back afterwards." : "You cannot delete tasks here, so only someone who manages this board could take them back."}
              {plan.left.some((l) => l.reason === "later") && ` A team’s board takes ${TEAM_MAX} at a time.`}</p>}
          </div>
          {b.unclearDate && <div class="brg-choice">
            <span class="lbl" aria-hidden="true">Dates in this file</span>
            <Segmented kind="choice" label="Dates in this file" value={b.dayFirst ? "day" : "month"} items={[{ value: "day", label: "Day first" }, { value: "month", label: "Month first" }]} onChange={(v) => setDayFirst(v === "day")} />
            <p class="muted brg-small">{`${b.unclearDate} could be two dates.`}</p>
          </div>}
          <Extras b={b} archived={archived} onArchived={setArchived} topics={topics} keepNames={keepNames} onKeepNames={setKeepNames} together={together} onTogether={personal && b.name && adds > 0 ? setTogether : undefined} />
          {asks.length > 0 && adds > 0 && <fieldset class="lst-req" disabled={busy}>
            <legend>For every task from this file</legend>
            <p class="lst-hint muted">This board asks for {asks.length === 1 ? "this" : "these"} on each new task. A value in the file comes first.</p>
            {asks.map((d) => { const id = `brg-${d.id}`; return (
              <div class="quick-f" key={d.id}>
                <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-hidden="true">*</span><span class="sr-only"> required</span></label>
                <FieldControl def={d} value={values[d.id]} onChange={(v) => setValues((x) => ({ ...x, [d.id]: v }))} people={p.data.people} agents={p.agents} meId={p.meId} id={id} disabled={busy} />
              </div>
            ); })}
          </fieldset>}
          <Places b={b} groups={groups} data={p.data} reviewed={target.reviewed} doneColumn={target.doneColumn} open={placesOpen ?? groups.some((g) => !g.sure && g.key !== "")} onOpen={setPlacesOpen}
            onRole={(role, at) => { setRoles((r) => ({ ...r, [role]: at })); if (role === "status") setTo(new Map()); }} onPlace={(list, column) => setTo((m) => new Map([...m, [list, column]]))} busy={busy} />
          {plan.left.length > 0 && <Disclosure title={`${tasksWord(plan.left.length)} left out`} sub={leftWords(plan.left).join(" ")}>
            <ul class="brg-left">{plan.left.slice(0, LEFT_SHOWN).map((l, i) => <li key={`${i}`}><span>{l.title || "(no name)"}</span> <span class="muted">{reasonWords(l)}</span></li>)}</ul>
            {plan.left.length > LEFT_SHOWN && <p class="muted brg-small">{`And ${count(plan.left.length - LEFT_SHOWN, "more", "more")}.`}</p>}
          </Disclosure>}
        </>}
        </>}
      </div>
    </Dialog>
  );
}
const dayOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** The choices that apply to this file, and only those. */
function Extras({ b, archived, onArchived, topics, keepNames, onKeepNames, together, onTogether }: {
  b: Brought; archived: boolean; onArchived: (v: boolean) => void; topics: string[]; keepNames: boolean; onKeepNames: (v: boolean) => void; together: boolean; onTogether: ((v: boolean) => void) | undefined;
}) {
  const away = b.items.filter((i) => i.archived).length, shown = topics.slice(0, 2).map((t) => `“${t}”`);
  if (!away && !topics.length && !onTogether) return null;
  return <div class="brg-extras">
    {topics.length > 0 && <Checkbox checked={keepNames} onChange={onKeepNames} label={`Keep ${listed(topics.length > 2 ? [...shown, `${topics.length - 2} more`] : shown)} as ${topics.length === 1 ? "a label" : "labels"}`} />}
    {onTogether && <Checkbox checked={together} onChange={onTogether} label={`Keep them together under a milestone called “${b.name}”`} sub="Then you can show only these on the board." />}
    {away > 0 && <Checkbox checked={archived} onChange={onArchived} label={`Also add ${count(away, "archived task", "archived tasks")}`} />}
  </div>;
}

/** Which column of the file is what, and where each list goes. */
function Places({ b, groups, data, reviewed, doneColumn, open, onOpen, onRole, onPlace, busy }: {
  b: Brought; groups: Group[]; data: BoardData; reviewed: boolean; doneColumn: string | undefined; open: boolean; onOpen: (v: boolean) => void;
  onRole: (role: TableRole, at: number) => void; onPlace: (list: string, column: string) => void; busy: boolean;
}) {
  const { table } = b;
  if (!table && !groups.length) return null;
  const columns = [...data.board.columns.filter((c) => !(reviewed && c.id === doneColumn)).map((c) => ({ value: c.id, label: c.name })), { value: NOWHERE, label: "Leave out" }];
  return <Disclosure title="Change what goes where" open={open} onToggle={onOpen}>
    <div class="brg-places">
      {table && <div class="brg-roles">{ROLES.map(([role, label]) => <Select key={role} label={label} value={String(table.roles[role])} disabled={busy}
        options={[...(role === "title" && table.roles.title >= 0 ? [] : [{ value: "-1", label: role === "title" ? "Choose a column" : "Not in this file" }]), ...table.columns.map((c, i) => ({ value: String(i), label: c || `Column ${i + 1}` }))]} onChange={(v) => onRole(role, Number(v))} />)}</div>}
      {groups.length > 0 && <ul class="brg-lists" aria-label="Where each list goes">{groups.slice(0, LISTS_SHOWN).map((g) => (
        <li key={g.key}><span class="brg-list">{g.name} <span class="muted num">{g.tasks}</span></span>
          <Select ariaLabel={`Where ${g.key === FINISHED ? "finished tasks" : `“${g.name}”`} ${g.key === FINISHED ? "go" : "goes"}`} value={g.to} options={columns} disabled={busy} onChange={(v) => onPlace(g.key, v)} /></li>))}</ul>}
      {groups.length > LISTS_SHOWN && <p class="muted brg-small">{`And ${groups.length - LISTS_SHOWN} more, which go to ${data.board.columns[0]?.name ?? "the first column"} unless their name says something else.`}</p>}
      {reviewed && <p class="muted brg-small">Tasks on this board are reviewed before they are done, so finished ones are left out unless you choose another column.</p>}
    </div>
  </Disclosure>;
}
