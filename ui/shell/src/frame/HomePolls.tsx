// "Polls" on the home page: a question a teammate asked everybody here, to answer with one press, and what came of one that closed
// (docs/design/collaboration-framework.md, "A poll for everyone"). Nothing is drawn while there is neither.
import { useEffect, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { closesWords, outcomeWords } from "../state/itemQuestionLogic";
import { homesUp, openPolls, sawPolls, shownPolls, waitsForMe } from "../state/pollsStore";
import { useHomeRows } from "./homeMoves";
import { HomeSection } from "./HomeSection";
import { keepHomeFocus } from "./NextThingCard";
import { PollCard, answeredWords, askerWords } from "./PollCard";

const SHOWN = 3;

/** `quiet`: words are held back, because Mini is locked or the person is presenting. */
export function HomePolls({ quiet }: { quiet: boolean }) {
  // The one a person has answered stays as it is for as long as they stay here: it would jump away under the pointer.
  const [front, setFront] = useState<string | null>(null);
  useEffect(() => { homesUp.n++; return () => { homesUp.n = Math.max(0, homesUp.n - 1); }; }, []);
  const it = shownPolls.value;
  useHomeRows("polls", quiet ? null : it?.told.map((c) => c.poll.key) ?? []);
  if (!it || quiet) return null;
  const { scope, told } = it, card = it.open.find((c) => c.poll.key === front) ?? it.open.find((c) => waitsForMe(c, scope));
  const rows = it.open.filter((c) => c !== card).slice(0, SHOWN), all = it.open.length + told.length;
  return (
    <HomeSection title="Polls" name="polls" more={<Button size="sm" kind="ghost" label={all > SHOWN ? `See all ${all} polls` : "See the polls"} onClick={() => openPolls(scope)}>{all > SHOWN ? `See all ${all}` : "See the polls"}</Button>}>
      {card && <div class="poll-home" onClickCapture={() => setFront(card.poll.key)}><PollCard key={card.poll.key} c={card} scope={scope} heading="h4" /></div>}
      {(rows.length > 0 || told.length > 0) && (
        <ul class="home-list">
          {rows.map((c) => (
            <li key={c.poll.key}>
              <button type="button" class="home-row" onClick={() => openPolls(scope, { at: c.poll.key })}>
                <span class="home-row-icon"><Icon name="chat" size={18} /></span>
                <span class="home-row-text">
                  <span class="home-row-title">{c.poll.question.text}</span>
                  <span class="home-row-sub">{waitsForMe(c, scope) ? `${askerWords(c, scope)} asks you` : answeredWords(c.tally.people)}{c.tally.until ? `. ${closesWords(c.tally.until, Date.now())}` : ""}</span>
                </span>
              </button>
            </li>
          ))}
          {told.slice(0, SHOWN).map((c) => (
            <li key={c.poll.key} data-flip-key={c.poll.key} class="poll-told">
              <button type="button" class="home-row" onClick={() => { sawPolls(scope, [c]); openPolls(scope, { at: c.poll.key }); }}>
                <span class="home-row-icon"><Icon name="check" size={18} /></span>
                <span class="home-row-text">
                  <span class="home-row-title">{c.poll.question.text}</span>
                  <span class="home-row-sub">Closed. {outcomeWords(c.poll.question, c.tally)}</span>
                </span>
              </button>
              <Button size="sm" kind="ghost" label={`Got it: ${c.poll.question.text}`} onClick={() => { sawPolls(scope, [c]); keepHomeFocus(); }}>Got it</Button>
            </li>
          ))}
        </ul>
      )}
    </HomeSection>
  );
}
