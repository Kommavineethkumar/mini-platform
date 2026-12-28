// "Ask another team" inside Request forms: the open forms of the other boards this person may add tasks to, and what they asked those
// boards for (otherForms.ts). Read when it is opened, and again on coming back to it after a request.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Icon, ListRow, ago } from "@mini/kit";
import { apiFor } from "./api";
import { boardDoneColumn } from "./core";
import type { BoardData, Ctx, Task } from "./core";
import { targetContext } from "./copyTo";
import { formWords, type RequestForm } from "./forms";
import { useSaid } from "./handReads";
import { MyRequest, doneShown, saysMore, waitsForAsker } from "./MyRequest";
import type { AppNames } from "./privateWork";
import { RefusedRow } from "./RefusedRow";
import { MOST_BOARDS, openOther, readAsked, readOthers, whereWords, type Asked, type OtherBoard, type Others } from "./otherForms";

/** With more forms than this there is a field to find one. */
const FIND_FROM = 8;

/** What a form that says nothing of its own is about: its board is not read yet, so only the names that the form holds. */
const ownWords = (f: RequestForm): string => formWords(f, { columns: f.column ? [f.column] : [], people: f.give ? [f.give] : [] });

export function OtherTeams({ ctx, names, onPick, onOpen, onBack, onClose }: {
  ctx: Ctx; names: AppNames;
  onPick: (at: OtherBoard, form: RequestForm, data: BoardData, me: string) => void;
  onOpen: (asked: Asked) => void; onBack: () => void; onClose: () => void;
}) {
  const [others, setOthers] = useState<Others | null>(null), [asked, setAsked] = useState<Asked[]>([]), [error, setError] = useState("");
  const [busy, setBusy] = useState(""), [find, setFind] = useState("");
  const turn = useRef(0);
  const load = useCallback(() => {
    const now = ++turn.current, still = () => now === turn.current;
    setOthers(null); setAsked([]); setError("");
    readOthers(ctx, still).then((o) => {
      if (!still()) return;
      setOthers(o);
      return readAsked(o.boards).then((a) => { if (still()) setAsked(a); });
    }).catch((e: unknown) => { if (still()) setError((e as Error).message); });
  }, [ctx.account, ctx.org, ctx.workspace, ctx.project]);
  useEffect(() => { load(); return () => { turn.current++; }; }, [load]);
  // Each task is read and answered on the board it is on.
  const apis = useMemo(() => new Map(asked.flatMap((r) => (r.there ? [[r.task.id, apiFor(targetContext(r.target))] as const] : []))), [asked]);
  const live = useRef(apis); live.current = apis;
  const read = useMemo(() => ({ comments: async (id: string) => (await live.current.get(id)?.comments(id)) ?? [] }), []);
  const mine = asked.flatMap((r) => (r.there && saysMore(r.there.task, Date.now()) ? [r.there.task] : [])), said = useSaid(read, others?.me ? `${ctx.account} ${others.me}` : "", mine, true);
  const saidOf = (t: Task) => (saysMore(t, Date.now()) ? said.of(t.id) ?? null : null), stay = useRef(new Set<string>());
  const shown = [...asked.filter((r) => !r.done || r.no), ...doneShown(asked.filter((r) => r.done && !r.no), (r) => r.task.id, (r) => !!r.there && !!others && waitsForAsker(r.there.task, r.there.data, saidOf(r.there.task), others.me), stay.current)];
  /** A task that was answered here, as its board has it now. */
  const now = (task: Task) => setAsked((all) => all.map((r) => (r.there?.task.id !== task.id ? r : {
    ...r, task, column: r.there.data.board.columns.find((c) => c.id === task.column)?.name ?? "On the board", done: task.column === boardDoneColumn(r.there.data.board), there: { ...r.there, task },
  })));
  const pick = async (at: OtherBoard, form: RequestForm) => {
    if (busy || !others) return;
    const now = turn.current;
    setBusy(form.id); setError("");
    try { const data = await openOther(at.target); if (now === turn.current) onPick(at, form, data, others.me); }
    catch (e) { if (now === turn.current) { setError((e as Error).message); setBusy(""); } }
  };
  const words = find.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const has = (f: RequestForm, at: OtherBoard) => { const all = `${f.name} ${f.about ?? ""} ${whereWords(at.target, ctx)}`.toLocaleLowerCase(); return words.every((w) => all.includes(w)); };
  const boards = (others?.boards ?? []).flatMap((b) => { const forms = b.forms.filter((f) => has(f, b)); return forms.length ? [{ ...b, forms }] : []; });
  const count = (others?.boards ?? []).reduce((n, b) => n + b.forms.length, 0);
  return (
    <Dialog title="Ask another team" sub="Forms of the other boards you can add tasks to. Each request becomes a task there." width={560} onClose={onClose} first=".rf-list .mini-lr button, .df .btn"
      footer={<><Button onClick={onBack}>Back</Button><span class="grow" /><Button onClick={onClose}>Close</Button></>}>
      <div class="rf">
        {error && <><ErrorNote error={error} />{!others && <div><Button size="sm" icon="refresh" onClick={load}>Try again</Button></div>}</>}
        {!others && !error && <p class="muted" role="status">Looking for forms…</p>}
        {others && count === 0 && <Empty icon="hand" title="No other team has a form you can use" sub="When a board you can add tasks to has a request form, you find it here." />}
        {count >= FIND_FROM && <span class="tb-ctl dep-find"><Icon name="search" size={13} /><input class="inp sm" type="search" aria-label="Find a form" placeholder="Find a form or a team" autocomplete="off" spellcheck={false} value={find} maxLength={80} onInput={(e) => setFind(e.currentTarget.value)} /></span>}
        {count > 0 && !boards.length && <p class="muted" role="status">No form matches “{find.trim()}”.</p>}
        {boards.map((b) => { const { target } = b; return (
          <section key={target.key} class="rf-mine" aria-label={whereWords(target, ctx)}>
            <h3 class="cap">{whereWords(target, ctx)}</h3>
            <ul class="rf-list">{b.forms.map((f) => (
              <li key={f.id}><ListRow icon="doc" title={f.name} sub={f.about || ownWords(f)} meta={busy === f.id ? "Opening…" : undefined} trail={<Icon name="right" size={14} />} onClick={() => void pick(b, f)} /></li>
            ))}</ul>
          </section>
        ); })}
        {asked.length > 0 && <section class="rf-mine" aria-labelledby="rf-asked-t">
          <h3 id="rf-asked-t" class="cap">Your requests to other teams</h3>
          <ul class="rf-list">{shown.map((r) => {
            const key = `${r.target.key}|${r.task.id}`, sub = `${whereWords(r.target, ctx)} · ${r.form} · ${ago(r.at)}`, api = apis.get(r.task.id);
            if (r.no) return <RefusedRow key={key} title={r.task.title} sub={sub} no={r.no} />;
            return r.there && api && others && <MyRequest key={key} task={r.there.task} data={r.there.data} sub={sub} meId={others.me} api={api} links={r.there.links} names={names}
              comments={saidOf(r.there.task)} onOpen={() => onOpen(r)} onRead={now} onSaid={(c) => said.add(r.task.id, c.author.id, c.body)} onCheck={() => said.again(r.task.id)} />;
          })}</ul>
        </section>}
        {others && others.missed > 0 && <p class="muted rf-note">{others.missed === 1 ? "One board could not be read." : `${others.missed} boards could not be read.`} <button type="button" class="rf-link" onClick={load}>Try again</button></p>}
        {others && others.more > 0 && <p class="muted rf-note">Mini looked at the {MOST_BOARDS} nearest boards. Open another board to see its forms.</p>}
      </div>
    </Dialog>
  );
}
