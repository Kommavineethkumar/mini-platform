// "Request forms" (docs/design/request-forms.md, "Forms of an app made in Builder"): the forms of the workspace's apps, for everyone in
// it, also without the app. One is filled in here and its answers become a record in the app; what somebody asked for stands under
// "Your requests" with how it goes. A form is made here too, by who has the app.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { AppIcon, Badge, Banner, Button, Checkbox, Chip, DateField, DateTimeField, Dialog, Empty, ErrorNote, Field, Fieldset, Icon, IconButton, ListRow, MenuItem, MenuSep, Popover, Radio, Select, Skeleton, TextArea, ago, useFieldId } from "@mini/kit";
import type { CollabScope, MiniEvent } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { itemLink } from "@mini/types/itemLink";
import { recordKeyOf } from "@mini/types/recordLinks";
import { ABOUT_MAX, LABEL_MAX, MAX_ASKS, MAX_FORMS, NAME_MAX, YES, asksWords, formOfKey, type Answers } from "@mini/types/requestForm";
import { upper, type MadeField } from "@mini/sdk/madeRecords";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { eventIn } from "../state/itemDiscussions";
import { dayOf } from "../state/inboxLogic";
import { dropForm, formsIn, mayAdd, mayChange, picksFrom, requestSeen, saveForm, sayOnRequest, sendAnswers, shutForm, type AppForms, type Changed, type FormsHere, type MyRequest, type RequestSeen } from "../state/madeForms";
import { aOne, answerMost, askable, askerFieldOf, blankMadeForm, draftNow, draftProblems, fieldOf, linkFrom, madeAnswerProblems, needed, newAskFor, noFormFor, outOfDate, requestId, shown, statusOf, type AskDraft, type FormDraft, type MadeAsk, type MadeForm } from "../state/madeFormsModel";
import { closeForms, formsSheet, type FormsAt } from "../state/madeFormsOpen";
import type { SharedTable } from "../state/madeRecords";
import { newRecordId } from "../state/madeRecords";
import { boardForms, openBoardForm, type BoardForm } from "../state/boardForms";
import { openShared } from "../state/sharedItems";
import { eventTaps, toast } from "../state/store";
import "./teamSheet.css";
import "./madeForms.css";

export function MadeFormsDialog() {
  const it = formsSheet.value;
  return it ? <Sheet key={it.scope.key} it={it} /> : null;
}

type At = { is: "list" } | { is: "fill"; app: string; id: string } | { is: "sent"; request: MyRequest; loose: boolean } | { is: "asked"; id: string; app: string } | { is: "edit"; app: string; id?: string };
const startOf = (it: FormsAt): At => (it.form && it.app ? { is: "fill", app: it.app, id: it.form } : it.asked && it.app ? { is: "asked", app: it.app, id: it.asked } : { is: "list" });
const askedId = (r: MyRequest): string => requestId({ table: r.request.table, id: r.request.record });

function Sheet({ it }: { it: FormsAt }) {
  const { scope } = it, may = scope.capabilities.canWrite && !!scope.self;
  const [at, setAt] = useState<At>(() => startOf(it)), [got, setGot] = useState<FormsHere | null>(null), [board, setBoard] = useState<BoardForm[]>([]), [failed, setFailed] = useState(false);
  const live = useRef(true), opened = useRef(it.n), reading = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const load = async () => {
    const my = ++reading.current;
    void boardForms().then((b) => { if (live.current && my === reading.current) setBoard(b); });
    try { const now = await formsIn(scope); if (live.current && my === reading.current) { setGot(now); setFailed(false); } } catch { if (live.current && my === reading.current) setFailed(true); }
  };
  // Live: a form, a request or a record it became changed, here or at a teammate's.
  const known = useRef<ReadonlySet<string>>(new Set());
  known.current = new Set(got?.heard);
  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hear = (ev: MiniEvent) => {
      const id = ev.type === "portal.collab.ops" && eventIn(ev, scope) ? String((ev.target as { id?: unknown } | undefined)?.id ?? "") : "", app = id.slice(0, id.indexOf("/"));
      if (ev.type !== "portal.resync" && id !== "core/forms" && !(known.current.has(app) && /\.(?:forms|requests|sharing|links|comments|t-\w+)$/.test(id))) return;
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 350);
    };
    eventTaps.add(hear);
    return () => { eventTaps.delete(hear); clearTimeout(timer); };
  }, []);
  // A link or a notice pressed while this is open. What is being written stays.
  useEffect(() => {
    if (opened.current === it.n) return;
    opened.current = it.n;
    if (at.is === "fill" || at.is === "edit") toast("Finish or close this form first, then open the other one.", { icon: "warn" }); else setAt(startOf(it));
  }, [it.n]);
  const list = () => setAt({ is: "list" }), fill = (app: string, id: string) => setAt({ is: "fill", app, id });
  const apps = got?.apps ?? [], appOf = (id: string) => apps.find((a) => a.app === id);

  if (at.is === "list") return <List scope={scope} may={may} got={got} board={board} failed={failed} first={it.app} onAgain={() => void load()} onChanged={() => void load()} onFill={fill}
    onEdit={(app, id) => setAt({ is: "edit", app, id })} onAsked={(r) => setAt({ is: "asked", app: r.app, id: askedId(r) })} />;
  if (!got) return (
    <Dialog title="Request forms" width={520} onClose={closeForms} footer={<Button onClick={closeForms}>Close</Button>}>
      {failed ? <CouldNot onAgain={() => void load()} /> : <Opening />}
    </Dialog>
  );
  if (at.is === "fill") return <Fill key={`${at.app} ${at.id}`} scope={scope} may={may && mayAdd(appOf(at.app))} adds={may} form={appOf(at.app)?.forms.find((f) => f.id === at.id)} onBack={list} onSent={(request, loose) => { setAt({ is: "sent", request, loose }); void load(); }} onStale={() => void load()} />;
  if (at.is === "sent") return <Sent r={at.request} loose={at.loose} here={!!appOf(at.request.app)?.here} onAgain={list} onSee={() => setAt({ is: "asked", app: at.request.app, id: askedId(at.request) })} />;
  if (at.is === "edit") return <Edit key={at.id ?? "new"} scope={scope} apps={apps} app={at.app} was={at.id ? appOf(at.app)?.forms.find((f) => f.id === at.id) : undefined} onBack={list} onSaved={() => { void load(); list(); }} />;
  const r = got.mine.find((x) => x.app === at.app && askedId(x) === at.id);
  return <Asked key={at.id} scope={scope} may={may && mayAdd(appOf(at.app))} r={r} got={got} here={!!appOf(at.app)?.here} form={appOf(at.app)?.forms.find((f) => f.id === r?.request.form.id)} onBack={list} />;
}

const Opening = () => <div class="mf" role="status" aria-label="Opening the forms">{[0, 1, 2].map((i) => <Skeleton key={i} height={40} />)}</div>;
const CouldNot = ({ onAgain }: { onAgain: () => void }) => <Banner tone="warn" icon="cloudoff" action={<Button size="sm" onClick={onAgain}>Try again</Button>}>Mini could not reach your team.</Banner>;
const LookOnly = ({ scope }: { scope: CollabScope }) => <Banner role="note" icon="lock">You can look at {scope.label.workspace} and not add to it, so you cannot send a request here.</Banner>;
/** "Loans in Equipment": what an answer becomes. */
const becomes = (t: SharedTable): string => `${upper(t.one)} in ${t.app}`;
const inApp = (r: Pick<MyRequest, "appName">): string => r.appName || "the app";
const badge = (r: MyRequest) => (r.now ? <Badge kind={r.now.gone ? "neutral" : r.now.done ? "ok" : r.now.words === "Changes asked for" ? "warn" : "neutral"}>{r.now.words}</Badge> : undefined);
function openRecord(r: MyRequest): void {
  if (openShared(r.app, recordKeyOf({ table: r.request.table, id: r.request.record }))) closeForms(); else toast(`${inApp(r)} could not be opened here`, { icon: "warn" });
}

/** The most requests that are over in the list. */
const OVER = 5;
function List({ scope, may, got, board, failed, first, onAgain, onChanged, onFill, onEdit, onAsked }: {
  scope: CollabScope; may: boolean; got: FormsHere | null; board: readonly BoardForm[]; failed: boolean; first: string | undefined;
  onAgain: () => void; onChanged: () => void; onFill: (app: string, id: string) => void; onEdit: (app: string, id?: string) => void; onAsked: (r: MyRequest) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; app: AppForms; form: MadeForm } | null>(null), [all, setAll] = useState(false);
  const apps = [...(got?.apps ?? [])].sort((a, b) => Number(b.app === first) - Number(a.app === first)), having = apps.filter((a) => a.forms.length), makers = apps.filter((a) => a.tables.length && mayAdd(a));
  const make = may && makers.length ? () => onEdit((makers.find((a) => a.app === first) ?? makers[0])?.app ?? "") : null, any = having.length > 0 || board.length > 0;
  const mine = got?.mine ?? [], open = mine.filter((r) => !r.now?.done), over = mine.filter((r) => r.now?.done);
  const change = async (what: Promise<Changed>, words: string) => {
    const r = await what;
    if (!r.ok) { toast(r.why, { icon: "warn" }); onChanged(); return; }
    onChanged();
    toast(words, { action: "Undo", undo: true, onAction: () => { void r.undo().then((ok) => { if (ok) announce("Put back."); else toast("Somebody changed it since, so it stays as it is.", { icon: "warn" }); onChanged(); }); } });
  };
  const changes = may && !!menu && mayChange(menu.app, menu.form, scope.self?.id), then = (what: () => void) => () => { setMenu(null); what(); };
  return (
    <Dialog title="Request forms" sub={any ? `Ask a team in ${scope.label.workspace} for something, also in an app you do not have.` : undefined} width={560} onClose={closeForms} first=".mf-list .mini-lr button, .mini-empty .btn"
      footer={<>{make && any && <Button icon="plus" onClick={make}>New form</Button>}<span class="grow" /><Button onClick={closeForms}>Close</Button></>}>
      <div class="mf">
        {!got && !failed && <Opening />}
        {(failed || got?.missed) && <CouldNot onAgain={onAgain} />}
        {got && !may && any && <LookOnly scope={scope} />}
        {got && !any && !failed && <Empty icon="hand" title="No request forms yet" action={make ? <Button kind="primary" icon="plus" onClick={make}>Make a form</Button> : undefined}
          sub={make ? "Make a short form for what people often ask your team for. Each answer becomes a record in your app, and whoever asked can follow it." : apps.some((a) => a.tables.length) || !may ? `Nobody in ${scope.label.workspace} has made one yet.` : "A form belongs to an app made in Builder that shares its records with this workspace. There is none here yet."} />}
        {open.length + over.length > 0 && <section aria-labelledby="mf-mine">
          <h3 id="mf-mine" class="cap">Your requests</h3>
          <ul class="team-list mf-list">{[...open, ...(all ? over : over.slice(0, OVER))].map((r) => (
            <li key={`${r.app} ${askedId(r)}`}><ListRow icon={r.now?.gone ? "trash" : r.now?.done ? "check" : "hand"} title={r.request.title} sub={[r.now?.who, inApp(r), ago(r.request.at)].filter(Boolean).join(" · ")} trail={badge(r)} onClick={() => onAsked(r)} /></li>
          ))}</ul>
          {!all && over.length > OVER && <div><Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {over.length - OVER} more</Button></div>}
        </section>}
        {having.map((a) => (
          <section key={a.app} aria-labelledby={`mf-${a.app}`}>
            <h3 id={`mf-${a.app}`} class="cap mf-app">{a.here && <AppIcon src={api.iconUrl(a.app)} size={16} fallback="box" />}{a.name}</h3>
            <ul class="team-list mf-list">{a.forms.map((f) => (
              <li key={f.id}><ListRow icon="doc" title={f.name} sub={f.shut ? "Takes no requests for now" : f.about || asksWords(f.asks.length)} trail={<Icon name="right" size={14} />} onClick={() => onFill(a.app, f.id)}
                actions={<IconButton icon="more" label={`More for ${f.name}`} haspopup="menu" expanded={menu?.form.id === f.id} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((m) => (m ? null : { x: Math.max(8, r.right - 220), y: r.bottom + 4, app: a, form: f })); }} />} /></li>
            ))}</ul>
          </section>
        ))}
        {board.length > 0 && <section aria-labelledby="mf-board">
          <h3 id="mf-board" class="cap mf-app"><AppIcon src={api.iconUrl(MINI.teamboard)} size={16} fallback="kanban" />Board</h3>
          <ul class="team-list mf-list">{board.map((f) => <li key={f.id}><ListRow icon="doc" title={f.name} sub={f.about || asksWords(f.asks)} trail={<Icon name="right" size={14} />} onClick={() => { if (openBoardForm(f.id)) closeForms(); }} /></li>)}</ul>
        </section>}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label={`${menu.form.name}: more`} onClose={() => setMenu(null)}>
          <MenuItem icon="link" onClick={then(() => void copyLink(scope, menu.form))}>Copy link</MenuItem>
          {changes && menu.app.tables.length > 0 && <MenuItem icon="edit" onClick={then(() => onEdit(menu.app.app, menu.form.id))}>Change this form</MenuItem>}
          {changes && <MenuItem icon={menu.form.shut ? "check" : "pause"} onClick={then(() => void change(shutForm(scope, menu.form, !menu.form.shut), menu.form.shut ? `“${menu.form.name}” takes requests again` : `“${menu.form.name}” takes no requests for now`))}>{menu.form.shut ? "Take requests again" : "Stop taking requests"}</MenuItem>}
          {changes && <MenuSep />}
          {changes && <MenuItem icon="trash" danger onClick={then(() => void change(dropForm(scope, menu.form), `Removed “${menu.form.name}”. What was asked with it stays in ${menu.app.name}.`))}>Remove for everyone</MenuItem>}
        </Popover>
      )}
    </Dialog>
  );
}

async function copyLink(scope: CollabScope, f: MadeForm): Promise<void> {
  try {
    const link = itemLink({ app: f.into.appId, key: f.id, workspace: scope.workspaceId });
    if (!link || !formOfKey(f.id)) throw new Error("no link");
    await navigator.clipboard.writeText(link);
    toast(`Link to “${f.name}” copied. It opens for people in ${scope.label.workspace}, also without ${f.into.app}.`, { icon: "link" });
  } catch { toast(`Mini could not copy a link to “${f.name}”.`, { icon: "warn" }); }
}

/** The keyboard goes to the first thing that still needs something. */
export const toFirstWrong = (box: HTMLElement | null) => requestAnimationFrame(() => {
  const el = box?.querySelector<HTMLElement>('[data-wrong] [aria-invalid="true"], [data-wrong] input, [data-wrong] textarea, [data-wrong] select');
  el?.focus();
  (el?.closest<HTMLElement>("[data-wrong]") ?? el)?.scrollIntoView?.({ block: "nearest" });
});

/** A list with this many choices or fewer shows them all. */
const RADIOS = 6;
/** One question. `picks`: what a link can be answered with, where that is not a list the workspace shares. */
export function Ask({ scope, form, ask, value, error, disabled, onInput, picks: from }: { scope: CollabScope | null; form: MadeForm; ask: MadeAsk; value: string; error: string | undefined; disabled: boolean; onInput: (v: string) => void; picks?: (ask: MadeAsk) => Promise<{ id: string; name: string }[]> }) {
  const id = useFieldId("mf"), f = fieldOf(form, ask), label = ask.need || f.type === "yesno" ? ask.label : `${ask.label} (optional)`, limit = (v: string) => onInput(v.slice(0, answerMost(f.type)));
  const [picks, setPicks] = useState<{ id: string; name: string }[] | null | "failed">(null);
  useEffect(() => { let on = true; if (f.type === "link") void (from ? from(ask) : scope ? picksFrom(scope, form, ask.id) : Promise.resolve([])).then((p) => { if (on) setPicks(p); }, () => { if (on) setPicks("failed"); }); return () => { on = false; }; }, []);
  const bad = error && <p id={`${id}-e`} class="mf-err" role="alert">{error}</p>;
  if (f.type === "yesno") return <Checkbox checked={value === YES} disabled={disabled} label={label} onChange={(v) => onInput(v ? YES : "")} />;
  if (f.type === "long") return <TextArea label={label} value={value} rows={3} maxLength={answerMost("long")} disabled={disabled} required={ask.need} error={error} onInput={onInput} />;
  if (f.type === "date") return <DateField label={label} value={value} min="1970-01-01" max="2200-12-31" disabled={disabled} error={error} onInput={onInput} />;
  if (f.type === "datetime") return <DateTimeField label={label} value={value} disabled={disabled} error={error} onInput={onInput} />;
  if (f.type === "choice" && (f.options?.length ?? 0) <= RADIOS) return (
    <Fieldset legend={label} class="mf-pick">{(f.options ?? []).map((c) => <Radio key={c} name={id} label={c} checked={value === c} disabled={disabled} onChange={() => onInput(c)} />)}{bad}</Fieldset>
  );
  if (f.type === "choice" || f.type === "link") {
    const rows = Array.isArray(picks) ? picks : [], none = f.type === "link" && Array.isArray(picks) && !picks.length;
    const options = f.type === "choice" ? (f.options ?? []).map((c) => ({ value: c, label: c })) : rows.map((p) => ({ value: p.id, label: p.name }));
    return <div><Select label={label} value={value} disabled={disabled || none || (f.type === "link" && !Array.isArray(picks))} onChange={onInput} options={[{ value: "", label: f.type === "link" && picks === null ? "Opening the list…" : none ? `There is no ${ask.from?.one ?? "record"} yet` : ask.need ? "Pick one" : "None" }, ...options]}
      hint={picks === "failed" ? "The list could not be opened. Close this form and try again." : undefined} />{bad}</div>;
  }
  return <Field label={label} type={f.type === "email" ? "email" : f.type === "url" ? "url" : undefined} value={value} disabled={disabled} required={ask.need} error={error} placeholder={f.type === "url" ? "https://" : undefined} onInput={limit} />;
}

function Fill({ scope, may, adds, form: now, onBack, onSent, onStale }: { scope: CollabScope; may: boolean; /** They may write in the workspace, so it is the app that keeps them from it. */ adds: boolean; form: MadeForm | undefined; onBack: () => void; onSent: (r: MyRequest, loose: boolean) => void; onStale: () => void }) {
  // One that a teammate changes or takes away stays on screen, so that nothing typed is lost.
  const [form, setForm] = useState(now), [answers, setAnswers] = useState<Answers>({}), [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [state, setState] = useState<"open" | "changed" | "gone">("open"), box = useRef<HTMLDivElement>(null), alive = useRef(true), id = useRef(newRecordId(Date.now()));
  useEffect(() => { alive.current = true; box.current?.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled]), select:not([disabled])")?.focus(); return () => { alive.current = false; }; }, [!form]);
  useEffect(() => {
    if (!form) { if (now) setForm(now); return; }
    if (!now) setState("gone"); else if (now.at !== form.at) { setForm(now); setState("changed"); } else if (state === "gone") setState("open");
  }, [now?.at, !now]);
  if (!form) return (
    <Dialog title="This form is not here" width={440} onClose={closeForms} footer={<><Button onClick={onBack}>See the other forms</Button><Button kind="primary" onClick={closeForms}>Close</Button></>}>
      <p>It was removed, or its app does not share its records with you.</p>
    </Dialog>
  );
  const wrong = madeAnswerProblems(form, answers, dayOf(Date.now())), open = state !== "gone" && !form.shut, t = form.into;
  const send = async () => {
    if (busy || !may || !open) return;
    setTried(true); setError("");
    if (Object.keys(wrong).length) { toFirstWrong(box.current); return; }
    setBusy(true);
    const r = await sendAnswers(scope, form, answers, id.current);
    if (!alive.current) { if (r.ok) toast(`“${r.request.request.title}” was sent to ${t.app}`, { icon: "check" }); return; }
    setBusy(false);
    if (r.ok) { onSent(r.request, !!r.loose); return; }
    if (r.now === null) setState("gone"); else if (r.now) { setForm(r.now); setState("changed"); }
    if (r.now === undefined || r.why) setError(r.now === undefined ? r.why : "");
    if (r.now !== undefined) onStale();
  };
  return (
    <Dialog title={form.name} sub={form.about} width={520} onClose={closeForms} typed={busy ? undefined : answers}
      footer={<><Button disabled={busy} onClick={onBack}>Back</Button><span class="grow" />{may && <Button kind="primary" busy={busy} disabled={!open} onClick={() => void send()}>Send request</Button>}</>}>
      <div ref={box} class="mf">
        {!may && (adds ? <Banner role="note" icon="lock">You can look at the {t.many} in {t.app} and not add to them. Whoever manages the app says who can.</Banner> : <LookOnly scope={scope} />)}
        {may && !open && <Banner tone="warn" icon="pause">{state === "gone" ? "This form is not here any more. You can still copy what you wrote." : "This form takes no requests for now."}</Banner>}
        {may && open && state === "changed" && <Banner role="note">This form was changed while it was open. Check your answers, then send them.</Banner>}
        <p class="mf-seen" data-tells><Icon name="users" size={14} /><span>It becomes {aOne(t.one)} in {t.app}. Everyone who can see the {t.many} there sees your answers and your name.</span></p>
        {form.asks.map((a) => <div key={a.id} data-wrong={tried && wrong[a.id] ? "" : undefined}><Ask scope={scope} form={form} ask={a} value={answers[a.id] ?? ""} error={tried ? wrong[a.id] : undefined} disabled={busy || !may} onInput={(v) => setAnswers((x) => ({ ...x, [a.id]: v }))} /></div>)}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

function Sent({ r, loose, here, onAgain, onSee }: { r: MyRequest; loose: boolean; here: boolean; onAgain: () => void; onSee: () => void }) {
  return (
    <Dialog title={`Your request is in ${inApp(r)}`} sub={r.request.form.name} width={440} onClose={closeForms} first=".df .btn.primary"
      footer={<><Button onClick={onAgain}>Ask for something else</Button><span class="grow" />{here ? <Button onClick={() => openRecord(r)}>Open it</Button> : !loose && <Button onClick={onSee}>See it</Button>}<Button kind="primary" onClick={closeForms}>Done</Button></>}>
      <div class="mf">
        <p class="mf-title"><Icon name="check" size={16} /><strong>{r.request.title}</strong></p>
        <p>{loose ? `It is there, but it could not be added to your requests. Mini still tells you here when it moves in ${inApp(r)}.` : "Mini tells you when it changes or somebody writes on it. You find it again in Request forms."}</p>
      </div>
    </Dialog>
  );
}

const day = (iso: string): string => { const at = new Date(iso.length > 10 ? iso : `${iso}T12:00`); return Number.isNaN(at.getTime()) ? iso : at.toLocaleString(undefined, { day: "numeric", month: "long", year: "numeric", ...(iso.length > 10 ? { hour: "numeric", minute: "2-digit" } : {}) }); };
function Asked({ scope, may, r, got, here, form, onBack }: { scope: CollabScope; may: boolean; r: MyRequest | undefined; got: FormsHere; here: boolean; form: MadeForm | undefined; onBack: () => void }) {
  const [seen, setSeen] = useState<RequestSeen | null>(null), [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [n, setN] = useState(0), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { if (r?.table) void requestSeen(scope, r, form).then((s) => { if (live.current) { setSeen(s); setError(""); } }, () => { if (live.current && !seen) setError("Mini could not reach your team. Try again."); }); }, [got, n]);
  if (!r) return (
    <Dialog title="This request is not here" width={440} onClose={closeForms} footer={<><Button onClick={onBack}>See your requests</Button><Button kind="primary" onClick={closeForms}>Close</Button></>}>
      <p>Its app does not share its records with you any more.</p>
    </Dialog>
  );
  const s = seen?.now ?? r.now, t = r.table, status = t && statusOf(t)?.name, asker = t && askerFieldOf(t)?.name, asked = new Map(form?.asks.map((a) => [a.id, a.label])), value = seen?.value;
  const facts = t && value ? t.fields.filter((f) => f.name !== t.title && f.name !== status && f.name !== asker).flatMap((f): [MadeField, string][] => { const v = f.type === "yesno" && !asked.has(f.name) ? "" : shown(f, value[f.name], (id) => (value[f.name] === id ? seen?.names.get(f.name) : undefined), day); return v ? [[f, v]] : []; }) : [];
  const say = async () => {
    const words = text.trim();
    if (busy || !words) return;
    setBusy(true); setError("");
    const why = await sayOnRequest(scope, r, words);
    if (!live.current) return;
    setBusy(false);
    if (why) setError(why); else { setText(""); setN((x) => x + 1); announce("Your comment is there."); }
  };
  return (
    <Dialog title={r.request.title} sub={`${r.request.form.name} · ${inApp(r)} · ${ago(r.request.at)}`} width={520} onClose={closeForms} typed={busy ? undefined : text.trim()}
      footer={<><Button onClick={onBack}>Back</Button><span class="grow" />{here && !s?.gone && <Button onClick={() => openRecord(r)}>Open in {inApp(r)}</Button>}<Button kind="primary" onClick={closeForms}>Done</Button></>}>
      <div class="mf">
        {!seen && !error && t && <Opening />}
        {!t && <p class="mf-note">Its form was removed, so Mini cannot show how it goes here. Open {inApp(r)} to see it.</p>}
        {s?.gone ? <Banner role="note" icon="trash">Somebody removed this from {inApp(r)}.</Banner> : s && seen && <p class="mf-row" role="status">{badge({ ...r, now: s })}<span>{[s.who && `${s.who} has it`, s.approval !== s.words && s.approval].filter(Boolean).join(". ") || (s.done ? "" : "Nobody has taken it yet")}</span></p>}
        {facts.length > 0 && <dl class="mf-facts">{facts.map(([f, v]) => [<dt key={`${f.name} t`}>{asked.get(f.name) ?? upper(f.words)}</dt>, <dd key={f.name}>{v}</dd>])}</dl>}
        {seen && !s?.gone && <section aria-labelledby="mf-said">
          <h3 id="mf-said" class="cap">Comments</h3>
          {seen.said.length > 0 ? <ul class="mf-said">{seen.said.map((c) => <li key={c.id}><p class="mf-note">{c.mine ? "You" : c.by} · {ago(c.at)}</p><p>{c.text}</p></li>)}</ul> : <p class="mf-note">Nothing yet. What you write here stands with it in {inApp(r)}.</p>}
          {may && <><TextArea ariaLabel="Write a comment" placeholder="Write a comment" value={text} rows={2} maxLength={2_000} disabled={busy} onInput={setText} />
            <div><Button size="sm" busy={busy} disabled={busy || !text.trim()} onClick={() => void say()}>Add comment</Button></div></>}
        </section>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

function Edit({ scope, apps, app, was: opened, onBack, onSaved }: { scope: CollabScope; apps: readonly AppForms[]; app: string; was: MadeForm | undefined; onBack: () => void; onSaved: () => void }) {
  // The form as it was opened: what a teammate saves meanwhile is not written over.
  const [was] = useState(opened), makers = apps.filter((a) => a.tables.length && mayAdd(a) && (!was || a.app === app));
  const all = makers.flatMap((a) => a.tables.map((t) => ({ a, t, no: noFormFor(t, a.tables), id: `${a.app} ${t.table}` }))), ready = all.filter((x) => !x.no);
  const [into, setInto] = useState(() => (was ? `${app} ${was.into.table}` : (ready.find((x) => x.a.app === app) ?? ready[0])?.id ?? "")), at = all.find((x) => x.id === into);
  const [d, setD] = useState<FormDraft | null>(() => (at && !at.no ? (was ? draftNow(was, at.t, at.a.tables) : blankMadeForm(at.t, at.a.tables)) : null));
  const [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [placed, setPlaced] = useState(""), box = useRef<HTMLDivElement>(null), fresh = useRef<string | null>(null);
  useEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  // A question that was just added has the keyboard, and so has the one beside a question that was removed.
  useEffect(() => { if (fresh.current) box.current?.querySelector<HTMLElement>(`[data-ask="${fresh.current}"] input`)?.focus(); fresh.current = null; }, [d?.asks]);
  const start = useMemo(() => d, []);
  if (!at || !d) return (
    <Dialog title={was ? "Change this form" : "New request form"} width={480} onClose={closeForms} footer={<><Button onClick={onBack}>Back</Button><Button kind="primary" onClick={closeForms}>Close</Button></>}>
      <p>{at?.no ?? all[0]?.no ?? "The app does not keep this any more, or it is not on this computer."}</p>
    </Dialog>
  );
  const { a, t } = at, wrong = draftProblems(d, a.forms, was?.id), set = (patch: Partial<FormDraft>) => { setD({ ...d, ...patch }); setError(""); }, more = askable(t, a.tables).filter((f) => f.name !== askerFieldOf(t)?.name && !d.asks.some((x) => x.id === f.name));
  const edit = (id: string, patch: Partial<AskDraft>) => set({ asks: d.asks.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const move = (id: string, by: -1 | 1) => { const i = d.asks.findIndex((x) => x.id === id), to = i + by, asks = [...d.asks], [x] = asks.splice(i, 1); if (!x || i < 1 || to < 1 || to > asks.length) return; asks.splice(to, 0, x); set({ asks }); setPlaced(`“${x.label}” is ${to + 1} of ${d.asks.length} now.`); };
  const drop = (id: string) => { const i = d.asks.findIndex((x) => x.id === id); fresh.current = d.asks[i + 1]?.id ?? d.asks[i - 1]?.id ?? null; set({ asks: d.asks.filter((x) => x.id !== id) }); };
  const save = async () => {
    if (busy) return;
    setTried(true);
    if (Object.keys(wrong).length) { toFirstWrong(box.current); return; }
    setBusy(true);
    const r = await saveForm(scope, a, d, was);
    setBusy(false);
    if (!r.ok) { setError(r.why); return; }
    toast(was ? `Saved “${r.form?.name ?? d.name}” for everyone` : `“${r.form?.name ?? d.name}” is ready. Everyone who can add ${t.many} in ${a.name} can use it, also without the app.`, { icon: "check" });
    onSaved();
  };
  return (
    <Dialog title={was ? "Change this form" : "New request form"} sub="Ask only what your team needs to start." width={600} onClose={closeForms} typed={busy ? undefined : d === start ? start : d}
      footer={<><Button disabled={busy} onClick={onBack}>Back</Button><span class="grow" /><Button kind="primary" busy={busy} onClick={() => void save()}>{was ? "Save changes" : "Save form"}</Button></>}>
      <div ref={box} class="mf">
        {was && outOfDate(was, a.tables) && <Banner role="note">{a.name} changed since this form was saved. Save it again to bring it up to date.</Banner>}
        <div data-wrong={tried && wrong.name ? "" : undefined}><Field label="Name" value={d.name} placeholder={`Ask for ${aOne(t.one)}`} error={tried ? wrong.name : undefined} onInput={(v) => set({ name: v.slice(0, NAME_MAX) })} /></div>
        <TextArea label="What it is for (optional)" value={d.about} rows={2} maxLength={ABOUT_MAX} onInput={(v) => set({ about: v })} />
        {!was && ready.length > 1 ? <Select label="Each answer adds" value={into} options={ready.map((x) => ({ value: x.id, label: becomes(x.t) }))} onChange={(v) => { const x = ready.find((y) => y.id === v); if (x) { setInto(v); setD({ ...blankMadeForm(x.t, x.a.tables), name: d.name, about: d.about }); } }} />
          : <p class="mf-note">Each answer adds {aOne(t.one)} in {a.name}.</p>}
        <h3 class="cap">Questions</h3>
        <span class="sr-only" role="status">{placed}</span>
        <ol class="mf-asks">{d.asks.map((x, i) => { const f = t.fields.find((y) => y.name === x.id); return f && (
          <li key={x.id} data-ask={x.id} data-wrong={tried && wrong[x.id] ? "" : undefined}>
            <Field label={`Question ${i + 1}`} value={x.label} hint={`${kindWords(f, linkFrom(f, t, a.tables)?.one)}${x.label.trim().toLowerCase() === f.words.trim().toLowerCase() ? "" : ` Fills in “${f.words}”.`}`} error={tried ? wrong[x.id] : undefined} onInput={(v) => edit(x.id, { label: v.slice(0, LABEL_MAX) })} />
            {i > 0 && <div class="mf-row">
              {f.type !== "yesno" && <Checkbox size="sm" checked={x.need} disabled={needed(t, x.id)} label={<>{needed(t, x.id) ? "Always needs an answer" : "Needs an answer"}<span class="sr-only">, question {i + 1}</span></>} onChange={(need) => edit(x.id, { need })} />}
              <span class="grow" />
              <IconButton icon="up" size={14} label={`Move question ${i + 1} up`} disabled={i === 1} onClick={() => move(x.id, -1)} />
              <IconButton icon="down" size={14} label={`Move question ${i + 1} down`} disabled={i === d.asks.length - 1} onClick={() => move(x.id, 1)} />
              {!needed(t, x.id) && <IconButton icon="trash" size={14} label={`Remove question ${i + 1}`} onClick={() => drop(x.id)} />}
            </div>}
          </li>
        ); })}</ol>
        {more.length > 0 && d.asks.length < MAX_ASKS && <div class="mf-row" role="group" aria-label="Add a question"><span class="mf-note">Also ask for</span>{more.map((f) => <Chip key={f.name} icon="plus" onClick={() => { const x = newAskFor(t, f.name); if (x) { fresh.current = x.id; set({ asks: [...d.asks, x] }); } }}>{upper(f.words)}</Chip>)}</div>}
        <ErrorNote error={error} />
        {!was && a.forms.length >= MAX_FORMS && <p class="mf-note">{a.name} has {MAX_FORMS} forms, as many as Mini keeps.</p>}
      </div>
    </Dialog>
  );
}
const KIND_WORDS: Partial<Record<MadeField["type"], string>> = { text: "A short answer.", long: "A longer answer.", email: "An email address.", url: "A web address.", number: "A number.", date: "A day.", datetime: "A day and a time.", yesno: "A box to tick.", choice: "One of the choices in the app." };
const kindWords = (f: MadeField, from?: string): ComponentChildren => (f.type === "link" ? `Picks ${aOne(from ?? "record")}.` : KIND_WORDS[f.type]) ?? "";
