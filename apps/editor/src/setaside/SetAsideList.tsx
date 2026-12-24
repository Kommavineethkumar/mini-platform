// Set changes aside, in the Changes view: a line for each thing set aside, with the press that shows it and the one that brings it back.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { asideWords } from "./model";
import type { SetAside } from "./useSetAside";
import "./setaside.css";

/** Lines before "Show more". */
const LINES = 2;

export function SetAsideList({ aside, busy }: { aside: SetAside; busy: boolean }) {
  const [most, setMost] = useState(LINES);
  const { list, branch } = aside;
  if (!list?.length) return null;
  const shown = list.length <= most + 1 ? list : list.slice(0, most), now = Date.now();
  return (
    <section class="sa-list" aria-label="Changes set aside">
      {shown.map((a) => { const words = asideWords(a, branch, now); return (
        <div class="sa-row" key={a.sha}>
          <button type="button" class="sa-what" title={`${words}\nSee the files and their changes`} onClick={() => aside.open({ what: "look", sha: a.sha })}><span>Set aside: </span>{words}</button>
          <Button size="sm" disabled={busy} label={`Bring back ${words}`} onClick={() => void aside.bringBack(a.sha)}>Bring back</Button>
        </div>
      ); })}
      {shown.length < list.length && <Button size="sm" kind="ghost" onClick={() => setMost(most + 10)}>Show {Math.min(10, list.length - most)} more</Button>}
    </section>
  );
}
