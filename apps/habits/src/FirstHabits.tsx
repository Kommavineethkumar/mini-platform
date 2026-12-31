// The first habits: a few common ones to tick at once, and one line for a person's own. They stand in the rows of the list they
// go to, so the first tick is already the real thing. They stay while Habits is open, and never come back to a list with habits.
import { Button, Field, Icon, LinkButton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type HabitView, STARTERS } from "./core";
import type { Details } from "./edits";
import { moveRows } from "@mini/kit/src/rowStops";
import { oftenOf, readLine } from "./typed";

/** How long the person pauses before the reading is said aloud. */
const SAY_MS = 700;

/** `done`: the person says they did it today. Answers whether it was added. */
export type OnStart = (details: Details & { name: string }, done: boolean) => Promise<boolean>;

/** The keyboard goes to the line for a habit of one's own: on a tick, the first space typed would say something was done. */
export const focusStart = (root: HTMLElement | null): void => root?.querySelector<HTMLElement>(".start-line input")?.focus();

export function StartRows({ taken, first, onStart, onMore }: { taken: readonly HabitView[]; first: boolean; onStart: OnStart; /** The whole form, with what was typed so far. */ onMore: (from?: Details) => void }) {
  const [text, setText] = useState(""), read = readLine(text);
  // What the line is read as stands under it, and is heard there too.
  const sentence = read ? `${read.name}, ${oftenOf(read)}` : "", [said, setSaid] = useState("");
  useEffect(() => { const t = setTimeout(() => setSaid(sentence), sentence ? SAY_MS : 0); return () => clearTimeout(t); }, [sentence]);
  const left = STARTERS.filter((s) => !taken.some((h) => h.name.toLowerCase() === s.toLowerCase()));
  const add = async () => { if (read && (await onStart(read, false))) setText(""); };
  return (
    <section class="start" aria-label={first ? "Habits to start with" : "More to start with"}>
      {!first && <h2 class="start-head">Add one more</h2>}
      {left.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul class="rows mini-home-list" role="list" onKeyDown={moveRows}>
          {left.map((name) => (
            <li key={name} class="habit">
              <span class="start-name">{name}</span>
              <span data-col="add"><Button size="sm" kind="ghost" icon="plus" label={`Add ${name}`} onClick={() => void onStart({ name }, false)}>Add</Button></span>
              <button type="button" class="tick" data-col="tick" aria-label={`${name}: I did it today`} title="I did it today" onClick={() => void onStart({ name }, true)}><span class="tick-mark"><Icon name="check" size={18} stroke={2} /></span></button>
            </li>
          ))}
        </ul>
      )}
      <div class="start-own">
        <div class="start-line"><Field ariaLabel="A habit of your own" placeholder="Your own, such as Piano twice a week" value={text} onInput={setText} onEnter={() => void add()} /><Button disabled={!read} onClick={() => void add()}>Add</Button></div>
        <p class="sr-only" role="status">{said}</p>
        <p class="muted">{read ? `${read.name} · ${oftenOf(read)}. ` : ""}<LinkButton onClick={() => { onMore(read ?? undefined); setText(""); }}>{read ? "Change that" : "Choose days, an amount or a start date"}</LinkButton></p>
      </div>
    </section>
  );
}
