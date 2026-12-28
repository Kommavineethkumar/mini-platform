// Request forms on screen (forms.ts, useForms.ts): the board's forms and what this person asked for, filling one in, and making one.
// Opened from the board's More menu, or from "Make a request" beside "New task" once the board has a form. Loaded when first opened.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, Chip, DateField, Dialog, Disclosure, Empty, ErrorNote, Field, Icon, IconButton, ListRow, MenuItem, MenuSep, Popover, Select, TextArea, ago, useFieldId } from "@mini/kit";
import { mini } from "@mini/sdk";
import { userAddress } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import type { BoardData, Comment, Ctx, FieldDef, FieldValues, Person, Task } from "./core";
import { FieldControl } from "./fields";
import {
  ABOUT_MAX, ASK_KINDS, CHOICE_MAX, LABEL_MAX, LONG_MAX, MAX_ASKS, MAX_CHOICES, NAME_MAX, STARTS, TAG_MAX, TITLE_MAX, YES,
  FORM_MOVED_ON, FORM_NOT_SENT, addedAsk, answerProblems, blankForm, draftOf, draftProblems, formWords, refusedOf, requestFor, requestTask, seenBy, tooLong, untouched,
  type Answers, type AskDraft, type AskKind, type FormAsk, type FormDraft, type Named, type RequestForm,
} from "./forms";
import { Incoming, type IncomingProps } from "./WhatCameIn";
import { waitingWords } from "./incoming";
import { useSaid } from "./handReads";
import { NO_LINKS, type LinksByTask, type WorkLink } from "./linkedWork";
import { MyRequest, doneShown, saysMore, waitsForAsker } from "./MyRequest";
import { OtherTeams } from "./OtherTeams";
import type { AppNames } from "./privateWork";
import { RefusedRow } from "./RefusedRow";
import { factsOf, fitsStill, lookAgain, openThere, sendToOther, whereWords, type OtherBoard } from "./otherForms";
import { shortDay } from "./plan";
import { AwayInstead } from "./AwayInstead";
import { useAway } from "./useAway";
import { onlyHere } from "./offlineBoard";
import { APP_ID, type BoardApi, type NewTask } from "./portal";
import type { FormPlace, FormStore } from "./useForms";
import type { TakeBack } from "./useSavedViews";
import "./requestForms.css";

export interface RequestFormsProps extends Pick<IncomingProps, "came" | "onHand" | "find" | "waits"> {
  ctx: Ctx;
  store: FormStore;
  /** The board's project or workspace, by name. */
  place: string;
  /** The columns a task may be made in, and all of them. */
  addTo: readonly Named[]; columns: readonly Named[]; doneColumn: string | undefined;
  people: readonly Person[]; meId: string; agents: string[]; today: string;
  /** Fields this board asks for on every task. */
  required: readonly FieldDef[];
  /** This person may add tasks here. */
  canWrite: boolean;
  tasks: readonly Task[];
  /** The board as it is, and its calls: what this person asked for is looked over from the list. */
  data: BoardData; api: BoardApi;
  /** What is linked to its tasks for everyone on it. */
  links?: LinksByTask; names: AppNames;
  onOpenWork: (link: WorkLink) => void;
  /** A task as the Portal has it now. */
  onTask: (t: Task) => void;
  /** The form to open first, when a link named one. Another object is another press, also for the same form. */
  start?: { start: string | null; /** Open on what came in. */ came?: true };
  /** Makes the task. Throws, with the reason in words, when it was not made. */
  onSend: (task: NewTask, form: RequestForm) => Promise<Task>;
  /** The id a task that was made without a connection has, once it is sent. */
  sentAs?: (task: string) => string | undefined;
  onOpen: (task: string) => void;
  onClose: () => void;
}
/** A form of another board, with that board as it was when the form was opened. `follows`: the request that was sent is followed. */
interface There { at: OtherBoard; data: BoardData; me: string; follows?: boolean }
type At = { is: "list" } | { is: "came" } | { is: "fill"; id: string } | { is: "edit"; id: string | null } | { is: "sent"; task: Task; form: RequestForm; there?: There } | { is: "others" } | { is: "ask"; form: RequestForm; there: There; /** That team removed it meanwhile. */ gone?: boolean };

/** A link that opens the form for a teammate who can open this board. It holds ids and no name. */
const copyLink = (form: RequestForm, ctx: Ctx) => {
  const text = itemLink({ app: APP_ID, key: form.id, workspace: ctx.workspace, ...(ctx.project ? { project: ctx.project } : {}) }), no = () => mini.ui.toastError("Could not copy the link.");
  if (!text || !navigator.clipboard?.writeText) { no(); return; }
  navigator.clipboard.writeText(text).then(() => mini.ui.toast(`Link to “${form.name}” copied. It opens for people who can open this board.`), no);
};
const askAccess = (item: string) => mini.collab?.who?.({ item, ask: true });

export function RequestForms(p: RequestFormsProps) {
  const [at, setAt] = useState<At>(() => (p.start?.start ? { is: "fill", id: p.start.start } : { is: p.start?.came ? "came" : "list" })), first = useRef(p.start);
  // A link pressed while this is open. One that is being filled in or written stays, with what was typed.
  useEffect(() => {
    const id = p.start?.start;
    if (!id || p.start === first.current) return;
    first.current = p.start;
    if (["list", "came", "others", "sent"].includes(at.is)) setAt({ is: "fill", id });
    else if (at.is !== "fill" || at.id !== id) mini.ui.toast("Close this form first, then open the link again.");
  }, [p.start]);
  const list = () => setAt({ is: "list" }), others = () => setAt({ is: "others" });
  /** The same screens for another board: its people, columns and fields, and its task when the request is sent. */
  const over = ({ at: b, data, me }: There): RequestFormsProps => ({ ...p, ...factsOf(data), data, place: whereWords(b.target, p.ctx), meId: me, canWrite: true, onOpen: (task) => { p.onClose(); openThere(b.target, task, (o) => mini.ui.openView(o)); } });
  const place: FormPlace = useMemo(() => ({ columns: p.addTo, people: p.people }), [p.addTo, p.people]);
  // A screen somebody writes in stays while the room behind it opens again, as it does when their role or the project's name changes.
  const held = useRef<At | null>(null), stays = held.current === at;
  const form = at.is === "fill" || at.is === "edit" ? p.store.list.find((f) => f.id === at.id) : undefined;
  if (at.is === "fill" && (form || p.store.known || stays)) { held.current = at; return <FillForm key={at.id} p={p} form={form} onBack={list} onSent={(task, sent) => setAt({ is: "sent", task, form: sent })} />; }
  if (at.is === "edit" && (p.store.mayWrite || stays)) { held.current = at; return <EditForm key={at.id ?? "new"} p={p} place={place} form={form} onBack={list} />; }
  if (at.is === "sent") return at.there ? <Sent p={over(at.there)} task={at.task} form={at.form} there={at.there} onAgain={others} /> : <Sent p={p} task={p.tasks.find((t) => t.id === (p.sentAs?.(at.task.id) ?? at.task.id)) ?? at.task} form={at.form} onAgain={list} />;
  if (at.is === "came") return <Incoming came={p.came} columns={p.columns} people={p.people} meId={p.meId} place={p.place} canWrite={p.canWrite} onHand={p.onHand} find={p.find} waits={p.waits} told={p.store.told} onOpen={p.onOpen} onBack={list} onClose={p.onClose} />;
  if (at.is === "others") return <OtherTeams ctx={p.ctx} names={p.names} onBack={list} onClose={p.onClose} onPick={(b, picked, data, me) => setAt({ is: "ask", form: picked, there: { at: b, data, me } })} onOpen={(r) => { p.onClose(); openThere(r.target, r.task.id, (o) => mini.ui.openView(o)); }} />;
  if (at.is === "ask") {
    const { there, form: theirs } = at, now = { ...there };
    return <FillForm key={theirs.id} elsewhere form={at.gone ? undefined : theirs} onBack={others} onSent={(task, sent) => setAt({ is: "sent", task, form: sent, there: now })}
      p={{ ...over(there), onSend: async (task, form) => {
        // That board is not followed here, so it is looked at again before anything is added to it.
        const seen = await lookAgain(there.at.target, form.id), open = !!seen.form && !seen.form.shut;
        if (!open || seen.form?.at !== form.at || !fitsStill(task, seen.data)) {
          setAt({ is: "ask", form: seen.form ?? form, there: { ...there, data: seen.data }, gone: !seen.form });
          throw new Error(open ? FORM_MOVED_ON : FORM_NOT_SENT);
        }
        const made = await sendToOther(there.at.target, seen.data, task, form, there.me);
        now.follows = made.follows;
        return made.task;
      } }} />;
  }
  return <FormList key={p.data.board.id} p={p} place={place} onCame={() => setAt({ is: "came" })} onOthers={others} onFill={(id) => setAt({ is: "fill", id })} onEdit={(id) => setAt({ is: "edit", id })} />;
}

const isDone = (t: Task, doneColumn: string | undefined): boolean => !!doneColumn && t.column === doneColumn;

/** What this person asked for here, the newest first. */
function useMyRequests(p: RequestFormsProps): { task: Task; form: string; at: number; done: boolean }[] {
  return useMemo(() => p.tasks.flatMap((task) => { const r = requestFor(p.store.requests, task); return r?.person === p.meId ? [{ task, form: r.form.name, at: r.at, done: isDone(task, p.doneColumn) }] : []; }).sort((a, b) => b.at - a.at), [p.tasks, p.store.requests, p.meId, p.doneColumn]);
}

function FormList({ p, place, onCame, onOthers, onFill, onEdit }: { p: RequestFormsProps; place: FormPlace; onCame: () => void; onOthers: () => void; onFill: (id: string) => void; onEdit: (id: string | null) => void }) {
  const { store } = p, { list, mayWrite } = store, asked = useMyRequests(p), turned = useMemo(() => { const there = new Set(p.tasks.map((t) => t.id)); return refusedOf(store.requests, store.refusals, p.meId, (id) => there.has(id), Date.now()); }, [p.tasks, store.requests, store.refusals, p.meId]);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null), picked = menu && list.find((f) => f.id === menu.id);
  const open = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of p.tasks) { const r = requestFor(store.requests, t); if (r && !isDone(t, p.doneColumn)) n.set(r.form.id, (n.get(r.form.id) ?? 0) + 1); }
    return n;
  }, [p.tasks, store.requests, p.doneColumn]);
  const change = async (what: Promise<TakeBack | null>, words: string) => { const back = await what; if (back) store.told(words, back); };
  const then = (what: () => void) => () => { setMenu(null); what(); };
  const said = useSaid(p.api, p.meId && `${p.ctx.account} ${p.meId}`, useMemo(() => asked.filter((r) => saysMore(r.task, Date.now())).map((r) => r.task), [asked]), true);
  const saidOf = (t: Task): Comment[] | null => (saysMore(t, Date.now()) ? said.of(t.id) ?? null : null), stay = useRef(new Set<string>());
  const mine = [...asked.filter((r) => !r.done), ...doneShown(asked.filter((r) => r.done), (r) => r.task.id, (r) => waitsForAsker(r.task, p.data, saidOf(r.task), p.meId), stay.current)];
  const team = p.place || "this team";
  return (
    <Dialog title="Request forms" sub={list.length ? `Ask ${team} for something. Each request becomes a task on this board.` : undefined} width={560} onClose={p.onClose} first=".rf-list .mini-lr button, .btn.primary"
      footer={<>{mayWrite && list.length > 0 && <Button icon="plus" onClick={() => onEdit(null)}>New form</Button>}<span class="grow" /><Button onClick={p.onClose}>Close</Button></>}>
      <div class="rf">
        {!p.canWrite && list.length > 0 && <NoSending place={p.place} />}
        {list.length === 0 ? (store.known ? (
          <Empty icon="hand" title="No request forms yet" sub={mayWrite ? `Make a short form for what people often ask ${team} for. Each answer becomes a task here, and whoever asked can follow it until it is done.` : `${p.place || "This team"} has not made one. When it does, you find it here.`}
            action={mayWrite ? <Button kind="primary" icon="plus" onClick={() => onEdit(null)}>Make a form</Button> : undefined} />
        ) : <p class="muted" role="status">Opening the forms…</p>) : (
          <ul class="rf-list" aria-label="Forms">{list.map((f) => {
            const n = open.get(f.id) ?? 0;
            return (
              <li key={f.id}>
                <ListRow icon="doc" title={f.name} sub={f.shut ? "Takes no requests for now" : f.about || formWords(f, place)} meta={n ? `${n} open` : undefined} trail={<Icon name="right" size={14} />} onClick={() => onFill(f.id)}
                  actions={mayWrite ? <IconButton icon="more" label={`More for ${f.name}`} haspopup="menu" expanded={menu?.id === f.id}
                    onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((m) => (m ? null : { x: Math.max(8, r.right - 220), y: r.bottom + 4, id: f.id })); }} /> : undefined} />
              </li>
            );
          })}</ul>
        )}
        {mine.length + turned.length > 0 && <section class="rf-mine" aria-labelledby="rf-mine-t">
          <h3 id="rf-mine-t" class="cap">Your requests</h3>
          <ul class="rf-list">{turned.map((r) => <RefusedRow key={r.task} title={r.title} sub={`${r.form} · ${ago(r.at)}`} no={r.no} />)}{mine.map(({ task, form, at }) => (
            <MyRequest key={task.id} task={task} data={p.data} sub={`${form} · ${ago(at)}`} meId={p.meId} api={p.api} comments={saidOf(task)} links={(p.links ?? NO_LINKS).get(task.id) ?? []} names={p.names}
              onOpen={() => p.onOpen(task.id)} onOpenWork={p.onOpenWork} onRead={p.onTask} onSaid={(c: Comment) => said.add(task.id, c.author.id, c.body)} onCheck={() => said.again(task.id)} />
          ))}</ul>
        </section>}
        <ul class="rf-list rf-others">{p.came.waiting.length + p.came.taken.length > 0 && <li><ListRow wrap icon="clock" title="What came in" sub={waitingWords(p.came.waiting, Date.now())} trail={<Icon name="right" size={14} />} onClick={onCame} /></li>}<li><ListRow wrap icon="users" title="Ask another team" sub="Forms of the other boards you can add tasks to, and what you asked them for" trail={<Icon name="right" size={14} />} onClick={onOthers} /></li></ul>
      </div>
      {menu && picked && (
        <Popover x={menu.x} y={menu.y} width={220} label={`${picked.name}: more`} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={then(() => onEdit(picked.id))}>Change this form</MenuItem>
          <MenuItem icon="link" onClick={then(() => copyLink(picked, p.ctx))}>Copy link</MenuItem>
          <MenuItem icon={picked.shut ? "check" : "pause"} onClick={then(() => void change(store.shut(picked, !picked.shut), picked.shut ? `“${picked.name}” takes requests again` : `“${picked.name}” takes no requests for now`))}>{picked.shut ? "Take requests again" : "Stop taking requests"}</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={then(() => void change(store.remove(picked), `Removed “${picked.name}”. Its tasks stay on the board.`))}>Remove for everyone</MenuItem>
        </Popover>
      )}
    </Dialog>
  );
}

function NoSending({ place }: { place: string }) {
  return <Banner role="note" icon="lock" action={mini.collab ? <Button size="sm" onClick={() => askAccess(place ? `the ${place} board` : "this board")}>Ask for access…</Button> : undefined}>You can view this board but not add to it, so you cannot send a request here yet.</Banner>;
}

/** One question of a form that is being filled in. */
function AskControl({ ask, value, error, today, disabled, onInput }: { ask: FormAsk; value: string; error: string | undefined; today: string; disabled: boolean; onInput: (v: string) => void }) {
  const id = useFieldId("rf"), label = ask.need || ask.kind === "yes" ? ask.label : `${ask.label} (optional)`;
  if (ask.kind === "yes") return <Checkbox checked={value === YES} disabled={disabled} label={label} onChange={(v) => onInput(v ? YES : "")} />;
  if (ask.kind === "text") return <TextArea label={label} value={value} rows={3} maxLength={LONG_MAX} disabled={disabled} required={ask.need} error={error} onInput={onInput} />;
  if (ask.kind === "due" || ask.kind === "date") return <DateField label={label} value={value} min={ask.kind === "due" ? today : "1970-01-01"} max="2200-12-31" disabled={disabled} error={error} onInput={onInput} />;
  if (ask.kind === "choice") return (
    <fieldset class="rf-pick" disabled={disabled} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined}>
      <legend class="lbl">{label}</legend>
      {(ask.choices ?? []).map((c) => <label key={c}><input type="radio" name={id} value={c} checked={value === c} onChange={() => onInput(c)} /> <span>{c}</span></label>)}
      {error && <p id={`${id}-e`} class="rf-err" role="alert">{error}</p>}
    </fieldset>
  );
  return <Field label={label} value={value} disabled={disabled} required={ask.need} error={error} onInput={(v) => onInput(v.slice(0, ask.need ? TITLE_MAX : LONG_MAX))} />;
}

/** The keyboard goes to the first thing that still needs something. */
const toFirstWrong = (box: HTMLElement | null) => requestAnimationFrame(() => {
  // Within a question it is the part that is marked, such as its choices, and the first one only when none is.
  const first = box?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong]');
  const el = first?.matches("[data-wrong]") ? first.querySelector<HTMLElement>('[aria-invalid="true"]') ?? first.querySelector<HTMLElement>("input, textarea, select, button") : first;
  (el?.matches(".rf-pick") ? el.querySelector<HTMLElement>("input") : el)?.focus();
  // The words that say what is wrong stand under it.
  (el?.closest<HTMLElement>("[data-wrong]") ?? el)?.scrollIntoView?.({ block: "nearest" });
});

function FillForm({ p, form: now, elsewhere, onBack, onSent }: { p: RequestFormsProps; /** It is on another board than the one behind it. */ elsewhere?: boolean; form: RequestForm | undefined; onBack: () => void; onSent: (task: Task, form: RequestForm) => void }) {
  // One that a teammate takes away stays on screen, so that nothing typed is lost.
  const last = useRef(now), first = useRef(now?.at);
  if (now) last.current = now;
  const form = last.current;
  const [answers, setAnswers] = useState<Answers>({}), [fields, setFields] = useState<FieldValues>({});
  const [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null), alive = useRef(true), sending = useRef(false);
  // The keyboard starts in the first answer, past the words above it on who will see them.
  useEffect(() => { box.current?.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled])")?.focus(); }, []);
  useEffect(() => () => { alive.current = false; }, []);
  // Whom the form gives it to may be away; whoever asks can choose the one who covers. Another team's days away are not known here.
  const away = useAway(p.people, p.meId, p.today, !elsewhere && !!form?.give), [instead, setInstead] = useState<{ for: string; who: Person } | null>(null), backTo = useRef<HTMLParagraphElement>(null);
  if (!form) return (
    <Dialog title="This form is not here" width={420} onClose={p.onClose} footer={<><Button onClick={onBack}>See the other forms</Button><Button kind="primary" onClick={p.onClose}>Close</Button></>}>
      <p>It was removed, or it is on another board.</p>
    </Dialog>
  );
  const { task: asked, column, give: named } = requestTask(form, answers, { columns: p.addTo, people: p.people });
  // Whoever was chosen gets it only while they cover for that person on the day it is due: another day may need nobody else.
  const covers = named ? away.cover(named.id, asked.due ?? null) : null, chose = named && instead?.for === named.id ? instead.who : undefined;
  const other = chose && covers?.id === chose.id ? covers : undefined, back = !!chose && !other;
  const give = other ?? named, to = other && userAddress(other.id), task = to ? { ...asked, assignee: to } : asked;
  const gone = named && named.id !== p.meId ? away.line(named.id, asked.due ?? null) : "";
  const wrong = answerProblems(form, answers, p.today), missing = p.required.filter((d) => { const v = fields[d.id]; return v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length); });
  const long = tooLong(task.notes ?? ""), open = now && !now.shut ? now : undefined, may = p.canWrite && !!open;
  // While the forms are read again nothing is known of this one: it cannot be sent, and nobody is told that it is gone.
  const closed = !open && (elsewhere || p.store.known);
  const send = async () => {
    if (sending.current || !may) return;
    setTried(true); setError("");
    if (Object.keys(wrong).length || missing.length || long) { toFirstWrong(box.current); return; }
    sending.current = true; setBusy(true);
    try {
      const made = await p.onSend({ ...task, ...(p.required.length ? { fields: Object.fromEntries(p.required.map((d) => [d.id, fields[d.id]])) } : {}) }, form);
      if (alive.current) onSent(made, form);
    } catch (e) { if (alive.current) setError((e as Error).message || "Your request was not sent. Try again."); }
    finally { sending.current = false; if (alive.current) setBusy(false); }
  };
  const goes = [column && `It goes to ${column.name}`, give && `${give.id === p.meId ? "you" : give.name} ${give.id === p.meId ? "get" : "gets"} it`].filter(Boolean).join(" and ");
  return (
    <Dialog title={form.name} sub={elsewhere ? [`For ${p.place}`, form.about].filter(Boolean).join(". ") : form.about} width={520} onClose={p.onClose} typed={busy ? undefined : [answers, fields]}
      footer={<><Button disabled={busy} onClick={onBack}>Back</Button><span class="grow" />{p.canWrite && <Button kind="primary" busy={busy} disabled={!open} onClick={() => void send()}>Send request</Button>}</>}>
      <div ref={box} class="rf">
        {!p.canWrite && <NoSending place={p.place} />}
        {p.canWrite && closed && <Banner tone="warn" icon="pause">{now ? "This form takes no requests for now." : "Somebody removed this form while it was open. What you wrote is still here to copy."}</Banner>}
        {may && open.at !== first.current && <Banner role="note">This form was changed while it was open. Check your answers before you send them.</Banner>}
        <p class="rf-seen" data-tells><Icon name="users" size={14} /><span>{goes && `${goes}. `}{seenBy(p.place)}{mini.collab && !elsewhere && <> <button type="button" class="rf-link" onClick={() => mini.collab?.who?.({ item: form.name })}>See who that is</button></>}</span></p>
        {may && named && (gone || back) && <div class="rf-away">
          <p ref={backTo} class="rf-note" role="status" tabIndex={-1}>{other ? `${other.name} covers for ${named.name}, who is away.` : [back && `${named.name} gets it, not ${chose?.name}.`, gone ? `${named.name} is ${gone.charAt(0).toLowerCase()}${gone.slice(1)}.` : `${named.name} is not away then.`].filter(Boolean).join(" ")}</p>
          {other ? <div><Button size="sm" kind="ghost" disabled={busy} onClick={() => { setInstead(null); backTo.current?.focus(); }}>Choose {named.name} again</Button></div>
            : <AwayInstead cover={covers} name={named.name} disabled={busy} onChoose={(x) => { setInstead({ for: named.id, who: x }); backTo.current?.focus(); }} />}
        </div>}
        {form.asks.map((a) => <div key={a.id} data-wrong={tried && wrong[a.id] ? "" : undefined}><AskControl ask={a} value={answers[a.id] ?? ""} error={tried ? wrong[a.id] : undefined} today={p.today} disabled={busy || !p.canWrite} onInput={(v) => setAnswers((x) => ({ ...x, [a.id]: v }))} /></div>)}
        {p.canWrite && p.required.map((d) => { const id = `rf-${d.id}`, bad = tried && missing.includes(d); return (
          <div class="quick-f" key={d.id} data-wrong={bad ? "" : undefined}>
            <label id={`${id}-l`} for={id} class="lbl">{d.name}</label>
            <FieldControl def={d} value={fields[d.id]} onChange={(v) => setFields((x) => ({ ...x, [d.id]: v }))} people={[...p.people]} agents={p.agents} meId={p.meId} id={id} disabled={busy} invalid={bad || undefined} errorId={`${id}-e`} />
            {bad && <p id={`${id}-e`} class="rf-err" role="alert">This board asks for this on every task.</p>}
          </div>
        ); })}
        {long && <ErrorNote error={long} />}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}

function Sent({ p, task, form, there, onAgain }: { p: RequestFormsProps; task: Task; form: RequestForm; there?: There; onAgain: () => void }) {
  const column = p.columns.find((c) => c.id === task.column)?.name, who = p.people.find((x) => `user:${x.id}` === task.assignee || x.id === task.assignee);
  const facts = [column && `In ${column}`, who && `Given to ${who.id === p.meId ? "you" : who.name}`, task.due && `Due ${shortDay(task.due)}`].filter(Boolean).join(" · ");
  const waits = onlyHere(task.id);
  return (
    <Dialog title={waits ? "Your request waits here" : there ? `Your request is on the ${p.place} board` : "Your request is on the board"} sub={form.name} width={440} onClose={p.onClose} first=".df .btn.primary"
      footer={<><Button onClick={onAgain}>Ask for something else</Button><span class="grow" /><Button onClick={() => p.onOpen(task.id)}>Open the task</Button><Button kind="primary" onClick={p.onClose}>Done</Button></>}>
      <div class="rf rf-sent">
        <p class={`rf-sent-t${waits ? " waits" : ""}`}><Icon name={waits ? "cloudoff" : "check"} size={16} /><strong>{task.title}</strong></p>
        {facts && <p class="muted">{facts}</p>}
        <p>{waits ? "You are offline. It goes to the board as soon as you are online again, and you follow it from then on." : there && !there.follows ? "You do not follow this task yet. Open it and press Follow to be told when it moves or is finished."
          : `You follow this task now. Mini tells you when it moves, changes hands, gets a comment or is finished, and it stays under ${there ? "Ask another team, in Request forms" : "Your requests here"}.`}</p>
      </div>
    </Dialog>
  );
}

const NOBODY = "";
function EditForm({ p, place, form, onBack }: { p: RequestFormsProps; place: FormPlace; form: RequestForm | undefined; onBack: () => void }) {
  // The form as it was opened: what a teammate saves meanwhile is not written over.
  const [was] = useState(form), [d, setD] = useState<FormDraft>(() => (form ? draftOf(form) : blankForm()));
  const [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null), fresh = useRef<string | null>(null);
  const wrong = draftProblems(d, p.store.list, was?.id), set = (patch: Partial<FormDraft>) => setD((x) => ({ ...x, ...patch }));
  const edit = (id: string, patch: Partial<AskDraft>) => setD((x) => ({ ...x, asks: x.asks.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
  const [placed, setPlaced] = useState("");
  const move = (id: string, by: -1 | 1) => setD((x) => { const i = x.asks.findIndex((a) => a.id === id), to = i + by, asks = [...x.asks], [a] = asks.splice(i, 1); if (i < 1 || to < 1 || to > asks.length || !a) return x; asks.splice(to, 0, a); return { ...x, asks }; });
  const add = () => { const a = addedAsk(); fresh.current = a.id; set({ asks: [...d.asks, a] }); };
  const drop = (id: string) => { const i = d.asks.findIndex((a) => a.id === id); fresh.current = d.asks[i + 1]?.id ?? d.asks[i - 1]?.id ?? null; set({ asks: d.asks.filter((a) => a.id !== id) }); };
  // The keyboard starts in the name, past the ready-made forms above it.
  useEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  // A question that was just added has the keyboard, and so has the one beside a question that was removed.
  useEffect(() => {
    if (!fresh.current) return;
    box.current?.querySelector<HTMLElement>(`[data-ask="${fresh.current}"] input`)?.focus();
    fresh.current = null;
  }, [d.asks]);
  const save = async () => {
    if (busy) return;
    setTried(true);
    if (Object.keys(wrong).length) { if (wrong.label) setMore(true); toFirstWrong(box.current); return; }
    setBusy(true);
    const done = await (was ? p.store.change(was, d, place) : p.store.add(d, place));
    setBusy(false);
    if (!done) return;
    mini.ui.toast(was ? `Saved “${done.name}” for everyone on this board` : `“${done.name}” is ready. Everyone who can add tasks here can use it.`);
    onBack();
  };
  const columns = [...p.addTo.map((c) => ({ value: c.id, label: c.name }))], goneColumn = d.column && !columns.some((c) => c.value === d.column);
  const people = [{ value: NOBODY, label: "Nobody yet" }, ...p.people.map((x) => ({ value: x.id, label: x.id === p.meId ? `${x.name} (you)` : x.name }))];
  const goneGive = d.give && !p.people.some((x) => x.id === d.give) ? was?.give : undefined;
  if (goneGive) people.push({ value: goneGive.id, label: `${goneGive.name || "Someone"}, not on this board any more` });
  return (
    <Dialog title={was ? "Change this form" : "New request form"} sub="Ask only what you need to start. Each answer becomes a task on this board." width={600} onClose={p.onClose} typed={busy ? undefined : d}
      footer={<><Button disabled={busy} onClick={onBack}>Back</Button><span class="grow" /><Button kind="primary" busy={busy} onClick={() => void save()}>{was ? "Save changes" : "Save form"}</Button></>}>
      <div ref={box} class="rf">
        {!was && untouched(d) && <div class="rf-start" role="group" aria-label="Start from a ready-made form"><span class="muted" aria-hidden="true">Start from</span>{STARTS.map((s) => <Chip key={s.label} pressed={d.name === s.draft.name} onClick={() => setD(d.name === s.draft.name ? blankForm() : s.draft)}>{s.label}</Chip>)}</div>}
        <Field label="Name" value={d.name} placeholder="Design request" error={tried ? wrong.name : undefined} onInput={(v) => set({ name: v.slice(0, NAME_MAX) })} />
        <TextArea label="What it is for (optional)" value={d.about} rows={2} maxLength={ABOUT_MAX} placeholder="For anything that needs a designer. We look at new requests every morning." onInput={(v) => set({ about: v })} />
        <h3 class="cap">Questions</h3>
        {/* The keyboard stays on the button that moved it, and where the question went was not said. */}
        <span class="sr-only" role="status">{placed}</span>
        <ol class="rf-asks">{d.asks.map((a, i) => (
          <li key={a.id} class="rf-ask" data-ask={a.id} data-wrong={tried && wrong[a.id] ? "" : undefined}>
            <EditAsk ask={a} at={i} count={d.asks.length} error={tried ? wrong[a.id] : undefined} due={d.asks.some((x) => x.kind === "due" && x.id !== a.id)}
              onEdit={(patch) => edit(a.id, patch)} onMove={(by) => { move(a.id, by); setPlaced(`${a.label.trim() ? `“${a.label.trim()}”` : "The question"} is ${i + 1 + by} of ${d.asks.length} now.`); }} onDrop={() => drop(a.id)} />
          </li>
        ))}</ol>
        {d.asks.length < MAX_ASKS ? <div><Button size="sm" icon="plus" onClick={add}>Add a question</Button></div> : <p class="muted rf-note">A form has up to {MAX_ASKS} questions.</p>}
        <Disclosure title="Where requests go" open={more} onToggle={setMore} sub={[`${p.addTo.find((c) => c.id === d.column)?.name ?? p.addTo[0]?.name ?? "The board"}`, d.give ? `given to ${p.people.find((x) => x.id === d.give)?.name ?? goneGive?.name ?? "someone"}` : "given to nobody yet", d.label.trim() && `labelled ${d.label.trim()}`].filter(Boolean).join(", ")}>
          <div class="rf rf-more">
            <Select label="Add them to" value={goneColumn || !d.column ? p.addTo[0]?.id ?? "" : d.column} options={columns} onChange={(v) => set({ column: v })} />
            <Select label="Give them to" value={d.give} options={people} hint={d.give ? "They get Board’s usual notice for each one." : "Nobody is told about a new request until you choose someone."} onChange={(v) => set({ give: v })} />
            <Field label="Label (optional)" value={d.label} placeholder="Request" error={tried ? wrong.label : undefined} onInput={(v) => set({ label: v.slice(0, TAG_MAX) })} />
          </div>
        </Disclosure>
      </div>
    </Dialog>
  );
}

function EditAsk({ ask, at, count, error, due, onEdit, onMove, onDrop }: {
  ask: AskDraft; at: number; count: number; error: string | undefined;
  /** Another question gives the task its due date. */
  due: boolean;
  onEdit: (patch: Partial<AskDraft>) => void; onMove: (by: -1 | 1) => void; onDrop: () => void;
}) {
  const n = at + 1, choices = ask.kind === "choice", label = !ask.label.trim();
  if (at === 0) return <Field label="Question 1" value={ask.label} hint="A short answer that everybody gives. It becomes the task’s title." error={error} onInput={(v) => onEdit({ label: v.slice(0, LABEL_MAX) })} />;
  const row: ComponentChildren = <>
    <Select ariaLabel={`Kind of answer for question ${n}`} value={ask.kind} options={ASK_KINDS.filter((k) => k.value !== "due" || !due || ask.kind === "due")} onChange={(v: AskKind) => onEdit({ kind: v })} />
    {ask.kind !== "yes" && <Checkbox size="sm" checked={ask.need} label={<>Needs an answer<span class="sr-only">, question {n}</span></>} onChange={(need) => onEdit({ need })} />}
    <span class="grow" />
    <IconButton icon="up" size={14} label={`Move question ${n} up`} disabled={at === 1} onClick={() => onMove(-1)} />
    <IconButton icon="down" size={14} label={`Move question ${n} down`} disabled={at === count - 1} onClick={() => onMove(1)} />
    <IconButton icon="trash" size={14} label={`Remove question ${n}`} onClick={onDrop} />
  </>;
  return <>
    <Field label={`Question ${n}`} value={ask.label} placeholder={choices ? "How soon is it needed?" : ask.kind === "due" ? "When do you need it?" : "What is it for?"} error={error && (label || !choices) ? error : undefined} onInput={(v) => onEdit({ label: v.slice(0, LABEL_MAX) })} />
    <div class="rf-ask-row">{row}</div>
    {choices && <TextArea label="Choices, one on each line" value={ask.choices} rows={3} maxLength={MAX_CHOICES * (CHOICE_MAX + 1)} hint={`Up to ${MAX_CHOICES}.`} error={error && !label ? error : undefined} onInput={(v) => onEdit({ choices: v })} />}
    {choices && <Checkbox size="sm" checked={ask.tag} label={<>Show the answer on the card, as a label<span class="sr-only">, question {n}</span></>} onChange={(tag) => onEdit({ tag })} />}
  </>;
}
