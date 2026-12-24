// "How is it going?" on a task that one person gave to another. The giver reads when it last had news and asks with one press;
// whoever has it answers in the same place as the hand-over card. The words are @mini/briefs/handover's, as in Portal.
import { useLayoutEffect, useMemo, useRef, type MutableRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Avatar, Icon, LinkButton } from "@mini/kit";
import { forget, setAnswer, useAnswer } from "@mini/briefs/answer-store";
import type { GoingPorts, GoingRead } from "@mini/briefs/going";
import { askedOf, saidDay, toldBy } from "@mini/briefs/handover";
import { HowAnswer } from "@mini/briefs/how-answer";
import { useAskHow, type AskState } from "@mini/briefs/use-ask-how";
import { boardDoneColumn, explain, type BoardData, type Comment, type Task } from "./core";
import { standing, type Standing } from "./handing";
import type { BoardApi } from "./portal";
import "./handOver.css";

export type GoingApi = Pick<BoardApi, "task" | "comments" | "addComment" | "updateTask">;
type Read = GoingRead<Task>;
const goingPorts = (api: GoingApi, id: string): GoingPorts<Task> => ({
  read: () => api.task(id), comments: () => api.comments(id), comment: (body, parentId) => api.addComment(id, body, undefined, parentId),
  setDue: (due, from) => api.updateTask(id, { due, base: { due: from } }), reason: explain,
});

/** The giver's words and press for one task, in My tasks and in its sheet. */
export function useBoardAsk({ api, task, meId, holder, comments, may, names, seen }: {
  api: GoingApi; task: Pick<Task, "id" | "due" | "updatedAt">; meId: string; holder: { id: string; name: string };
  comments: readonly Comment[] | undefined; may: boolean; names?: ((id: string) => string | undefined) | undefined; seen: (r: Read) => void;
}): AskState {
  const ports = useMemo(() => goingPorts(api, task.id), [api, task.id]);
  const nameOf = (id: string) => (id === meId ? "you" : id === holder.id ? holder.name : names?.(id) ?? comments?.find((c) => c.author.id === id)?.author.name);
  return useAskHow({ id: JSON.stringify(["how", meId, task.id]), task, meId, holder, comments, may, nameOf, ports, seen });
}
export const AskPress = ({ how, title, inline }: { how: AskState; title: string; /** In a sentence, not beside one. */ inline?: boolean }) =>
  how.act ? <LinkButton tone="muted" size={inline ? "inline" : undefined} underline="always" busy={how.sending} disabled={how.sending} label={`${how.act.label}: ${title}`} onClick={how.act.press}>{how.act.label}</LinkButton> : null;

/** Quiet since it was given: that nobody answered at all is said as well. */
export const unanswered = (s: Standing, how: AskState): boolean => s.answer === "waiting" && !s.replied && how.words.startsWith("No news");

/** Words with a press after them end as a sentence does. */
const ended = (words: string) => (/[.?!…]$/.test(words) ? words : `${words}.`);

interface Props {
  api: BoardApi; task: Task; data: BoardData; comments: Comment[] | null; meId: string;
  /** The sheet is saving, or asking about a draft. */
  locked: boolean;
  /** What the hand-over shows here (HandOver.tsx). It stays wherever this has nothing better to say. */
  top: ComponentChildren;
  /** A note of the hand-over was not sent: that comes first. */
  unsent: boolean;
  /** A comment was sent: read them again. */
  onSaid: () => void;
  /** The task as it was just read or saved. */
  onTask: (t: Task) => void;
}

export function HowGoing(p: Props) {
  const { task, data, comments, meId } = p;
  const s = useMemo(() => (!data.board.personal && comments && task.column !== boardDoneColumn(data.board) ? standing(task, comments) : undefined), [data.board, task, comments]);
  const place = useRef<HTMLDivElement>(null);
  if (!s || !comments || p.unsent || s.answer === "returned" || s.wantedBack) return <>{p.top}</>;
  const side = { ...p, s, comments, place };
  return <div ref={place} class="ho" tabIndex={-1}>{s.giver === meId ? <Given {...side} /> : s.to === meId ? <Mine {...side} /> : p.top}</div>;
}
type Side = Props & { s: Standing; comments: Comment[]; place: MutableRef<HTMLDivElement | null> };

/** The button that was pressed goes with what it did: the keyboard stays with what is said instead. */
function useStay(place: Side["place"], shows: string) {
  const before = useRef({ shows, inside: false });
  useLayoutEffect(() => {
    const el = place.current;
    if (before.current.shows !== shows && before.current.inside && document.activeElement === document.body) el?.focus({ preventScroll: true });
    before.current = { shows, inside: !!el?.contains(document.activeElement) };
  });
}
const people = (data: BoardData, comments: readonly Comment[]) => (id: string) => data.people.find((x) => x.id === id)?.name ?? comments.find((c) => c.author.id === id)?.author.name;

function Given({ api, task, data, comments, meId, locked, top, onSaid, onTask, s, place }: Side) {
  const names = people(data, comments), holder = { id: s.to, name: names(s.to) ?? "Your teammate" };
  const how = useBoardAsk({ api, task, meId, holder, comments, may: data.can.write && !locked, names, seen: (r) => { if (r.task.updatedAt > task.updatedAt) onTask(r.task); if (r.comments.length !== comments.length) onSaid(); } });
  const asked = how.words.startsWith("You asked"), words = unanswered(s, how) ? `${holder.name} has not answered yet. ${how.words}` : how.words;
  useStay(place, asked ? "asked" : "open");
  if (!how.words && !how.notice) return <>{top}</>;
  return <>
    <p class="ho-line"><Icon name="clock" size={12} /><span><span role={asked ? "status" : undefined}>{how.act ? ended(words) : words}</span> <AskPress inline how={how} title={task.title} /></span></p>
    {how.notice && <p class="ho-note" role="alert">{how.notice}</p>}
  </>;
}

function Mine({ api, task, data, comments, meId, locked, top, onSaid, onTask, s, place }: Side) {
  const names = people(data, comments), question = askedOf(comments, meId), told = toldBy(comments, meId);
  const id = JSON.stringify(["how-told", meId, task.id]), a = useAnswer(id, question?.at ?? 0);
  const ports = useMemo(() => goingPorts(api, task.id), [api, task.id]);
  const done = a.phase === "done", open = (!!question || !!a.open || !!a.moved || a.phase !== "idle") && !done;
  const read = useRef(done);
  useLayoutEffect(() => { if (done && !read.current) onSaid(); read.current = done; }, [done]);
  useStay(place, open ? "open" : done ? "done" : "line");
  const giver = names(s.giver), asker = question?.by ?? (giver ? { id: s.giver, name: giver } : undefined);
  if (!data.can.write || !asker) return <>{top}</>;
  if (open) {
    const title = question ? `${asker.name} asks how it is going` : `Tell ${asker.name} how it is going`;
    return (
      <section class="ho-card" aria-label={title}>
        <div class="ho-head"><Avatar name={asker.name} size={22} /><b class="ho-title">{title}</b>
          {!question && a.open === "say" && <><span class="grow" /><LinkButton tone="muted" onClick={() => setAnswer(id, { open: "", notice: "" })}>Not now</LinkButton></>}</div>
        <HowAnswer id={id} a={a} asker={asker} question={question?.id} due={task.due} ports={ports} meId={meId} off={locked} rest={question ? "" : "say"}
          seen={(r) => { if (r.task.updatedAt > task.updatedAt) onTask(r.task); }} />
      </section>
    );
  }
  const since = s.handover?.at ?? 0, now = Date.now(), said = told && told.at >= since ? told : undefined;
  if (s.answer !== "taken" && !said) return <>{top}</>;
  const words = said ? `You told ${names(said.to) ?? "them"}, ${saidDay(said.at, now)}: ${said.words}` : done ? `You told ${asker.name}` : "You have this";
  return (
    <p class="ho-line"><Icon name="check" size={12} /><span><span role={done ? "status" : undefined}>{ended(words)}</span>{" "}
      <LinkButton tone="muted" size="inline" underline="always" disabled={locked} onClick={() => { forget(id); setAnswer(id, { open: "say" }); }}>Say how it is going</LinkButton></span></p>
  );
}
