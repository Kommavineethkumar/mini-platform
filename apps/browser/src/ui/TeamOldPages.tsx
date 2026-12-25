// The pages the team says are out of date, on the Team side of Read later: the old page, what is wrong with it, and the one to use
// instead. The rules are in core/teamOld.ts, the changes in ../teamOld.ts.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, useListMotion } from "@mini/kit";
import type { TeamOldRow } from "../core/teamOld";
import { teamPageName } from "../core/teamPages";
import { useOcclusion } from "../tabActions";
import { askOldPage, newerOf, openNewer, removeOldPage } from "../teamOld";
import { teamOld, teamPlace } from "../teamPages";
import { Found, SiteTile, placeOf } from "./common";
import { focusFell } from "./focusFell";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

/** `rows`: all of them, or those that have the `words` searched for. */
export function TeamOldPages({ heading, onOpen, rows, words }: { heading: RefObject<HTMLSpanElement>; onOpen(url: string): void; rows: readonly TeamOldRow[]; words: readonly string[] }) {
  const now = Date.now(), all = teamOld.value, { readOnly } = teamPlace.value;
  const [dropping, setDropping] = useState<TeamOldRow | null>(null);
  const [problem, setProblem] = useState("");
  const list = useRef<HTMLUListElement>(null), gone = useRef(false);
  useListMotion(list, rows.map((x) => x.id), { ready: true, view: words.join(" ") });
  // A row that goes takes the button that was pressed with it.
  useLayoutEffect(() => {
    if (!gone.current) return;
    gone.current = false;
    if (focusFell()) (list.current?.querySelector<HTMLElement>(".lnk") ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);
  const drop = async (row: TeamOldRow) => {
    setDropping(null);
    setProblem("");
    gone.current = true;
    const sorry = await removeOldPage(row.id);
    if (sorry) { gone.current = false; setProblem(sorry); }
  };
  if (!rows.length) return problem ? <p role="alert">{problem}</p> : null;
  return (
    <section aria-labelledby="team-old-title">
      <h2 id="team-old-title" class="sec-title tp-sec">Out of date</h2>
      {problem && <p role="alert">{problem}</p>}
      <ul ref={list} class="hist-rows">
        {rows.map((x) => {
          const name = teamPageName(x), to = newerOf(x);
          return (
            <li key={x.id} data-flip-key={x.id} class="hist-row rl-row tp-row">
              <SiteTile url={x.url} title={name} />
              <button type="button" class="lnk" title={x.url} onClick={() => onOpen(x.url)}>
                <span class="ti" dir="auto"><Found text={name} words={words} /></span>
                {x.why && <span class="tp-why" dir="auto"><Found text={x.why} words={words} /></span>}
                {to && <span class="tp-why" dir="auto">{"Use “"}<Found text={teamPageName(to)} words={words} />{"” instead"}</span>}
                <span class="ho">{[addedWords(x, now), placeOf(x.url, name), x.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ")}</span>
              </button>
              {to && <span class="row-acts rl-done"><Button size="sm" label={`Open ${teamPageName(to)}, to use instead of ${name}`} title={to.url} onClick={() => void openNewer(x)}>Open newer</Button></span>}
              {!readOnly && <span class="row-acts">{x.mine
                ? <IconButton icon="edit" size={13} label={`Edit what you said about ${name}`} title="Edit…" onClick={() => askOldPage(x)} />
                : <IconButton icon="x" size={13} label={`${name} is up to date`} title="It’s up to date…" onClick={() => setDropping(x)} />}</span>}
            </li>
          );
        })}
      </ul>
      {dropping && <DropOld row={dropping} onClose={() => setDropping(null)} onDrop={() => void drop(dropping)} />}
    </section>
  );
}

function DropOld({ row, onClose, onDrop }: { row: TeamOldRow; onClose(): void; onDrop(): void }) {
  useOcclusion(true, "team-old-drop");
  return (
    <Dialog alert title="Is this page up to date?" width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={onDrop}>It’s up to date</Button></>}>
      <p data-tells>{`${row.by.name || "A teammate"} said “${teamPageName(row)}” is out of date. Teammates who open it won’t be told any more.`}</p>
    </Dialog>
  );
}
