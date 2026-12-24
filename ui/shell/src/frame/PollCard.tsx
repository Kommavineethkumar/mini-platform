// One poll with its answers, on Home (HomePolls.tsx) and in the list (PollsDialog.tsx): press an answer, or read what others picked.
import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { ErrorNote, agoInline } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import type { Counted } from "@mini/types/teamPolls";
import { RULE_VIA } from "@mini/types/teamRules";
import { needNames, peopleKnown } from "../state/askedRoom";
import { closesWords, myPicks, outcomeWords, pressed } from "../state/itemQuestionLogic";
import { answerPoll, mayAnswer } from "../state/pollsStore";
import { placeName } from "../state/starters";
import { Answers, useEnd } from "./QuestionAnswers";
import "./polls.css";

/** "3 people answered" */
export const answeredWords = (people: number): string => (people ? `${people} ${people === 1 ? "person" : "people"} answered` : "No answers yet");
/** Who asked, and through which agent. */
export const askerWords = (c: Counted, scope: CollabScope): string => `${c.poll.by === scope.self?.id ? "You" : c.poll.byName}${c.poll.via ? ` via ${c.poll.via === RULE_VIA ? "a team rule" : c.poll.via}` : ""}`;

export function PollCard({ c, scope, heading: H = "h3", children }: { c: Counted; scope: CollabScope; heading?: "h3" | "h4"; children?: ComponentChildren }) {
  const [failed, setFailed] = useState<string | null>(null);
  const { poll, tally } = c, me = scope.self?.id, can = mayAnswer(scope) && tally.open, mine = myPicks(tally, me), names = peopleKnown(scope);
  useEnd(tally.open ? tally.until : undefined);
  const who = tally.picked.flat().join(" ");
  useEffect(() => { if (who) needNames(scope, who.split(" ")); }, [scope.key, who]);
  const press = async (n: number) => {
    setFailed(null);
    const why = await answerPoll(scope, poll, pressed(poll.question, mine, n));
    if (why) setFailed(`Not changed. ${why}`);
  };
  const id = `poll-${poll.id}`;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own, and this holds more than controls
    <div class="poll" role="group" aria-labelledby={id} data-poll={poll.key}>
      <H id={id} class="poll-q" tabIndex={-1}>{poll.question.text}</H>
      <p class="poll-line">{askerWords(c, scope)} asked {agoInline(poll.asked)}{tally.open && tally.until ? `. ${closesWords(tally.until, Date.now())}` : ""}</p>
      <Answers q={poll.question} tally={tally} me={me} nameOf={(a) => names.get(a.slice(5)) ?? "A teammate"} can={can} known onPress={(i) => void press(i)} />
      <p class="poll-line">{!tally.open ? outcomeWords(poll.question, tally)
        : can && !mine.length ? `${poll.question.several ? "Pick one or several." : "Pick one."} Everyone in ${placeName(scope)} sees who picked what.`
          : `${answeredWords(tally.people)}.${can ? "" : " Only people who can make changes here can answer."}`}</p>
      {failed && <ErrorNote error={failed} />}
      {children}
    </div>
  );
}
