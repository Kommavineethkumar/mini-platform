// The one list after "@" in a comment: people to ask first (asks.ts), then the board's bots (BoardBotsBar.tsx), each kind under its
// own name when both are there. Below it, what the text will do: who is told, before the button that tells them. And on a thread,
// where its ask stands, with "I am on it" for the one who was asked.
import { Button, Icon, LinkButton } from "@mini/kit";
import { askState, askWords, insertName, suggestPeople, type Askable } from "./asks";
import { tagChoices } from "./BoardBotsBar";
import { botLabel, tagQuery, type BoardBot } from "./boardBots";
import type { ThreadView } from "./feedback";
import type { Asks } from "./useAsks";
import "./asks.css";

export interface Choice { key: string; label: string; bot: boolean; hint?: string }
type At = { start: number; query: string };

/** Who and what the "@word" before the caret can be, or null when none is being typed or nothing fits it. */
export function whoChoices(bots: readonly BoardBot[] | undefined, people: Asks["people"] | undefined, text: string, caret: number): { at: At; list: Choice[] } | null {
  const at = tagQuery(text, caret);
  if (!at) return null;
  const list = [
    ...(Array.isArray(people) ? suggestPeople(people as readonly Askable[], at.query) : []).map(({ person, label }): Choice => ({
      key: `person:${person.id}`, label, bot: false, ...(label !== person.name ? { hint: person.name } : {}),
    })),
    ...(tagChoices(bots, text, caret)?.bots ?? []).map((b): Choice => ({ key: b.key, label: botLabel(b), bot: true })),
  ];
  return list.length ? { at, list } : null;
}
export const insertChoice = (text: string, at: At, c: Choice) => insertName(text, at, c.label);

export function WhoList({ list, active, onPick }: { list: readonly Choice[]; active: number; onPick(c: Choice): void }) {
  const groups = [{ name: "People", bot: false }, { name: "Bots", bot: true }].flatMap((g) => { const of = list.filter((c) => c.bot === g.bot); return of.length ? [{ ...g, of }] : []; });
  return (
    <div class="fb-taglist">
      {groups.map((g) => (
        <div key={g.name}>
          {groups.length > 1 && <p class="fb-tag-kind" aria-hidden="true">{g.name}</p>}
          <ul aria-label={g.bot ? "Bots to tag" : "People to ask"}>
            {g.of.map((c) => (
              <li key={c.key}>
                <button type="button" class="fb-tag" tabIndex={-1} aria-current={list[active]?.key === c.key ? "true" : undefined}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(c)}><Icon name={c.bot ? "agent" : "user"} size={13} /><span class="ell">@{c.label}{c.hint && <span class="fb-tag-hint">, {c.hint}</span>}</span></button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** What a composer knows of the ask in its text. `hold`: sending now could leave out someone it names, or tell nobody. */
export function askIn(asks: Asks | null | undefined, text: string): { who: Askable; others: Askable[] } | null | "reading" {
  if (!asks || !/(^|\s)@\S/.test(text)) return null;
  return asks.people === "loading" ? "reading" : asks.find(text);
}

/** Who will be told, before the press. */
export function AskNote({ asks, ask, text }: { asks: Asks; ask: ReturnType<typeof askIn>; text: string }) {
  const typed = /(^|\s)@/.test(text);
  if (ask && ask !== "reading") {
    const name = ask.who.person.name;
    return <p class="fb-ask-note" role="status">{!asks.online ? `You are offline, so ${name} cannot be asked now. Your words stay here.`
      : asks.canTell ? `${name} will get a notice with this board's name and your words.`
        : `${name} will see this in Comments. A notice cannot be sent right now, because the board's chat is not open.`}
      {asks.online && ask.others.length > 0 && ` Only one person is asked at a time, so ${ask.others.map((o) => o.person.name).join(" and ")} will not be told.`}</p>;
  }
  if (!typed) return null;
  if (asks.people === "loading") return <p class="fb-ask-note" role="status">Finding the people here…</p>;
  if (asks.people === "failed") return <p class="fb-ask-note" role="status">The people here could not be read, so nobody will be told. <LinkButton size="inline" onClick={asks.load}>Try again</LinkButton></p>;
  if (asks.people && !asks.people.length) return <p class="fb-ask-note" role="status">Nobody else here can answer comments yet.</p>;
  return null;
}

/** Where a thread's ask stands. */
export function AskLine({ asks, view, readOnly }: { asks: Asks; view: ThreadView; readOnly: boolean }) {
  const state = askState(view), ask = view.value.ask, me = asks.me;
  if (!state || !ask) return null;
  const mine = ask.to.id === me, told = asks.told(view), name = ask.to.name;
  return (
    <div class="fb-ask" data-state={state} data-mine={mine && state !== "answered" ? "" : undefined}>
      <Icon name={state === "answered" ? "check" : state === "on" ? "user" : "clock"} size={13} />
      <span role="status">{askWords(ask, state, me)}{told === "queued" ? `. ${name} is told when you are back online` : told === "not" ? `. ${name} has not been told yet` : ""}</span>
      {state === "answered" && view.inbox && <span class="fb-ask-said" title={view.inbox.text}>“{view.inbox.text}”</span>}
      {mine && state === "waiting" && !readOnly && <Button size="sm" disabled={!asks.online || view.pending === true} onClick={() => void asks.onIt(view)}>I am on it</Button>}
      {told === "not" && !readOnly && <Button size="sm" disabled={!asks.canTell || !asks.online} onClick={() => void asks.tell(view)}>Tell {name}</Button>}
    </div>
  );
}
