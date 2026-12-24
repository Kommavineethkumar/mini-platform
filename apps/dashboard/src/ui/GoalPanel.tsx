// One of the team's goals: where it is, the number to type with a short note on what moved it, and its last steps. It moves while it
// is open, and what somebody else does never changes what this person is typing. Teammates' Minis can open the same goal by its key.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Field, IconButton, Waiting } from "@mini/kit";
import { ONE_MORE, isAmount, parseAmount, typedAs } from "../core/amounts";
import { NOTE_MAX, sharedKey, stepsShown, whoDid, type Goal } from "../core/goals";
import { teamGoals, type TeamGoals } from "../goalsState";
import { modal, useStore } from "./ctx";
import { GoalTasks } from "./GoalTasks";
import { GoalBar, GoalWords } from "./GoalWay";

const close = () => { modal.value = null; };

export function GoalPanel({ id }: { /** The goal's key. */ id: string }) {
  const store = useStore();
  const team = useMemo(() => teamGoals(store), [store]);
  useEffect(() => team.hold(), [team]);
  // Nothing is typed or pressed that was not saved. In another workspace the sheet closes, also where a goal of the same name is.
  const quiet = useRef(true), here = useRef<string | undefined>(undefined), key = team.scope.value?.key;
  useEffect(() => {
    if (here.current === undefined || here.current === key) { here.current = key; return; }
    close();
    if (!quiet.current) store.say("The workspace changed, so your number was not saved.", "warn");
  }, [key]);
  const g = team.rows.value && team.scope.value ? team.find(id) : undefined;
  // Somebody made it count itself while a number was being typed here: the box goes, so it is said beside the sheet.
  const itself = !!g?.tasks, byHand = useRef(false);
  useEffect(() => {
    if (itself && byHand.current && !quiet.current) { quiet.current = true; store.say("Someone just made this goal count itself from tasks, so your number was not saved.", "warn"); }
    byHand.current = !!g && !itself;
  }, [!!g, itself]);
  if (g?.tasks) return <GoalTasks team={team} g={g} rule={g.tasks} />;
  if (g) return <Sheet team={team} g={g} quiet={quiet} />;
  const failed = team.failed.value || team.shut.value, reading = !failed && !team.rows.value && !!team.scope.value;
  return (
    <Dialog title="Team goals" width={440} onClose={close} footer={<Button kind="primary" onClick={close}>Close</Button>}>
      {reading ? <Waiting role="status">Opening the team's goals…</Waiting>
        : <p class="nd-say" role="status">{failed ? "The team's goals could not be opened." : "This goal is no longer there. Someone may have removed it."}</p>}
    </Dialog>
  );
}

function Sheet({ team, g, quiet }: { team: TeamGoals; g: Goal; quiet: { current: boolean } }) {
  const store = useStore();
  const now = store.minute.value, me = team.me(), writes = team.canWrite.value;
  // What was typed, or how many more were pressed: only the first is a number of its own, the second goes along with what others add.
  const [typed, setTyped] = useState<string | null>(null);
  const [more, setMore] = useState(0);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<{ what: "to" | "note" | null; why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), seen = useRef(g.nowSeq);
  quiet.current = typed === null && !more && !note.trim();
  useEffect(() => { mini.shared?.show?.({ key: sharedKey(g.key), title: g.title }); }, [g.key, g.title]);
  useEffect(() => () => mini.shared?.show?.(null), []);

  const value = typed ?? typedAs(g.total + more);
  const type = (v: string) => { if (typed === null) seen.current = g.nowSeq; setTyped(v); setMore(0); setProblem(null); };
  const step = (d: number) => {
    setProblem(null);
    if (typed === null) { if (isAmount(g.total + more + d)) setMore(more + d); return; }
    const n = parseAmount(typed);
    if ("value" in n && isAmount(n.value + d)) setTyped(typedAs(n.value + d));
  };
  const refuse = (what: "to" | "note", why: string) => { setProblem({ what, why }); box.current?.querySelector<HTMLElement>(`[name="goal-${what}"]`)?.focus(); };
  const save = async () => {
    if (busy) return;
    if ([...note.trim()].length > NOTE_MAX) return refuse("note", `Keep the note to ${NOTE_MAX} characters.`);
    let run: () => Promise<string | null>;
    if (g.target === null) run = () => team.set(g, { done: !g.reached }, note);
    else if (typed === null) {
      if (!more) return refuse("to", "Change the number first.");
      run = () => team.add(g, more, note);
    } else {
      const n = parseAmount(typed);
      if ("why" in n) return refuse("to", n.why);
      if (n.value === g.total) return refuse("to", "It is at this number already.");
      run = () => team.set(g, { to: n.value }, note, seen.current);
    }
    setBusy(true); setProblem(null);
    const why = await run();
    setBusy(false);
    if (why) { setProblem({ what: null, why }); seen.current = team.find(g.key)?.nowSeq ?? seen.current; return; }
    quiet.current = true;
    close();
  };

  const err = (what: "to" | "note") => (problem?.what === what ? problem.why : undefined), steps = stepsShown(g, me, now);
  return (
    <Dialog title={<bdi>{g.title}</bdi>} label={g.title} width={480} onClose={close}
      sub={writes ? `Everyone in ${team.place()} sees it move, and who moved it.` : "You can view this. Only members can move it on."}
      footer={writes ? <><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{g.target !== null ? "Save" : g.reached ? "Mark not done" : "Mark done"}</Button></>
        : <Button kind="primary" onClick={close}>Close</Button>}>
      <div class="nd gp" ref={box}>
        <div class="gp-way"><GoalWords g={g} now={now} id="gp-where" long /><GoalBar g={g} /></div>
        {writes && (
          <>
            {g.target !== null && (
              <div class="gp-to">
                <Field label="Where it is now" name="goal-to" value={value} error={err("to")} onInput={type} onEnter={() => void save()} />
                <span class="gp-steps">
                  <IconButton icon="minus" label="One less" onClick={() => step(-ONE_MORE)} />
                  <IconButton icon="plus" label="One more" onClick={() => step(ONE_MORE)} />
                </span>
              </div>
            )}
            <Field label="What moved it (optional)" name="goal-note" value={note} error={err("note")} onInput={(v) => { setNote(v); setProblem(null); }} onEnter={() => void save()} />
          </>
        )}
        {problem && problem.what === null && <p class="nd-problem" role="alert">{problem.why}</p>}
        {team.offline.value && <p class="nd-say" role="status">{`Offline. This is as you last saw it.${writes ? " Your step is sent when Mini is back online." : ""}`}</p>}
        <section class="gp-log" aria-labelledby="gp-log">
          <h3 id="gp-log" class="wu-h">Last steps</h3>
          {steps.length > 0 ? (
            <ol class="gp-list">
              {steps.map((s) => (
                <li key={s.id} class="gp-step">
                  <span class="gp-did"><bdi class="gp-who">{s.who}</bdi> <span class="num">{s.what}</span></span>{" "}
                  <span class="gp-when num">{s.pending && team.offline.value ? "Not sent yet" : s.when}</span>{" "}
                  {s.note && <span class="gp-note" dir="auto">{s.note}</span>}
                </li>
              ))}
            </ol>
          ) : <p class="nd-say">Nobody has moved it yet.</p>}
          <p class="nd-say">{`${whoDid(g, me, now)}.`}</p>
        </section>
      </div>
    </Dialog>
  );
}
