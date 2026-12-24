// Ways to remember a card of a shared deck: under its answer, and the dialog to leave one.
import { Button } from "@mini/kit";
import { useState } from "preact/hooks";
import { Ask } from "./dialogs";
import { SideField, Words } from "./parts";
import type { Seen } from "./round";
import type { Ways } from "./useWays";
import { tidyWay, type Way, WAY_MAX } from "./ways";

/** As many as are read at a glance. The dialog has them all. */
const SHOWN = 3;

export function WayList({ ways, me, max = SHOWN }: { ways: readonly Way[]; me: string; max?: number }) {
  if (!ways.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="ways" aria-label="Ways to remember it">
      {ways.slice(0, max).map((w) => <li key={w.by}><Words>{w.text}</Words> <span class="muted by"><Words>{w.by === me ? "You" : w.who}</Words></span></li>)}
      {ways.length > max && <li class="muted">{`And ${ways.length - max} more.`}</li>}
    </ul>
  );
}

/** Cards after a live round: what people left to remember each by, and the place to leave one. `ask`: also where nobody has yet.
 *  `had`: how many had it. */
export function WayCards({ label, cards, ways, ask, had, onLeave }: { label: string; cards: readonly Seen[]; ways: Ways | undefined; ask?: boolean; had?: (card: Seen) => string; onLeave: (card: Seen) => void }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="pairs" aria-label={label}>
      {cards.map((c) => {
        const left = c.card && ways ? ways.of(c.card) : [], own = left.some((w) => w.by === ways?.me);
        const word = own ? "Change yours" : "Add yours";
        return (
          <li key={c.front}>
            <Words lines>{c.front}</Words><Words lines class="muted">{c.back}</Words>
            {c.card && ways?.mayWrite && (ask || left.length > 0) && <Button kind="ghost" size="sm" label={`${word} to remember ${c.front}`} onClick={() => onLeave(c)}>{word}</Button>}
            {had?.(c) && <span class="muted had">{had(c)}</span>}
            <WayList ways={left} me={ways?.me ?? ""} />
          </li>
        );
      })}
    </ul>
  );
}

export function LeaveWay({ card, front, ways, onClose, onLeft }: { card: string; front: string; ways: Ways; onClose: () => void; onLeft: (text: string, before: string) => void }) {
  const all = ways.of(card), mine = all.find((w) => w.by === ways.me)?.text ?? "", others = all.filter((w) => w.by !== ways.me);
  const [text, setText] = useState(mine), [before] = useState(mine);
  return (
    <Ask title="A way to remember it" sub={front} verb={before && !tidyWay(text) ? "Remove" : "Save"} typed={[text]} onClose={onClose} act={() => {
      const next = tidyWay(text);
      if (!next && !before) return "Write a way to remember it.";
      if (next.length > WAY_MAX) return `Keep it to ${WAY_MAX} characters.`;
      return (next === before ? Promise.resolve() : ways.leave(card, next)).then(() => onLeft(next, before));
    }}>
      {(submit, wrong) => (
        <>
          <WayList ways={others} me={ways.me} max={others.length} />
          <SideField label="Yours" {...wrong} value={text} onInput={(v) => setText(v.slice(0, WAY_MAX))} rows={3} placeholder="A picture, a rhyme, where the word comes from" onEnter={submit} />
          <p class="muted">{`Everyone in ${ways.place} who has this deck sees it with the answer, and your name.`}</p>
        </>
      )}
    </Ask>
  );
}
