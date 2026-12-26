// "Give it to…" in "What came of this board": who should have a task that nobody has (handToWhom.ts). It says who will be told before the
// press, and when somebody took the task while this was open it says so and gives it to nobody.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, LinkButton, Select } from "@mini/kit";
import { notGiven, type Given } from "./handToWhom";
import { whoOptions, type TaskPerson } from "./MakeTask";
import "./taskMark.css";

export interface GiveTo {
  /** Where the Board is, as a person calls it. */
  where: string;
  people(): Promise<TaskPerson[]>;
  give(task: string, to: TaskPerson): Promise<Given>;
}

export function GiveTaskDialog({ to, task, title, me, now, onGiven, onChanged, onLate, onClose }: {
  to: GiveTo; task: string; title: string; me: string;
  /** Why it can no longer be given, as the list has it now: somebody has it, or it is done or gone. */
  now: string | null;
  onGiven(who: TaskPerson): void;
  /** Somebody changed the task first: the list is out of date. */
  onChanged(): void;
  /** What became of it after the dialog was closed in the middle. */
  onLate(text: string, ok: boolean): void;
  onClose(): void;
}) {
  const [people, setPeople] = useState<TaskPerson[] | "loading" | "failed">("loading");
  const [who, setWho] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [over, setOver] = useState(false);
  const alive = useRef(true), giving = useRef(false), turn = useRef(0);
  const load = () => {
    const mine = ++turn.current, put = (p: TaskPerson[] | "failed") => { if (alive.current && mine === turn.current) setPeople(p); };
    setPeople("loading");
    to.people().then(put, () => put("failed"));
  };
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, []);
  const list = Array.isArray(people) ? people : [], person = list.find((p) => p.id === who), late = !busy && !problem ? now : null, ended = over || !!late;
  const give = async () => {
    if (giving.current || !person || ended) return;
    giving.current = true;
    setBusy(true); setProblem(null);
    const out = await to.give(task, person);
    giving.current = false;
    if (out.is === "given") { onGiven(person); return; }
    if (out.is !== "refused") onChanged();
    if (!alive.current) { onLate(notGiven(out), false); return; }
    setBusy(false); setProblem(notGiven(out)); setOver(out.is !== "refused");
  };
  return (
    <Dialog title="Give this task to someone" sub={title} width={440} onClose={onClose} footer={ended ? <Button onClick={onClose}>Close</Button>
      : <><Button onClick={onClose}>{busy ? "Close" : "Cancel"}</Button><Button kind="primary" busy={busy} disabled={busy || !person} onClick={() => void give()}>{busy ? "Giving…" : person ? <span class="ell">{person.id === me ? "Take it" : `Give it to ${person.name}`}</span> : "Give it"}</Button></>}>
      <div class="task-form">
        {!ended && <div>
          <Select label="Who" value={who} disabled={busy || !Array.isArray(people)} onChange={setWho}
            options={people === "loading" ? [{ value: "", label: "Finding the people here…" }] : whoOptions(list, me).map((x) => (x.value ? x : { value: "", label: "Choose someone" }))} />
          {people === "failed" && <p role="status">The people here could not be read. <LinkButton size="inline" onClick={load}>Try again</LinkButton></p>}
        </div>}
        {!ended && person && <p role="status">{person.id === me ? "It becomes yours on the Board." : `${person.name} will be told it is theirs.`} Everyone in {to.where} can see who has it.</p>}
        {late && <p role="status">{late}</p>}
        <ErrorNote error={problem} />
      </div>
    </Dialog>
  );
}
