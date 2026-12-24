// Comments on a line (Labs, `labsComments`): the small form that makes a task on the Board from a comment (task.ts). It says what the
// Board will show before anything is sent.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, LinkButton, Select } from "@mini/kit";
import type { Desk } from "./desk";
import { drawn, nameOf, type Thread } from "./model";
import { mayHoldSecret } from "./policy";
import { type Member, MAY_OPEN, TITLE_MAX, titleOf, whoOptions } from "./task";

export function TaskForm({ desk, team, thread, id, canWrite, onClose }: { desk: Desk; team: string; id: string; /** Null once it was deleted. */ thread: Thread | null; canWrite: boolean; onClose(): void }) {
  const [title, setTitle] = useState(() => (thread ? titleOf(thread) : "")), [who, setWho] = useState(""), [lines, setLines] = useState(false);
  const [people, setPeople] = useState<Member[] | "asking" | "failed">("asking"), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const live = useRef(true), making = useRef(false), me = desk.me?.id ?? "";
  const ask = () => { setPeople("asking"); desk.loadPeople().then((list) => { if (live.current) setPeople(list); }, () => { if (live.current) setPeople("failed"); }); };
  useEffect(() => { live.current = true; ask(); return () => { live.current = false; }; }, []);
  const list = Array.isArray(people) ? people : [], given = list.find((p) => p.id === who), task = busy || !thread ? null : desk.taskOf(thread);
  const stop = busy || !title.trim() || !thread || !!task || !canWrite;
  const make = async () => {
    if (stop || making.current) return;
    making.current = true; setBusy(true); setError(null);
    const out = await desk.makeTask(id, title, who, lines);
    making.current = false;
    // Closed on the way: that there is no task still has to be said.
    if (!live.current) { if (out.is === "refused") mini.ui.toastError(out.why); return; }
    setBusy(false);
    if (out.is === "made") onClose();
    else if (out.is === "refused") setError(out.why);
  };
  return (
    <Dialog title="Make a task" tells="ed-cm-seen" sub={`It goes on the Board in ${team}.`} width={420} onClose={onClose}
      footer={task?.task ? <><Button onClick={onClose}>Close</Button><Button kind="primary" onClick={() => { onClose(); desk.openTask(task.task ?? ""); }}>{MAY_OPEN ? "Open" : "Copy link to task"}</Button></>
        : <><Button onClick={onClose}>{busy ? "Close" : "Cancel"}</Button><Button kind="primary" busy={busy} disabled={stop} onClick={() => void make()}>{busy ? "Making…" : "Make task"}</Button></>}>
      <form class="ed-cm-form" onSubmit={(e) => { e.preventDefault(); void make(); }}>
        <Field label="Title" value={title} disabled={busy} autoFocus required onInput={(v) => setTitle(v.slice(0, TITLE_MAX))} onEnter={() => void make()} />
        <div>
          <Select label="For" value={who} disabled={busy || !Array.isArray(people)} options={people === "asking" ? [{ value: "", label: "Finding the people here…" }] : whoOptions(list, me)} onChange={setWho} />
          {people === "failed" && <p class="ed-cm-formnote" role="status">The list of people comes from the Board, which can't be read right now. You can still make the task for no one yet. <LinkButton size="inline" onClick={ask}>Try again</LinkButton></p>}
        </div>
        <Checkbox checked={lines} disabled={busy} onChange={setLines} label="Include the lines" sub={thread && lines ? <span class="ed-cm-formlines">{drawn(thread.anchor.quote)}{thread.anchor.cut ? "…" : ""}</span> : undefined} />
        {thread && lines && thread.anchor.quote.split("\n").some(mayHoldSecret) && <p class="ed-cm-formwarn" role="alert">One of these lines looks like it holds a password or a key. Everyone on the Board would see it.</p>}
        {thread && <p id="ed-cm-seen" class="ed-cm-formnote">Everyone who can see the Board in {team} will see the title, this file's path (<bdi>{drawn(thread.path)}</bdi>), the line's number{lines ? ", the lines above" : ""} and a link to this comment.{given && given.id !== me ? ` ${given.name} will be told it is theirs.` : ""}</p>}
        {!thread && <p class="ed-cm-formnote" role="status">This comment was deleted, so no task can be made from it.</p>}
        {!canWrite && thread && <p class="ed-cm-formnote" role="status">You can only read comments here now, so you can't make a task from one.</p>}
        {task && <p class="ed-cm-formnote" role="status">{task.by.id === me ? "You" : nameOf(task.by)} {task.state === "made" ? "already made a task from this comment." : `${task.by.id === me ? "are" : "is"} making a task from this comment.`}</p>}
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
