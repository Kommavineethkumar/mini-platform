// "In focus now" and the choice to be on it: a quiet part under the timer, only in a team workspace or project (inFocus.ts).
import { Chip, LinkButton, useListMotion } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { timeOfDay } from "./BarDryRun";
import { timeInLine } from "./NextEventView";
import { ComingUp, PlanDue } from "./FocusTogetherView";
import { dueRow, type PlanRow } from "./focusTogether";
import { NoteBox, NotesLeft, NotesRead, type Draft, type Editing } from "./FocusNotesView";
import { asking, type Note } from "./focusNotes";
import { everyone, people, peopleWords, type FocusRow, type Mate } from "./inFocus";
import { ReachView } from "./ReachView";
import type { FocusNotes } from "./useFocusNotes";
import type { FocusTogether } from "./useFocusTogether";
import type { Offer } from "./teamFree";
import type { InFocus } from "./useInFocus";
import { useTeamFree, type TeamFree } from "./useTeamFree";

/** How many lines show before "Show 3 more". */
export const ROWS = 5;

function People({ row }: { row: Pick<FocusRow, "me" | "names"> }) {
  return <span class="in-focus-who">{people(row).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text))}</span>;
}

/** Time the team keeps free of meetings, on now or soon: one quiet line, one press, and it can be put away for the day. */
function KeptFree({ offer: o, onStart, onJoin, onAway }: { offer: Offer; onStart: () => void; onJoin: (row: FocusRow) => void; onAway: () => void }) {
  const { join } = o;
  return <div class="coming-due" data-kept-free title={join && join.names.length > 3 ? join.names.join(", ") : undefined}>
    <span class="in-focus-line">{join ? <><People row={{ me: false, names: join.names }} /> {join.names.length > 1 ? "are" : "is"} focusing in the time your team keeps free of meetings</>
      : o.on ? <>Your team keeps this time free of meetings, until {timeInLine(o.end)}</> : <>Your team keeps {timeInLine(o.start)} to {timeInLine(o.end)} free of meetings</>}</span>
    <span class="in-focus-acts">
      <LinkButton tone="muted" label="Not today, put this away until tomorrow" onClick={onAway}>Not today</LinkButton>
      {join ? <Chip size="sm" icon="play" label={`Join ${peopleWords({ me: false, names: join.names })} until ${timeOfDay(join.until)}`} title={`Start your own block that ends at ${timeOfDay(join.until)}`} onClick={() => onJoin(join)}>Join</Chip>
        : <Chip size="sm" icon="play" title={o.toEnd ? `Start your own block that ends at ${timeOfDay(o.end)}` : "Start your own block"} onClick={onStart}>{o.toEnd ? `Focus until ${timeOfDay(o.end)}` : `Focus for ${o.minutes} min`}</Chip>}
    </span>
  </div>;
}

export function InFocusView({ me, focus, notes, together, began, usual, lengths, active, canJoin, free, onJoin, onPlan, onKept, onLost }: {
  /** The person looking. */
  me: string | undefined;
  focus: InFocus;
  notes: FocusNotes | undefined;
  /** The plans to focus together at a time. */
  together: FocusTogether | undefined;
  /** When the last block of the person's own began here. */
  began: number | null;
  /** The length Start would use, and the saved ones. */
  usual: number;
  lengths: readonly number[];
  /** A block of the person's own is on. Then who else is in focus takes one line, and nothing here asks for anything. */
  active: boolean;
  /** The timer is read and no block is on here: one that ends with theirs can start, and a note can be written. */
  canJoin: boolean;
  /** The day's time that the team keeps free of meetings, and what goes before it. */
  free: TeamFree;
  onJoin: (row: FocusRow) => void;
  /** Start the block of a plan whose time has come. */
  onPlan: (row: PlanRow) => void;
  /** Start a block in time the team keeps free of meetings. */
  onKept: (offer: Offer) => void;
  /** The Join the person was on is gone, and nothing here can take the keyboard: the timer should. */
  onLost: () => void;
}) {
  const { rows, place, mayShare, sharing } = focus;
  const id = useId();
  const [all, setAll] = useState(false);
  const shown = all || active ? rows : rows.slice(0, ROWS), more = rows.length - shown.length;
  // Folded again with each block.
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [active]);
  const folded = active && rows.length > 1 && !open;

  // A note being written is kept through anything that takes its line away: the line moving, their block ending, one's own starting.
  const [draft, setDraft] = useState<Draft>(), [said, setSaid] = useState(""), [lost, setLost] = useState("");
  const written = useRef(draft);
  written.current = draft;
  const here = new Set(rows.flatMap((r) => r.others.map((o) => o.id)));
  const reach = new Set(rows.flatMap((r) => r.others.flatMap((o) => (o.reach ? [o.id] : []))));
  const under = (d: Draft) => rows.find((r) => r.others.some((o) => (d.to ? o.id === d.to : d.who.some((w) => w.id === o.id))))?.key;
  const box = canJoin ? draft : undefined, boxAt = box && under(box);
  const lines = !box || boxAt === undefined || shown.some((r) => r.key === boxAt) ? shown : rows;
  const boxEl = useRef<HTMLLIElement>(null), back = useRef<Draft>();
  const writing = !!boxEl.current?.contains(document.activeElement), wrote = useRef<Element | null>(null);
  wrote.current = writing ? document.activeElement : null;
  useLayoutEffect(() => {
    // Moved to another line, the box lets go of the keyboard.
    if (wrote.current instanceof HTMLElement && wrote.current.isConnected && document.activeElement !== wrote.current && document.activeElement === document.body) wrote.current.focus();
    const from = back.current;
    if (!from || draft) return;
    back.current = undefined;
    const at = under(from);
    if (at !== undefined) section.current?.querySelector<HTMLElement>(`[data-leave="${at}"] button`)?.focus();
  });
  const leave = async (to: { id: string; name: string }, now: boolean) => {
    const mine = draft;
    if (!mine || !notes) return;
    back.current = mine;
    setDraft(undefined); setLost(""); setSaid("");
    if (await notes.leave(to, mine.text, now)) { setSaid(notes.offline ? `Your note for ${to.name} goes out when Mini can reach ${place} again.` : `Your note for ${to.name} is left.`); return; }
    if (written.current) setLost(`Your note for ${to.name} was not left: “${mine.text}”`);
    else setDraft({ ...mine, problem: "Your note was not left. Try again." });
  };
  const takeBack = async (n: { id: string; who: string }) => {
    setLost(""); setSaid("");
    if (await notes?.remove([n.id])) setSaid(notes?.offline ? `Your note for ${n.who} is taken back when Mini can reach ${place} again.` : `Your note for ${n.who} is taken back.`);
    else setLost(`Your note for ${n.who} could not be taken back. Try again.`);
  };

  // An answer that comes in while the page is open is said once, as it is written under the note.
  const answers = useRef<Map<string, Note["answer"]>>();
  const came = (notes?.left ?? []).map((n) => `${n.id} ${n.answer ?? ""}`).join("\n");
  useEffect(() => {
    const before = answers.current;
    answers.current = new Map(notes?.left.map((n) => [n.id, n.answer]));
    const n = before && notes?.left.find((x) => before.has(x.id) && before.get(x.id) !== x.answer && (x.answer === "after" || x.answer === "coming"));
    if (n) setSaid(n.answer === "coming" ? `${n.who} is coming.` : `${n.who} answers your note after this block.`);
  }, [came]);

  // A note of their own that they are changing: kept in the same way.
  const [edit, setEdit] = useState<Editing>();
  const change = async (text: string) => {
    if (!edit || !notes) return;
    const { n } = edit;
    setLost(""); setSaid("");
    const came = await notes.change(n.id, text), problem = came === "failed" ? "Your change was not saved. Try again." : came === "offline" ? `Mini cannot reach ${place} right now, so your note is as it was. Try again later.` : "";
    // One that was read in the meantime says so in its own place.
    if (came === "done") { setEdit((e) => (e?.n.id === n.id ? undefined : e)); setSaid(`Your note for ${n.who} is changed.`); }
    else setEdit((e) => (e?.n.id === n.id ? { n, text, ...(problem ? { problem } : {}) } : e));
  };
  const clearRead = async () => {
    setLost(""); setSaid("");
    if (!await notes?.remove(notes.read.flatMap((r) => r.ids))) setLost("That was not saved. Try again.");
  };

  // Someone else's block can end while the keyboard is on its Join: the next stop here takes over. When it left because the
  // person's own block began, the timer card takes it (App).
  const section = useRef<HTMLElement>(null), held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = held.current;
    if (!was || was.isConnected) return;
    held.current = null;
    if (!canJoin || !document.hasFocus() || (document.activeElement && document.activeElement !== document.body)) return;
    const next = section.current?.querySelector<HTMLElement>("button:not(:disabled)");
    if (next) next.focus(); else onLost();
  });

  // The box for a note opens under a line, and the lines after it make room.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, [...lines.flatMap((r) => [r.key, ...(boxAt === r.key ? ["note"] : [])]), ...(box && boxAt === undefined ? ["note"] : [])]);
  /** Teammates Focus has seen here, for the list of who may reach the person. That somebody left a note is not told while a block runs. */
  const met: Mate[] = [...rows.flatMap((r) => r.others), ...(together?.rows.flatMap((r) => r.others) ?? []), ...[...(notes?.left ?? []), ...(active ? [] : notes?.got ?? [])].map((n) => ({ id: n.with, name: n.who }))];
  const left = canJoin && !!(notes?.left.length || notes?.read.length || edit);
  // A plan whose time has come is offered while no block of the person's own runs, here or on another computer.
  const due = together && canJoin && !focus.elsewhere ? dueRow(together.rows, Date.now(), began) : undefined;
  const { offer, notToday } = useTeamFree(canJoin && !focus.elsewhere && !due, free, focus.at, { rows, plans: together?.rows ?? [], usual });
  const putAway = async () => { setLost(""); setSaid("Put away for today."); if (!await notToday()) { setSaid(""); setLost("That was not saved. Try again."); } };
  /** Said and offered above, so its line has no second Join. */
  const joined = (r: FocusRow) => (due ? Math.floor(due.end / 60_000) === Math.floor(r.until / 60_000) : offer?.join?.key === r.key);
  const plans = canJoin && !!together && (!!due || together.coming.length > 0 || together.mayWrite);
  const out = async (row: PlanRow) => { setLost(""); if (!await together?.notThisTime(row)) setLost("That was not saved. Try again."); };
  if (!rows.length && !mayShare && !left && !box && !plans && !offer) return null;
  const noteBox = box && notes && <li key={`note ${box.who.map((w) => w.id).join(" ")}`} data-flip-key="note" ref={boxEl} class="in-focus-box"><NoteBox draft={box} here={here} reach={reach} asked={(id) => asking(notes.left, id)} place={place} full={notes.full} onChange={setDraft} onSend={(to, now) => void leave(to, now)} onClose={() => { back.current = box; setDraft(undefined); }} /></li>;
  return <section ref={section} class={`in-focus${active ? " calm" : ""}`} aria-label="Focus together" data-mini-region="in-focus" data-mini-region-label="Focus together"
    onFocusIn={(e) => { held.current = e.target as HTMLElement; }}
    onFocusOut={(e) => { const el = e.target as HTMLElement; queueMicrotask(() => { if (held.current === el && el.isConnected) held.current = null; }); }}>
    {together && <PlanDue row={due} mayWrite={together.mayWrite} onStart={onPlan} onOut={(row) => void out(row)} />}
    {offer && <KeptFree offer={offer} onStart={() => onKept(offer)} onJoin={onJoin} onAway={() => void putAway()} />}
    {(rows.length > 0 || noteBox) && <div class={`in-focus-now${open ? " open" : ""}`}>
      {rows.length > 0 && <h2 id={`${id}-h`}>In focus now</h2>}
      {folded && <span class="in-focus-line"><People row={everyone(rows)} /></span>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      {!folded && <ul ref={list} class="in-focus-list" role="list" aria-labelledby={rows.length ? `${id}-h` : undefined}>
        {[...lines.flatMap((r) => [<li key={r.key} data-flip-key={r.key} title={r.names.length > 2 ? r.names.join(", ") : undefined}>
          <span class="in-focus-line"><People row={r} /> <span class="in-focus-until">until {timeOfDay(r.until)}</span></span>
          {canJoin && <span class="in-focus-acts">
            {notes?.mayWrite && r.others.length > 0 && <span data-leave={r.key}><LinkButton tone="muted" expanded={boxAt === r.key} label={`Leave a note for ${r.others.length > 1 ? "one of " : ""}${peopleWords({ me: false, names: r.names })}`}
              onClick={() => { setSaid(""); if (boxAt === r.key) { setDraft(undefined); return; } setDraft({ who: r.others, to: r.others.length === 1 ? r.others[0]?.id ?? "" : "", text: draft?.text ?? "" }); }}>Leave a note</LinkButton></span>}
            {r.join !== null && !joined(r) && <Chip size="sm" icon="play" label={`Join ${peopleWords({ me: false, names: r.names })} until ${timeOfDay(r.until)}`} title={`Start your own block that ends at ${timeOfDay(r.until)}`} onClick={() => onJoin(r)}>Join</Chip>}
          </span>}
        </li>, ...(boxAt === r.key ? [noteBox] : [])]), boxAt === undefined && noteBox]}
      </ul>}
      {active && rows.length > 1 && <LinkButton tone="muted" expanded={open} label={open ? "Show less of who is in focus" : "Show who is in focus until when"} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show"}</LinkButton>}
    </div>}
    {!folded && lines.length < rows.length && <LinkButton tone="muted" onClick={() => setAll(true)}>Show {more} more</LinkButton>}
    {together && <ComingUp together={together} show={canJoin} place={place} usual={usual} lengths={lengths} />}
    {left && notes && <NotesLeft notes={notes} here={here} reach={reach} place={place} edit={edit} onEdit={setEdit} onSave={(text) => void change(text)} onTakeBack={(n) => void takeBack(n)} />}
    {left && notes && <NotesRead notes={notes} onOk={() => void clearRead()} />}
    {notes && <p class="sr-only" role="status">{canJoin ? said : ""}</p>}
    {lost && canJoin && <p role="alert" class="in-focus-note">{lost}</p>}
    {mayShare && <div class="in-focus-share">
      <label id={`${id}-l`} for={`${id}-s`}>Let others see when I’m focusing</label>
      <button id={`${id}-s`} type="button" role="switch" class="mini-switch" aria-checked={sharing === true} aria-labelledby={`${id}-l`} aria-describedby={`${id}-d`} disabled={sharing === undefined} onClick={() => focus.share(!sharing)}><span class="thumb" /></button>
      <p id={`${id}-d`}>Shows everyone in <bdi>{place}</bdi> your name{focus.chosen.length > 0 ? ", when your block ends and who can reach you" : " and when your block ends"}, never what it is about. Kept up to date while Focus is open.</p>
    </div>}
    {mayShare && sharing && notes?.mayWrite && <ReachView me={me} chosen={focus.chosen} met={met} place={place} onChoose={focus.choose} />}
    {focus.unsaved && <p role="alert" class="in-focus-note">Your choice could not be saved. Try again.</p>}
    {(focus.behind || (plans && together.offline && together.coming.length > 0)) && <p role="status" class="in-focus-note">Mini cannot reach <bdi>{place}</bdi> right now, so this may be out of date.</p>}
  </section>;
}
