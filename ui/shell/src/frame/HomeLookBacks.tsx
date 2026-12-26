// "Look back" on the home page: a teammate asks how a piece of work went, how many have written, and what came of one that closed
// (docs/design/collaboration-framework.md, "A look back"). Nothing is drawn while there is neither.
import { Button, Icon } from "@mini/kit";
import { closesWords } from "../state/itemQuestionLogic";
import { openLooks, sawLooks, shownLooks, waitsForWords } from "../state/lookBackStore";
import { useHomeRows } from "./homeMoves";
import { HomeSection } from "./HomeSection";
import { cameWords, starterWords, wroteWords } from "./lookBackWords";
import { keepHomeFocus } from "./NextThingCard";
import "./lookBack.css";

const SHOWN = 3;

/** `quiet`: words are held back, because Mini is locked or the person is presenting. */
export function HomeLookBacks({ quiet }: { quiet: boolean }) {
  const it = shownLooks.value;
  useHomeRows("looks", quiet ? null : it?.told.map((l) => l.look.key) ?? []);
  if (!it || quiet) return null;
  const { scope, open, told } = it, me = scope.self?.id;
  return (
    <HomeSection title="Look back" name="looks" more={<Button size="sm" kind="ghost" label="See the look backs" onClick={() => openLooks(scope)}>See all</Button>}>
      <ul class="home-list">
        {open.map((l) => {
          const waits = waitsForWords(l, scope);
          return (
            <li key={l.look.key}>
              <button type="button" class="home-row" onClick={() => openLooks(scope, { at: l.look.id, write: waits && !l.people.length })}>
                <span class="home-row-icon"><Icon name="history" size={18} /></span>
                <span class="home-row-text">
                  <span class="home-row-title">{l.look.about}</span>
                  <span class="home-row-sub">{waits ? (l.look.by === me ? "Write how it went for you" : `${starterWords(l, scope)} asks how it went`) : wroteWords(l.people.length)}{l.look.until ? `. ${closesWords(l.look.until, Date.now())}` : ""}</span>
                </span>
              </button>
            </li>
          );
        })}
        {told.slice(0, SHOWN).map((l) => (
          <li key={l.look.key} data-flip-key={l.look.key} class="look-told">
            <button type="button" class="home-row" onClick={() => openLooks(scope, { at: l.look.id })}>
              <span class="home-row-icon"><Icon name="check" size={18} /></span>
              <span class="home-row-text">
                <span class="home-row-title">{l.look.about}</span>
                <span class="home-row-sub">Closed. {l.notes.length ? cameWords(l) : "Nobody wrote"}</span>
              </span>
            </button>
            <Button size="sm" kind="ghost" label={`Got it: ${l.look.about}`} onClick={() => { sawLooks(scope, [l]); keepHomeFocus(); }}>Got it</Button>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
