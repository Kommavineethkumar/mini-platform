// "Asked of everyone" in the inbox (frame/Inbox.tsx): a poll with its answers to pick where it is, and a look back with the way to write in
// it, from every place of the team. Above it "Are you coming?": the events this person is asked to, with Coming, Maybe and Can’t,
// and "Which time suits?": the times somebody offers, to pick those that work. What is listed, and the sending, are state/inboxEveryone.ts.
import { useId, useState } from "preact/hooks";
import { Avatar, Button, ErrorNote, Tile } from "@mini/kit";
import { ANSWERS, answerAsk, answerComing, answerWhich, askState, openAsk, skipAsk, type EveryoneAsk } from "../state/inboxEveryone";
import { bare, placeFrom, whenText } from "../state/inboxLogic";
import { closesWords, pressed } from "../state/itemQuestionLogic";
import { placeName } from "../state/starters";
import { contexts } from "../state/store";
import { useEnd } from "./QuestionAnswers";
import { wroteWords } from "./lookBackWords";

const titleOf = (a: EveryoneAsk): string => (a.kind === "poll" ? a.poll.poll.question.text : a.kind === "look" ? a.look.look.about : a.kind === "times" ? a.times.title : a.invite.title);
const whereOf = ({ scope }: EveryoneAsk): string => (scope.label.project ? `${scope.label.project} in ${scope.label.workspace}` : scope.label.workspace);
/** Its place, as `placeKey` (state/inboxFindLogic.ts) writes one. */
export const askPlace = ({ scope }: EveryoneAsk): string => [scope.account ?? "", bare(scope.orgId), bare(scope.workspaceId), bare(scope.projectId)].join("|");
const lineOf = (a: EveryoneAsk): string => (a.kind === "poll" ? "asks everyone" : a.kind === "look" ? "asks how it went" : a.kind === "times" ? "asks which time suits" : a.invite.changed ? "changed the time" : "invites you");

/** `follow` is asked before a row goes, and what it returns runs once it went, so the keyboard goes on to the next row. */
export function EveryoneGroup({ asks, follow }: { asks: readonly EveryoneAsk[]; follow: (key: string) => () => void }) {
  const mine = asks.filter((a) => a.kind === "invite"), group = (name: string, rows: readonly EveryoneAsk[]) => rows.length > 0 && (
    <section aria-label={name}>
      <div class="inbox-group-row"><h3 class="inbox-group">{name}</h3></div>
      <ul class="inbox-list">{rows.map((a) => <Row key={a.key} a={a} follow={() => follow(a.key)} />)}</ul>
    </section>
  );
  return <>{group("Are you coming?", mine)}{group("Which time suits?", asks.filter((a) => a.kind === "times"))}{group("Asked of everyone", asks.filter((a) => a.kind === "poll" || a.kind === "look"))}</>;
}

/** What a row says of it: who asks, what, how many wrote, until when, where and since when. */
export function askWords(a: EveryoneAsk): { by: string; line: string; title: string; where: string; when: string; more: string[] } {
  if (a.kind === "invite") return { by: a.by, line: lineOf(a), title: titleOf(a), where: whereOf(a), when: a.invite.when, more: [a.invite.repeats, a.invite.where].filter((w): w is string => !!w) };
  if (a.kind === "times") return { by: a.by, line: lineOf(a), title: titleOf(a), where: whereOf(a), when: `${a.times.times.length} ${a.times.times.length === 1 ? "time" : "times"} offered`, more: a.times.where ? [a.times.where] : [] };
  const wrote = a.kind === "look" && a.look.people.length ? wroteWords(a.look.people.length) : "", closes = a.until ? closesWords(a.until, Date.now()).replace(/\.$/, "") : "";
  return { by: a.rule ? "A team rule" : a.via ? `${a.by} via ${a.via}` : a.by, line: lineOf(a), title: titleOf(a), where: whereOf(a), when: whenText(a.asked, Date.now()), more: [wrote, closes].filter(Boolean) };
}

function Row({ a, follow }: { a: EveryoneAsk; follow: () => () => void }) {
  const { by, line, title, where, when, more } = askWords(a), invite = a.kind === "invite" || a.kind === "times", facts = invite ? [when, ...more] : [...more, when], meta = [...facts, where], { scope } = a;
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
        {/* When it is comes before the answers: it is what the answer depends on. */}
        {invite && <div class="inbox-meta" title={facts.join(" · ")}>{facts.join(" · ")}</div>}
        {a.kind === "invite" && <Coming a={a} follow={follow} />}
        {a.kind === "times" && <Times a={a} times={a.times.times} follow={follow} />}
        <div class="inbox-foot">
          <div class="inbox-meta" title={meta.join(" · ")}>{(invite ? [away] : [...facts, away]).filter(Boolean).join(" · ")}</div>
          {a.kind === "look" && <div class="inbox-answers"><Button size="sm" label={`Write how it went: ${title}`} onClick={() => void openAsk(a)}>Write…</Button></div>}
        </div>
      </div>
      <div class="inbox-actions">
        <span data-rest="hover"><Button size="sm" kind="ghost" label={`Skip: ${title}`} title={invite ? "Take it out of the inbox. It still asks in Schedule." : "Take it out of the inbox. It stays on Home."} onClick={skip}>Skip</Button></span>
        {a.kind !== "look" && <span data-rest="hover"><Button size="sm" label={`${invite ? "Open in Schedule" : "Open the poll"}: ${title}`} onClick={() => void openAsk(a)}>Open</Button></span>}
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

const COMING = { yes: "Coming", maybe: "Maybe", no: "Can’t" } as const;
/** The answers to an event, as Schedule offers them. */
export function Coming({ a, follow }: { a: EveryoneAsk; follow: () => () => void }) {
  const { sending, stopped } = askState(a.key);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own
    <div class="inbox-picks" role="group" aria-label={`Are you coming to ${titleOf(a)}?`}>
      {ANSWERS.map((answer, i) => (
        <Button key={answer} size="sm" disabled={!!sending} busy={!!sending?.includes(i)} onClick={() => { const then = follow(); void answerComing(a, answer).then((done) => { if (done) then(); }); }}>{COMING[answer]}</Button>
      ))}
      {stopped && <ErrorNote error={stopped} quiet />}
    </div>
  );
}

/** The offered times, to pick those that work. What Schedule calls "If need be" is said there. */
export function Times({ a, times, follow }: { a: EveryoneAsk; times: readonly { start: number; label: string; said?: string | undefined }[]; follow: () => () => void }) {
  const [chosen, choose] = useState<readonly number[]>(() => times.flatMap((x) => (x.said === "yes" ? [x.start] : []))), id = useId(), { sending, stopped } = askState(a.key), busy = !!sending;
  const picked = chosen.filter((s) => times.some((x) => x.start === s));
  const go = async (starts: readonly number[]) => { const then = follow(); if (await answerWhich(a, starts)) then(); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own
    <div class="inbox-picks" role="group" aria-label={`Which time suits you for ${titleOf(a)}?`} aria-describedby={id}>
      {times.map((x) => <Button key={x.start} size="sm" disabled={busy} pressed={chosen.includes(x.start)} onClick={() => choose(chosen.includes(x.start) ? chosen.filter((s) => s !== x.start) : [...chosen, x.start])}>{x.label}</Button>)}
      <p class="inbox-reads" id={id}>Pick every time that works. If {a.by} chooses one of them, you count as coming. The others go as “Can’t”. Everyone in {placeName(a.scope)} sees your answer.</p>
      <Button size="sm" kind="primary" disabled={busy || !picked.length} busy={!!sending?.length} onClick={() => void go(picked)}>Send</Button>
      <Button size="sm" kind="ghost" disabled={busy} busy={sending?.length === 0} onClick={() => void go([])}>None works</Button>
      {stopped && <ErrorNote error={stopped} quiet />}
    </div>
  );
}
