// What other apps sent and the person has not looked at yet. Each thing opens by itself when nothing is in its way: text in
// the Add box, a file in the look before an import. An import being looked over is finished first, and text never replaces
// what was typed: the Add page asks (Arrived.tsx).
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { HANDED_TEXT, type Handed, readHanded } from "../core/handed";
import type { ListRead } from "../core/list";
import type { FileRead } from "../types";
import { type Adding, hasTyped, NOTHING_TYPED } from "./AddSomeone";
import { Arrived } from "./Arrived";

type Waiting = Exclude<Handed, { kind: "no" }>;
/** More than this at once is not a person sending things. */
const MOST_WAITING = 5;

export interface ArrivalsHost {
  /** The contacts are read and the place the person left is back. */
  ready: boolean;
  /** The Add page is in sight. */
  onAdd: boolean;
  /** Something is on screen that opening another page would lose. */
  held: boolean;
  today: string;
  adding: Adding; setAdding: (a: Adding) => void;
  openAdd: () => void; openFile: (fileName: string, read: FileRead) => void;
  /** Several people in a text: `kept` is for when they are in People. */
  openList: (list: ListRead, kept: () => void) => void;
  warn: (text: string) => void; startedOver: (undo: () => void) => void;
}

export function useArrivals(host: ArrivalsHost): { arrive: (intent: unknown, data: unknown) => void; /** For the Add page. */ note: ComponentChildren; /** Changes when the box starts over with new text, so nothing said about the old text stays. */ box: number } {
  const { ready, onAdd, held, adding, setAdding } = host;
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [box, setBox] = useState(0);
  /** The last one the person has been shown, so they are not brought back to it over and over. */
  const asked = useRef<Waiting | null>(null);
  const count = useRef(0);
  count.current = waiting.length;

  const arrive = (intent: unknown, data: unknown) => {
    const got = readHanded(intent, data, host.today);
    if (!got) return;
    if (got.kind === "no") { host.warn(got.why); return; }
    asked.current = null;
    if (count.current >= MOST_WAITING) host.warn("A lot was sent already. Answer that first, then send this again.");
    setWaiting((was) => (was.length >= MOST_WAITING || (got.kind === "text" && was.some((w) => w.kind === "text" && w.text === got.text)) ? [...was] : [...was, got]));
  };
  const done = (one: Waiting) => setWaiting((was) => was.filter((w) => w !== one));
  const startWith = (text: string) => { setAdding({ ...NOTHING_TYPED, text }); setBox((n) => n + 1); };

  useEffect(() => {
    const next = waiting[0], last = waiting[waiting.length - 1] ?? null;
    if (!next || !ready || held) return;
    if (next.kind === "file") { done(next); host.openFile(next.name, next.read); return; }
    const typed = hasTyped(adding), again = adding.text.trim() === next.text;
    if (again || (!typed && !(onAdd && asked.current === last))) {
      done(next);
      if (!again) startWith(next.text);
      if (!onAdd) host.openAdd();
      return;
    }
    // The page asks what to do with it. It comes up once for each that arrives; after that it waits there.
    if (asked.current !== last && !onAdd) host.openAdd();
    asked.current = last;
  }, [waiting, ready, held, onAdd, adding]);

  const next = waiting[0];
  const joined = next?.kind === "text" ? `${adding.text.trimEnd()}\n${next.text}`.trimStart() : "";
  const note = next?.kind === "text" ? (
    <Arrived text={next.text} today={host.today} more={waiting.length - 1} onList={(list) => host.openList(list, () => done(next))} onLeave={() => done(next)}
      onJoin={adding.form || joined.length > HANDED_TEXT ? undefined : () => { setAdding({ ...adding, text: joined }); done(next); }}
      onReplace={() => { done(next); startWith(next.text); if (hasTyped(adding)) host.startedOver(() => setAdding(adding)); }} />
  ) : null;
  return { arrive, note, box };
}
