// "Copy to another board…": which board, and what goes. One field finds a board when there are many. A press on a board reads it, so
// one that is gone or closed says so before anything is sent. Nothing is sent before Copy, and two presses make one copy.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel, ErrorNote, Icon, LinkButton, Radio } from "@mini/kit";
import { fieldsPatch, inOrganisation, missingRequired, visibleFields } from "./core";
import type { BoardData, Ctx, FieldValues, Task } from "./core";
import { FIND_FROM, copyFor, findTargets, firstPicks, groupTargets, partsOf, seenBy, staysWords } from "./copyTo";
import type { Picks, Target } from "./copyTo";
import { listed } from "./everywhere";
import { FieldControl } from "./fields";
import { dayWords } from "./listTasks";
import { isUnanswered, makeCopy, readBoardOf, readBoards, whyNot } from "./useCopyTo";
import type { Boards } from "./useCopyTo";

const wordsOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The words that go, short at first, with a way to read them all. */
function Words({ text, what }: { text: string; what: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 180 || text.split("\n").length > 3;
  return <div class="copy-words"><p class={open ? undefined : "short"}>{text}</p>
    {long && <LinkButton size="inline" tone="muted" onClick={() => setOpen(!open)} expanded={open}>{open ? "Show less" : `Show all ${what}`}</LinkButton>}</div>;
}

export function CopyDialog({ task, ctx, today, linked, before, agents, onDone, onLate, onClose }: {
  /** As it is saved. */
  task: Task; ctx: Ctx; today: string;
  /** How many things are linked to it, for what stays behind. */
  linked: number;
  /** The boards it was copied to before, by key. */
  before: ReadonlySet<string>;
  agents: string[];
  onDone: (to: Target, made: Task) => void;
  /** It failed after this was taken away. */
  onLate: (why: string) => void;
  onClose: () => void;
}) {
  const [boards, setBoards] = useState<Boards | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [to, setTo] = useState<Target | null>(null);
  const [read, setRead] = useState<{ key: string; data?: BoardData; why?: string } | null>(null);
  const [picks, setPicks] = useState<Picks>(() => firstPicks(task, today));
  const [values, setValues] = useState<FieldValues>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false), live = useRef(true), turn = useRef(0), listTurn = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // The keyboard waits on the line that says the boards are being read, and goes to them (or to Try again) when they are there,
  // unless the person went on to something else meanwhile.
  const box = useRef<HTMLFieldSetElement>(null), wait = useRef<HTMLParagraphElement>(null), waits = useRef(false);
  const settle = (put: () => void) => { waits.current = document.activeElement === wait.current || document.activeElement === document.body; put(); };
  useEffect(() => { if (waits.current && (boards || listError)) { waits.current = false; box.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true }); } }, [boards, listError]);
  const load = useCallback(() => {
    const mine = ++listTurn.current;
    setListError(null); setBoards(null);
    readBoards(ctx).then((b) => { if (live.current && mine === listTurn.current) settle(() => setBoards(b)); }, (e) => { if (live.current && mine === listTurn.current) settle(() => setListError(e instanceof Error && !("code" in e) ? e.message : whyNot(e))); });
  }, [ctx.account, ctx.org, ctx.workspace, ctx.project]);
  useEffect(load, [load]);

  const choose = (t: Target) => {
    if (sending.current) return;
    const mine = ++turn.current;
    setTo(t); setError(null); setValues({}); setRead({ key: t.key });
    readBoardOf(t).then((data) => { if (live.current && mine === turn.current) setRead({ key: t.key, data }); }, (e) => { if (live.current && mine === turn.current) setRead({ key: t.key, why: wordsOf(e) }); });
  };
  const find = (typed: string) => {
    setQuery(typed);
    // A board that is no longer in sight is not the one Copy goes to.
    if (to && !findTargets([to], typed).length) { turn.current++; setTo(null); setRead(null); setError(null); }
  };

  const parts = useMemo(() => partsOf(task.notes), [task.notes]);
  const targets = boards?.targets ?? [], groups = groupTargets(findTargets(targets, query), ctx);
  const data = to && read?.key === to.key ? read.data : undefined;
  const required = data ? visibleFields(data.board.fields ?? []).filter((f) => f.required && f.type !== "checkbox") : [];
  const missing = missingRequired(required, values);
  // Sent, and not answered: what goes is what went, so another press can find it.
  const waiting = !!to && isUnanswered(task, to);
  const ready = !!to && !!data && !missing.length && !busy;
  const set = (p: Partial<Picks>) => setPicks((was) => ({ ...was, ...p }));

  const copy = async () => {
    if (sending.current || !ready || !to || !data || !boards) return;
    sending.current = true; setBusy(true); setError(null);
    try {
      const fields = fieldsPatch(visibleFields(data.board.fields ?? []), {}, values);
      const made = await makeCopy({ from: ctx, task, to, copy: { ...copyFor(task, picks), ...(Object.keys(fields).length ? { fields } : {}) }, board: data, me: boards.me.get(to.place.account) ?? "" });
      onDone(to, made);
    } catch (e) {
      if (live.current) setError(wordsOf(e)); else onLate(wordsOf(e));
    } finally { sending.current = false; if (live.current) setBusy(false); }
  };
  const close = () => { if (!sending.current) onClose(); };
  const stays = staysWords(task, linked), org = inOrganisation(ctx);

  return (
    <Dialog title="Copy to another board" width={480} onClose={close} class="copy-dialog" first=".copy-wait"
      footer={<><span class="grow" /><Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={!ready} onClick={() => void copy()}
          label={!to ? "Copy. Pick a board first." : missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : undefined}>{busy ? "Copying…" : error ? "Try again" : "Copy"}</Button></>}>
      <div class="copy-to">
        <ErrorNote error={error} />
        <fieldset ref={box} class="copy-boards" disabled={busy}>
          <legend class="lbl">Copy to</legend>
          {listError ? <><ErrorNote error={listError} /><Button size="sm" icon="refresh" onClick={load}>Try again</Button></>
            : !boards ? <p ref={wait} tabIndex={-1} class="copy-say copy-wait muted" role="status">Looking for your boards…</p>
              : !targets.length ? <EmptyPanel size="compact" icon="kanban" title={org ? "There is no other board here that you can add a task to." : "There is no team board that you can add a task to."} />
                : <>
                  {targets.length > FIND_FROM && <span class="tb-ctl dep-find"><Icon name="search" size={13} />
                    <input class="inp sm" type="search" aria-label="Find a board" placeholder="Find a board" autocomplete="off" spellcheck={false} value={query} maxLength={80} onInput={(e) => find(e.currentTarget.value)} /></span>}
                  <div class="copy-list">
                    {groups.map((g) => <fieldset key={g.key}><legend class="copy-group muted">{g.label}</legend>
                      {g.targets.map((t) => <Radio key={t.key} name="copy-to" checked={to?.key === t.key} disabled={busy} onChange={() => choose(t)} label={t.name}
                        sub={[t.project ? "" : "The whole workspace", before.has(t.key) ? "Copied here before" : ""].filter(Boolean).join(" · ") || undefined} />)}</fieldset>)}
                  </div>
                  <p class="copy-say muted" role="status">{groups.length ? "" : `No board matches “${query.trim()}”.`}</p>
                </>}
          {!!boards?.failed.length && <div class="copy-failed"><p class="copy-say muted" role="status">No answer from {listed(boards.failed)}, so the boards there are not listed.</p><Button size="sm" onClick={load}>Try again</Button></div>}
        </fieldset>
        {to && read?.why && <div class="copy-failed"><ErrorNote error={read.why} /><Button size="sm" onClick={() => choose(to)}>Check again</Button></div>}
        {to && !read?.why && <p class="copy-say copy-who" role="status"><Icon name="users" size={12} />{data ? seenBy(to, ctx) : `Opening ${to.name}…`}</p>}
        {required.map((d) => { const id = `copy-${d.id}`; return (
          <div class="quick-f" key={`${to?.key} ${d.id}`}>
            <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-hidden="true">*</span><span class="sr-only"> required</span></label>
            <FieldControl def={d} value={values[d.id]} onChange={(v) => { if (!sending.current) setValues((x) => ({ ...x, [d.id]: v })); }} people={data?.people ?? []} agents={agents} meId={boards?.me.get(to?.place.account ?? "") ?? ""} id={id} disabled={busy} />
          </div>
        ); })}
        <fieldset class="copy-parts" disabled={busy || waiting}>
          <legend class="lbl">What goes</legend>
          <p class="copy-title">{task.title}</p>
          {parts.words && <div><Checkbox checked={picks.notes} disabled={busy || waiting} onChange={(notes) => set({ notes })} label="Notes" />{picks.notes && <Words text={parts.words.trim()} what="notes" />}</div>}
          {parts.count > 0 && <div><Checkbox checked={picks.steps} disabled={busy || waiting} onChange={(steps) => set({ steps })} label={`${parts.count} ${parts.count === 1 ? "step" : "steps"}${parts.done ? `, ${parts.done} ticked` : ""}`} />{picks.steps && <Words text={parts.steps} what="steps" />}</div>}
          {task.due && <Checkbox checked={picks.due} disabled={busy || waiting} onChange={(due) => set({ due })} label={`Due ${dayWords(task.due, today)}`} sub={task.due < today ? "This day has passed" : undefined} />}
          {stays && <p class="copy-say muted">{stays}</p>}
        </fieldset>
      </div>
    </Dialog>
  );
}
