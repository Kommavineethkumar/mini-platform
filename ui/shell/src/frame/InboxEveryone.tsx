// "Asked of everyone" in the inbox (frame/Inbox.tsx): a poll with its answers to pick where it is, and a look back with the way to write in
// it, from every place of the team. What is listed, and the sending, are state/inboxEveryone.ts.
import { useId, useState } from "preact/hooks";
import { Avatar, Button, ErrorNote, Tile } from "@mini/kit";
import { answerAsk, askState, openAsk, skipAsk, type EveryoneAsk } from "../state/inboxEveryone";
import { bare, placeFrom, whenText } from "../state/inboxLogic";
import { closesWords, pressed } from "../state/itemQuestionLogic";
import { placeName } from "../state/starters";
import { contexts } from "../state/store";
import { useEnd } from "./QuestionAnswers";
import { wroteWords } from "./lookBackWords";

const titleOf = (a: EveryoneAsk): string => (a.kind === "poll" ? a.poll.poll.question.text : a.look.look.about);
const whereOf = ({ scope }: EveryoneAsk): string => (scope.label.project ? `${scope.label.project} in ${scope.label.workspace}` : scope.label.workspace);
/** Its place, as `placeKey` (state/inboxFindLogic.ts) writes one. */
export const askPlace = ({ scope }: EveryoneAsk): string => [scope.account ?? "", bare(scope.orgId), bare(scope.workspaceId), bare(scope.projectId)].join("|");
const lineOf = (a: EveryoneAsk): string => (a.kind === "poll" ? "asks everyone" : "asks how it went");

/** `follow` is asked before a row goes, and what it returns runs once it went, so the keyboard goes on to the next row. */
export function EveryoneGroup({ asks, follow }: { asks: readonly EveryoneAsk[]; follow: (key: string) => () => void }) {
  return (
    <section aria-label="Asked of everyone">
      <div class="inbox-group-row"><h3 class="inbox-group">Asked of everyone</h3></div>
      <ul class="inbox-list">{asks.map((a) => <Row key={a.key} a={a} follow={() => follow(a.key)} />)}</ul>
    </section>
  );
}

/** What a row says of it: who asks, what, how many wrote, until when, where and since when. */
export function askWords(a: EveryoneAsk): { by: string; line: string; title: string; where: string; when: string; more: string[] } {
  const wrote = a.kind === "look" && a.look.people.length ? wroteWords(a.look.people.length) : "", closes = a.until ? closesWords(a.until, Date.now()).replace(/\.$/, "") : "";
  return { by: a.rule ? "A team rule" : a.via ? `${a.by} via ${a.via}` : a.by, line: lineOf(a), title: titleOf(a), where: whereOf(a), when: whenText(a.asked, Date.now()), more: [wrote, closes].filter(Boolean) };
}

function Row({ a, follow }: { a: EveryoneAsk; follow: () => () => void }) {
  const { by, line, title, where, when, more } = askWords(a), meta = [...more, when, where], { scope } = a;
  const away = placeFrom(contexts.value?.active, { account: scope.account, org: scope.orgId, workspace: scope.workspaceId, project: scope.projectId }, where, scope.label.project ?? undefined);
  useEnd(a.until);
  const skip = () => { const then = follow(); skipAsk(a); then(); };
  const go = (e: Event) => { if (!(e.target as HTMLElement).closest("button, a")) { e.preventDefault(); e.stopPropagation(); void openAsk(a); } };
  return (
    <li data-flip-key={a.key} class="inbox-row inbox-work unread" data-rest-scope="" data-inbox-row={a.key} tabIndex={-1} aria-label={`${by} ${line}: ${title}. ${meta.join(". ")}.`} aria-keyshortcuts="Enter M"
      onClick={go} onKeyDown={(e) => { if (e.key === "Enter") go(e); }}>
      <span class="inbox-lead" aria-hidden="true">{a.rule ? <Tile icon="zap" size={28} /> : <Avatar name={a.by} size={28} />}<span class="inbox-dot" /></span>
      <div class="inbox-text">
        <div class="inbox-line" title={`${by} ${line}`}>{by} {line}</div>
        <div class="inbox-title" title={title}>{title}</div>
        {a.kind === "poll" && <Picks a={a} question={a.poll.poll.question} follow={follow} />}
        <div class="inbox-foot">
          <div class="inbox-meta" title={meta.join(" · ")}>{[...more, when, away].filter(Boolean).join(" · ")}</div>
          {a.kind === "look" && <div class="inbox-answers"><Button size="sm" label={`Write how it went: ${title}`} onClick={() => void openAsk(a)}>Write…</Button></div>}
        </div>
      </div>
      <div class="inbox-actions">
        <span data-rest="hover"><Button size="sm" kind="ghost" label={`Skip: ${title}`} title="Take it out of the inbox. It stays on Home." onClick={skip}>Skip</Button></span>
        {a.kind === "poll" && <span data-rest="hover"><Button size="sm" label={`Open the poll: ${title}`} onClick={() => void openAsk(a)}>Open</Button></span>}
      </div>
    </li>
  );
}

/** The answers. Where several may be picked they are chosen first and sent together. */
export function Picks({ a, question: q, follow }: { a: EveryoneAsk; question: Parameters<typeof pressed>[0]; follow: () => () => void }) {
  const [chosen, choose] = useState<readonly number[]>([]), id = useId(), { sending, stopped } = askState(a.key), busy = !!sending;
  const go = async (picked: readonly number[]) => { const then = follow(); if (await answerAsk(a, picked)) then(); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own
    <div class="inbox-picks" role="group" aria-label={`Answers to ${a.rule ? "a team rule" : a.by}`} aria-describedby={id}>
      {q.answers.map((answer, i) => (
        <Button key={answer} size="sm" disabled={busy} busy={!q.several && !!sending?.includes(i)} pressed={q.several ? chosen.includes(i) : undefined} onClick={() => (q.several ? choose(pressed(q, chosen, i)) : void go([i]))}>{answer}</Button>
      ))}
      {q.several && <Button size="sm" kind="primary" disabled={busy || !chosen.length} busy={busy} onClick={() => void go(chosen)}>Send</Button>}
      <p class="inbox-reads" id={id}>{q.several && "Pick one or several. "}Everyone in {placeName(a.scope)} sees who picked what.</p>
      {stopped && <ErrorNote error={stopped} quiet />}
    </div>
  );
}
