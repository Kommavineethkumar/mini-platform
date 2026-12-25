// "Make a task" from what a look back or a poll came to: a dialog in place of theirs, for a task on the board of the workspace or
// project (LookBackDialog.tsx, PollsDialog.tsx). Whoever shows it makes the task, and says why when it was not made.
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Select } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import type { Actor } from "../state/itemDiscussionsLogic";
import { TASK_TITLE_MAX, taskPeople } from "../state/itemTask";
import "./teamSheet.css";

const cut = (v: string): string => [...v].slice(0, TASK_TITLE_MAX).join("");

export function PlaceTask({ scope, place, words, hint, busy, error, box, shut, onBack, onMake }: {
  scope: CollabScope; place: string; /** What stands in the field to start with. */ words: string; hint: string; busy: boolean; error: string | undefined;
  box: { current: HTMLDivElement | null }; shut: (() => void) | undefined; onBack: () => void; onMake: (title: string, to: Actor | null) => void;
}) {
  const [title, setTitle] = useState(() => cut(words)), [to, setTo] = useState(""), [people, setPeople] = useState<Actor[] | "busy" | "failed">("busy");
  const load = () => { setPeople("busy"); taskPeople(scope).then(setPeople, () => setPeople("failed")); };
  // The words are there to be replaced: what came out is seldom what is to be done.
  useEffect(() => { load(); box.current?.querySelector("input")?.select(); }, []);
  const list = Array.isArray(people) ? people : [], make = () => { if (!busy && title.trim()) onMake(title.trim(), list.find((p) => p.id === to) ?? null); };
  return (
    <Dialog title="Make a task" sub={`It goes on the board of ${place}.`} width={520} typed={[title, to]} onClose={shut} footer={<>
      <Button disabled={busy} onClick={onBack}>Back</Button>
      <Button kind="primary" busy={busy} disabled={busy || !title.trim()} onClick={make}>Make task</Button>
    </>}>
      <div ref={box} class="place-task">
        <Field label="What is to be done?" value={title} disabled={busy} placeholder={hint} onInput={(v) => setTitle(cut(v))} onEnter={make} />
        <Select label="Who does it?" value={to} disabled={busy || people === "busy"} onChange={setTo} options={[{ value: "", label: people === "busy" ? "Looking for people" : "No one yet" }, ...list.map((p) => ({ value: p.id, label: p.id === scope.self?.id ? `${p.name} (you)` : p.name }))]} />
        {people === "failed" && <div class="sheet-old" role="status"><span>Mini cannot say who could do it. You can make the task without a person.</span><Button size="sm" onClick={load}>Try again</Button></div>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
