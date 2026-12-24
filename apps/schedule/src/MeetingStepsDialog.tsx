// The next steps the Agent found in a meeting's notes (meetingSteps.ts), as one list to tick. Nothing was made before this opens, and only
// the press on Add makes anything: tasks on the Board, and time in Schedule that only the person sees. A step that gives somebody else a
// task starts without a tick, and what others will see is said over the button. A person is added in People, one press each.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, IconButton, Select, Spinner } from "@mini/kit";
import { runCreate } from "./askedEvent";
import { BOARD_APP } from "./about";
import { LINE_MAX, dueSaid } from "./cameOfIt";
import { boardPeople, type BoardPerson } from "./meetingBrief";
import { ASK, addSaid, choices, eventFor, personLine, reachSaid, rowProblem, rowsOf, taskFor, type MeetingSteps, type StepRow } from "./meetingSteps";
import { BOARD_PEOPLE } from "./openWith";
import { boardRows } from "./overlays";
import { LIST_TASKS, MAKE_TASK } from "./stepTask";
import { cut } from "./talk";

export const PEOPLE_APP = "dev.mini.people";
/** Making a task may wait for the person's yes to Mini's own question. */
const CREATE_MS = 150_000;

export interface StepsClient {
  call(action: string, input: unknown, timeoutMs?: number): Promise<unknown>;
  /** The ids of the actions that are here. */
  here(): Promise<ReadonlySet<string>>;
  /** False where the person may only look at the Board. */
  mayAdd?(): boolean;
  openView(o: { app: string; view: string; params: Record<string, unknown> }): void;
  /** The workspace and project are still the ones this list was opened in. */
  current(): boolean;
}
export interface MeetingStepsProps {
  steps: MeetingSteps;
  team: boolean;
  /** The person's own ids here. */
  me: readonly string[];
  hour12: boolean;
  client: StepsClient;
  onClose: () => void;
}

type Done = { said: string; open?: (() => void) | undefined };
const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const explain = (e: unknown): string => { const s = (e instanceof Error ? e.message : String(e)).trim(); return /[.?!]$/.test(s) ? s : `${s}.`; };
const ELSEWHERE = "You are in another workspace now, so nothing more was added. Go back and open the list again.";

export function MeetingStepsDialog({ steps, team, me, hour12, client, onClose }: MeetingStepsProps) {
  const live = useRef(true), working = useRef(false);
  const [rows, setRows] = useState<StepRow[] | null>(null), [people, setPeople] = useState<BoardPerson[]>([]), [has, setHas] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [done, setDone] = useState<ReadonlyMap<string, Done>>(new Map());
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map()), [note, setNote] = useState<string | null>(null), [said, setSaid] = useState("");
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, for the list that was opened
  useEffect(() => {
    void (async () => {
      const here = await client.here().catch((): ReadonlySet<string> => new Set());
      const ask = (action: string, input: unknown) => (here.has(action) ? client.call(action, input).catch(() => null) : Promise.resolve(null));
      const board = steps.steps.some((s) => s.kind === "task") && here.has(MAKE_TASK);
      const [there, tasks] = board ? await Promise.all([team ? ask(BOARD_PEOPLE, {}) : null, ask(LIST_TASKS, { limit: 500 })]) : [null, null];
      if (!live.current) return;
      const found = boardPeople(there) ?? [];
      setHas(here); setPeople(found);
      setRows(rowsOf(steps, { team, there: found, tasks: (boardRows(tasks) ?? []).filter((t) => !t.done).map((t) => t.title) }));
    })();
  }, []);

  const options = choices(steps, people, me), label = (who: string): string => options.find((o) => o.value === who)?.label ?? "Someone";
  const patch = (key: string, p: Partial<StepRow>) => {
    setRows((all) => all?.map((r) => (r.key === key ? { ...r, ...p } : r)) ?? all);
    setProblems((m) => { const next = new Map(m); next.delete(key); return next; });
  };
  const lookOnly = client.mayAdd?.() === false, noBoard = lookOnly || !has.has(MAKE_TASK), waits = (rows ?? []).filter((r) => r.on && !done.has(r.key) && r.step.kind !== "person");
  const open = (app: string, params: Record<string, unknown>) => { try { client.openView({ app, view: "main", params }); } catch (e) { setNote(`It could not be opened. ${explain(e)}`); } };

  const add = async (): Promise<void> => {
    if (working.current || !waits.length) return;
    const wrong = new Map(waits.flatMap((r) => { const why = rowProblem(r, Date.now()); return why ? [[r.key, why] as const] : []; }));
    setNote(null);
    // One that can't be added holds back the rest, so what the button says is what happens.
    if (wrong.size) { setProblems(wrong); setEditing([...wrong.keys()][0] ?? null); return; }
    working.current = true; setEditing(null); setProblems(new Map());
    let made = 0;
    try {
      for (const r of waits) {
        if (!client.current()) { setNote(ELSEWHERE); break; }
        setBusy(r.key);
        try {
          let what: Done;
          if (r.step.kind === "task") {
            const task = rec(rec(await client.call(MAKE_TASK, taskFor(r, steps, team), CREATE_MS))?.task)?.id;
            if (typeof task !== "string") throw new Error("Mini could not confirm the task. Look on the Board before you try again");
            what = { said: "On the Board", open: () => open(BOARD_APP, { task }) };
          } else {
            const answer = await runCreate(eventFor(r, steps));
            if (!answer.created && !answer.id) throw new Error(answer.message ?? "It was not added");
            what = { said: answer.created ? "In your schedule" : "In your schedule already" };
          }
          made++;
          if (live.current) setDone((d) => new Map(d).set(r.key, what));
        } catch (e) { if (live.current) setProblems((m) => new Map(m).set(r.key, `Not added. ${explain(e)}`)); }
      }
    } finally {
      working.current = false;
      if (live.current) { setBusy(null); setSaid(`${made} of ${waits.length} added.`); }
    }
  };

  const time = (r: StepRow): string => {
    const at = new Date(`${r.date}T${r.time}`);
    return Number.isNaN(at.getTime()) ? "" : `${dueSaid(r.date)}, ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12 }).format(at)}, ${r.minutes} min`;
  };
  const facts = (r: StepRow): string => {
    const where = r.step.kind === "event" ? ["Your schedule", time(r)] : r.step.kind === "person" ? ["People"]
      : ["Board", !team ? "" : r.who === ASK ? "for who?" : `for ${r.who === "me" ? "you" : label(r.who)}`, r.due && `by ${dueSaid(r.due)}`];
    return where.filter(Boolean).join(", ").replace(/^Board, for/, "Board task for");
  };
  const list = rows ?? [], left = list.filter((r) => !done.has(r.key) && r.step.kind !== "person"), finished = rows !== null && left.length === 0;
  return (
    <Dialog title={`Next steps from ${cut(steps.title, 60)}`} sub={steps.when || undefined} width={520} class="ms-list" onClose={() => { if (!working.current) onClose(); }}
      footer={<>
        {rows && !finished && <span class="ms-reach grow">{reachSaid(waits, label, team)}</span>}
        <Button disabled={busy !== null} onClick={onClose}>{finished || done.size ? "Close" : "Cancel"}</Button>
        {!finished && <Button kind="primary" busy={busy !== null} disabled={!waits.length} onClick={() => void add()}>{addSaid(waits.length)}</Button>}
      </>}>
      <div class="next-steps">
        {!rows ? <p class="who-say" role="status"><Spinner /> Looking at the Board…</p> : <>
          <p class="who-say">{!finished ? "Suggested by the Agent. Nothing is added until you press Add." : done.size ? "What you ticked is added." : "Suggested by the Agent."}</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul role="list" class="ns-list" aria-label="Next steps">
            {list.map((r) => {
              const was = done.get(r.key), problem = problems.get(r.key), name = cut(r.text, 60), off = busy !== null || !!was, cant = r.step.kind === "task" && noBoard;
              const words = <span class="ns-words"><bdi>{r.text}</bdi></span>;
              const sub = <>{facts(r)}{r.there && !was && <span class="ms-mark">There is an open task with these words already.</span>}
                {cant && <span class="ms-mark">{lookOnly ? "You can only look at the Board here." : "Board is not installed here."}</span>}
                {r.step.unsure ? <span class="ms-mark">Not found in your notes. Check it first.</span> : r.step.from && <span class="ms-from">From your notes: “<bdi>{r.step.from}</bdi>”</span>}</>;
              return (
                <li key={r.key} class="ns-row ms-row">
                  <div class="ms-body">
                    {r.step.kind === "person" ? <div class="ms-person">{words}<span class="ms-sub">{sub}</span></div>
                      : <Checkbox checked={!!was || (r.on && !cant)} disabled={off || cant} onChange={(on) => patch(r.key, { on })} label={words} sub={sub} />}
                    {was && <p class="who-say ms-under">{was.said}</p>}
                    {busy === r.key && <p class="who-say ms-under" role="status"><Spinner /> Adding…</p>}
                    {editing === r.key && !off && (
                      <fieldset class="talk-add ms-under" aria-label={`Change “${name}”`}>
                        <Field ariaLabel="What is to be done" value={r.text} onInput={(text) => patch(r.key, { text: text.slice(0, LINE_MAX) })} />
                        <div class="talk-who">
                          {r.step.kind === "task" ? <>
                            {team && <Select label="Who does it" value={r.who} options={[...(r.who === ASK ? [{ value: ASK, label: "Choose…" }] : []), ...options]} onChange={(who) => patch(r.key, { who, ...(who !== ASK ? { on: true } : {}) })} />}
                            <Field label="By (optional)" type="date" value={r.due} onInput={(due) => patch(r.key, { due })} />
                          </> : r.step.kind === "event" ? <>
                            <Field label="Day" type="date" value={r.date} onInput={(date) => patch(r.key, { date })} />
                            <Field label="Starts at" type="time" value={r.time} onInput={(t) => patch(r.key, { time: t })} />
                          </> : null}
                        </div>
                      </fieldset>
                    )}
                    {problem && <div class="ms-under"><ErrorNote error={problem} /></div>}
                  </div>
                  {r.step.kind === "person"
                    ? <Button size="sm" kind="ghost" label={`Add “${name}” to People…`} title="Opens People, where you look it over and save" disabled={busy !== null}
                        onClick={() => { open(PEOPLE_APP, { intent: "share.text", data: { text: personLine(r) }, from: "dev.mini.schedule" }); setDone((d) => new Map(d).set(r.key, { said: "Opened in People" })); }}>Add to People…</Button>
                    : was?.open ? <Button size="sm" kind="ghost" label={`Open “${name}” on the Board`} onClick={was.open}>Open</Button>
                    : !was && !cant && <IconButton icon={editing === r.key ? "check" : "edit"} label={editing === r.key ? `Done changing “${name}”` : `Change “${name}”`} expanded={editing === r.key} disabled={busy !== null} onClick={() => setEditing(editing === r.key ? null : r.key)} />}
                </li>
              );
            })}
          </ul>
        </>}
        {note && <ErrorNote error={note} />}
        <p class="sr-only" role="status">{said}</p>
      </div>
    </Dialog>
  );
}
