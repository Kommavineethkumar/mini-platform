// Who a new task is for, read from its words as they are typed: "Borrow ten tables @Tom". The line under the box says it, before the
// task is added, and a press keeps the words in the title. A name that is only begun offers the people it could be.
import type { RefObject } from "preact";
import { useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import type { Person } from "./core";
import { DueRead, type DueReading } from "./DueRead";
import { readWho, whoCouldBe } from "./lineRead";
import "./dueRead.css";

/** A new task as its words say it: the title without them. */
export interface WordsRead { title: string; due?: string; who?: { id: string; name: string; words: string } }
export interface WordsReading { of: (text: string) => WordsRead | null; keepWho: () => void; reset: () => void }

/** The day and the person in a new task's words, in whichever order they stand. */
export function useNewTaskWords(day: DueReading, people: Person[], meId: string): WordsReading {
  const [kept, setKept] = useState(false);
  return {
    of: (text) => {
      const who = (words: string) => (kept ? null : readWho(words, { people, meId }));
      let found = who(text);
      const due = day.of(found?.title ?? text);
      if (!found && due) found = who(due.title);
      if (!found && !due) return null;
      // The name was read last when it stood before the day.
      const title = found && due && found.title.length < due.title.length ? found.title : due?.title ?? found?.title ?? text;
      return { title, ...(due ? { due: due.due } : {}), ...(found ? { who: { id: found.id, name: found.name, words: found.words } } : {}) };
    },
    keepWho: () => setKept(true),
    reset: () => { setKept(false); day.reset(); },
  };
}

export function NewTaskWords({ text, read, reading, day, people, meId, box, onText }: {
  text: string; read: WordsRead | null; reading: WordsReading; day: DueReading; people: Person[]; meId: string; box: RefObject<HTMLInputElement>; onText: (text: string) => void;
}) {
  return <>
    {(read?.due || read?.who) && <div class="words-read"><DueRead read={read.due ? { title: read.title, due: read.due } : null} onKeep={day.keep} />
    {read.who && <div class="due-read" aria-live="polite">
      <span class="due">{read.who.id === meId ? "For you" : `For ${read.who.name}`}</span>
      <IconButton icon="x" size={12} label={`For nobody yet, keep “${read.who.words}” in the title`} onClick={() => { reading.keepWho(); box.current?.focus(); }} />
    </div>}</div>}
    <WhoCouldBe text={text} people={people} box={box} onText={onText} />
  </>;
}

export function WhoCouldBe({ text, people, box, onText }: { text: string; people: Person[]; box: RefObject<HTMLInputElement>; onText: (text: string) => void }) {
  // Alone on a board there is nobody to choose from.
  const could = people.length > 1 ? whoCouldBe(text, people) : null;
  if (!could) return null;
  return (
    <div class="who-could" role="group" aria-label="Who is it for?">
      {could.people.map((p) => <button type="button" class="btn sm" key={p.id} onClick={() => { onText(`${text.slice(0, could.at)}@${p.name} `); box.current?.focus(); }}>{p.name}</button>)}
    </div>
  );
}
