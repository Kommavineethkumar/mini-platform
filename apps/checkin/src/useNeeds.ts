// Where the asks that wait for this person show. They come first when Check-ins is opened. One that arrives while the person writes
// in the form goes to the top of What is in the way instead, so nothing moves under their hands, and comes first the next time.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { quoted, type Need } from "./askHelp";
import type { About, Way, Writing } from "./useOpenBlockers";

/** One row. `need` is gone when it was answered or is over while an answer was being written; the words stay until the person closes them. */
export interface NeedRow { key: string; b: About; need?: Need; writing?: Writing; /** Nobody waits for the answer any more. */ over: boolean }
export interface Needs { top: NeedRow[]; below: NeedRow[]; /** Said once when somebody asks. */ heard: string; /** This one shows in the list if it waits again. */ keepBelow(key: string): void; /** Puts one above the form, because the person asked for it. */ raise(key: string): void }

/** `busy`: the person is writing in the form. */
export function useNeeds(way: Way, busy: () => boolean): Needs {
  const place = useRef(new Map<string, "top" | "below">()), [, redraw] = useState(0);
  const rows: NeedRow[] = !way.ready ? [] : way.needs.map(need => ({ key: need.b.key, b: need.b, need, writing: way.answers.get(need.b.key), over: false }));
  if (way.ready) for (const [key, writing] of way.answers) if (!rows.some(r => r.key === key)) {
    const b = way.open.find(x => x.key === key);
    rows.push({ key, b: writing.b, writing, over: !b || !way.asked(b).some(a => a.mine) });
  }
  for (const r of rows) if (!place.current.has(r.key)) place.current.set(r.key, busy() ? "below" : "top");
  const writing = useRef(way.answers);
  writing.current = way.answers;
  useEffect(() => mini.on("visibility", v => {
    if (!v) return;
    for (const key of [...place.current.keys()]) if (!writing.current.has(key)) place.current.delete(key);
    redraw(n => n + 1);
  }), []);
  // A box nobody wrote in goes with what it was for.
  const idle = rows.filter(r => r.over && !r.writing?.text.trim()).map(r => r.key).join(" ");
  useEffect(() => { for (const r of rows) if (idle.split(" ").includes(r.key)) way.write(r.b, null); }, [idle]);

  const last = useRef<Set<string> | null>(null), [heard, setHeard] = useState("");
  useEffect(() => {
    const before = last.current, now = new Map(way.needs.map(n => [`${n.b.key} ${n.at}`, n]));
    last.current = way.ready ? new Set(now.keys()) : null;
    const came = before && way.ready ? [...now].filter(([k]) => !before.has(k)).at(-1)?.[1] : undefined;
    if (came) setHeard(`${came.b.name} needs you: ${quoted(came.b.text)}`);
  }, [way.ready, way.needs]);
  const shown = rows.filter(r => !idle.split(" ").includes(r.key));
  return {
    top: shown.filter(r => place.current.get(r.key) !== "below"), below: shown.filter(r => place.current.get(r.key) === "below"), heard,
    keepBelow: key => { place.current.set(key, "below"); },
    raise: key => { place.current.set(key, "top"); redraw(n => n + 1); },
  };
}
