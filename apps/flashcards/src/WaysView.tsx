// Ways to remember a card of a shared deck: under its answer, and the dialog to leave one.
import { useState } from "preact/hooks";
import { Ask } from "./dialogs";
import { SideField, Words } from "./parts";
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

export function LeaveWay({ card, front, ways, onClose, onLeft }: { card: string; front: string; ways: Ways; onClose: () => void; onLeft: (text: string, before: string) => void }) {
  const all = ways.of(card), mine = all.find((w) => w.by === ways.me)?.text ?? "", others = all.filter((w) => w.by !== ways.me);
  const [text, setText] = useState(mine), [before] = useState(mine);
  return (
    <Ask title="A way to remember it" sub={front} verb={before && !tidyWay(text) ? "Remove" : "Save"} onClose={onClose} act={() => {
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
