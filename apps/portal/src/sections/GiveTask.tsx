// "Give a task…" in "Between you two" on a teammate's sheet: a title, the board it goes on and an optional day. The task lands on
// a board both can already open, so nothing new is shared. Which boards those are is worked out in ../giveTask.ts.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { unclear } from "@mini/briefs/answer";
import { Button, DateField, Dialog, ErrorNote, Field, LinkButton, Select } from "@mini/kit";
import { userAddress } from "@mini/types";
import * as api from "../portal";
import { boardAt } from "../fromMessage";
import { ASK_MAX, arrived, boardValue, boardsFor, frontFirst, giveProblem, worksIn, type Boards, type GiveDraft } from "../giveTask";
import { isForbidden, mini, toPortalError } from "../host";
import { ErrorState, LoadingRows, toast, useResource } from "../kitx";
import { isoDay } from "../projects";
import { useSession } from "../session";
import type { Named } from "../timeAway";
import { inTurn, type NamedPlace } from "../teamItems";
import type { OrgTask, Person } from "../types";
import { bare } from "../util";
import { meOf } from "./answerParts";
import { openBoard } from "./Projects";
import { AwayNote } from "./AwayNote";
import { StatusSays } from "./StatusSays";

/** Member lists read at the same time. */
const AT_ONCE = 4;
interface Asked { on: string[]; /** A member list could not be read, so a board may be missing. */ failed: boolean }

/** The projects among `ask` whose own members include this person. */
async function askProjects(person: Person, ask: readonly NamedPlace[]): Promise<Asked> {
  const said = await inTurn(ask, AT_ONCE, async (one) => {
    try { return worksIn(person, one, await api.scopeMembers("project", one.place.id)) ? boardValue(one) : ""; }
    catch (e) { return isForbidden(toPortalError(e)) ? "" : null; }
  });
  return { on: said.filter((v): v is string => !!v), failed: said.includes(null) };
}

interface GiveProps {
  person: Person; boards: Boards;
  /** What the list has now, so that a task whose answer was lost can be told from one that was there before. */
  tasks: readonly OrgTask[] | undefined;
  /** Kept by the sheet: closing the box, or a try that failed, loses nothing that was typed. */
  draft: GiveDraft; onDraft: (next: GiveDraft) => void;
  onClose: () => void; onGiven: () => void;
}

/** For this person, or, once the reader presses it, for whoever covers while they are away: the same box with what was typed in it. */
export function GiveTask({ people, ...props }: GiveProps & { /** The Portal's people, to know where whoever covers can work. */ people?: readonly Person[] }) {
  const s = useSession(), [instead, setInstead] = useState<Person>(), me = { ...meOf(s), workspaces: s.org.workspaces };
  const find = (to: Named) => people?.find((p) => bare(p.userId) === bare(to.userId)), at = (p: Person) => boardsFor(me, p);
  const may = (to: Named) => { const p = find(to), b = p && at(p); return !!b && b.both.length + b.ask.length > 0; };
  return instead ? <GiveBox key={instead.userId} {...props} person={instead} boards={at(instead)} />
    : <GiveBox {...props} may={may} onInstead={(to) => setInstead(find(to))} />;
}

function GiveBox({ person, boards, tasks, draft, onDraft, onClose, onGiven, may, onInstead }: GiveProps & { may?: (to: Named) => boolean; onInstead?: (to: Named) => void }) {
  const s = useSession(), org = bare(s.org.id), to = userAddress(bare(person.userId));
  const front = { workspace: mini.context?.workspace, project: mini.context?.project };
  const ask = frontFirst(boards.ask, front).slice(0, ASK_MAX);
  const read = useResource(() => askProjects(person, ask), [s.account, org, person.userId, ask.map(boardValue).join()], !ask.length, ["members", "tree"]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false), live = useRef(true);
  /** A try that may have arrived: which one, and the tasks there were before it. */
  const unsure = useRef<{ key: string; before: ReadonlySet<string> } | null>(null);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const waiting = ask.length > 0 && !read.data, failed = !!read.data?.failed;
  const places = frontFirst([...boards.both, ...ask.filter((one) => read.data?.on.includes(boardValue(one)))], front);
  const chosen = places.find((one) => boardValue(one) === draft.board) ?? places[0];
  const edit = (part: Partial<GiveDraft>) => { if (!sending.current) { setProblem(""); onDraft({ ...draft, ...part }); } };
  const close = () => { if (!sending.current) onClose(); };

  const give = async () => {
    const here = chosen && boardAt(boardValue(chosen), s.org.workspaces);
    if (sending.current || waiting || !here || !to) return;
    const title = draft.title.trim(), why = giveProblem(title);
    if (why) { setProblem(why); return; }
    sending.current = true; setBusy(true); setProblem("");
    const key = JSON.stringify([title, here.workspace, here.project]);
    const list = () => api.withFreshPortalReads(() => api.orgTasks(org));
    const say = (words: string) => { if (live.current) setProblem(words); };
    /** Whether a lost try is there after all; undefined when that cannot be read either. */
    const look = async (before: ReadonlySet<string>) => {
      try { return arrived(await list(), before, title, here, s.me.user.id, person.userId) ?? null; } catch { return undefined; }
    };
    const NOT_SURE = "The connection was lost, so Mini cannot tell yet whether the task was made. Try again: it is not made twice.";
    try {
      const earlier = unsure.current?.key === key ? unsure.current.before : null;
      let made = earlier ? await look(earlier) : null;
      if (made === undefined) { say(NOT_SURE); return; }
      if (!made) {
        const before = earlier ?? new Set((tasks ?? await list()).map((t) => t.id));
        if (!live.current) return;
        try { made = await api.createTask(here, { title, ...(draft.due ? { due: draft.due } : {}), assignee: to }); }
        catch (e) {
          if (!unclear(toPortalError(e))) throw e;
          unsure.current = { key, before };
          made = await look(before);
          if (made === undefined) { say(NOT_SURE); return; }
          if (!made) throw e;
        }
      }
      const task = made.id;
      toast(`Given to ${person.name}`, "ok", task ? { label: "Open task", run: () => openBoard(s, { workspaceId: here.workspace, projectId: here.project ?? null, task }) } : undefined);
      sending.current = false;
      if (live.current) onGiven();
    } catch (e) { say(`Not given. ${toPortalError(e).message || "Try again."}`); }
    finally { sending.current = false; if (live.current) setBusy(false); }
  };

  const none = !waiting && !places.length;
  // A form that would lose its fields again is not drawn before it is known that there is a board.
  const form = places.length > 0;
  const seen = chosen ? `Everyone on ${chosen.name} can see it.` : "";
  return (
    <Dialog title={`Give ${person.name} a task`} width={440} onClose={close}
      footer={form ? <><Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy || waiting} busy={busy} onClick={() => void give()}>{busy ? "Giving…" : "Give task"}</Button></> : <Button onClick={close}>Close</Button>}>
      <StatusSays s={s} id={person.userId} name={person.name} place={chosen && boardAt(boardValue(chosen), s.org.workspaces)?.workspace} />
      <AwayNote s={s} id={person.userId} name={person.name} due={draft.due} {...(onInstead && !busy ? { onGive: onInstead, may } : {})} />
      {none && !failed && <p style={{ margin: 0 }}>There is no board yet where you and {person.name} both work. Once they can work in one of your projects, you can give them a task there.</p>}
      {none && failed && <ErrorState error="Could not read who is in your projects" onRetry={() => void read.reload()} read />}
      {form && <Field label="Title" value={draft.title} onInput={(title) => edit({ title })} onEnter={() => void give()} disabled={busy} autoFocus placeholder="What needs doing" />}
      {waiting ? <LoadingRows rows={1} /> : chosen && (places.length > 1
        ? <Select label="Where" value={boardValue(chosen)} options={places.map((one) => ({ value: boardValue(one), label: one.name }))} onChange={(board) => edit({ board })} hint={seen} disabled={busy} />
        : <div><span class="lbl">Where</span><div style={{ overflowWrap: "anywhere" }}>{chosen.name}</div><div class="hint">{seen}</div></div>)}
      {form && failed && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Some of your projects could not be checked. <LinkButton onClick={() => void read.reload()}>Try again</LinkButton></div>}
      {form && <DateField label="Due (optional)" value={draft.due} min={isoDay()} onInput={(due) => edit({ due })} disabled={busy} />}
      <ErrorNote error={problem} />
    </Dialog>
  );
}
