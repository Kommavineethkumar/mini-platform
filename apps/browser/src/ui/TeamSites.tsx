// The team's notes on sites, under the pages on the Team side of Read later: the site, what is written about it, who wrote it and until
// when it stands. The rules are in core/teamSites.ts, the changes in ../teamSites.ts.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, useListMotion } from "@mini/kit";
import { siteName, untilWords, type TeamSiteRow } from "../core/teamSites";
import { useOcclusion } from "../tabActions";
import { teamPlace, teamSites } from "../teamPages";
import { editSiteNote, removeSiteNote } from "../teamSites";
import { Found, SiteTile } from "./common";
import { focusFell } from "./focusFell";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

/** `rows`: those that still stand, or of them those that have the `words` searched for. */
export function TeamSites({ heading, onOpen, rows, words }: { heading: RefObject<HTMLSpanElement>; onOpen(url: string): void; rows: readonly TeamSiteRow[]; words: readonly string[] }) {
  const now = Date.now(), all = teamSites.value, { readOnly } = teamPlace.value;
  const [dropping, setDropping] = useState<TeamSiteRow | null>(null);
  const [problem, setProblem] = useState("");
  const list = useRef<HTMLUListElement>(null), gone = useRef(false);
  useListMotion(list, rows.map((x) => x.id), { ready: true, view: words.join(" ") });
  // A row that goes takes the button that was pressed with it.
  useLayoutEffect(() => {
    if (!gone.current) return;
    gone.current = false;
    if (focusFell()) (list.current?.querySelector<HTMLElement>(".lnk") ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);
  const drop = async (row: TeamSiteRow) => {
    setDropping(null);
    setProblem("");
    gone.current = true;
    const sorry = await removeSiteNote(row.id);
    if (sorry) { gone.current = false; setProblem(sorry); }
  };
  if (!rows.length) return problem ? <p role="alert">{problem}</p> : null;
  return (
    <section aria-labelledby="team-sites-title">
      <h2 id="team-sites-title" class="sec-title tp-sec">Notes on sites</h2>
      {problem && <p role="alert">{problem}</p>}
      <ul ref={list} class="hist-rows">
        {rows.map((x) => {
          const name = siteName(x.site);
          return (
            <li key={x.id} data-flip-key={x.id} class="hist-row rl-row tp-row">
              <SiteTile url={x.site} title={name} />
              <button type="button" class="lnk" title={`Open ${name}`} onClick={() => onOpen(`${x.site}/`)}>
                <span class="ti"><Found text={name} words={words} /></span>
                <span class="tp-why ts-text" dir="auto"><Found text={x.text} words={words} /></span>
                <span class="ho">{[addedWords(x, now), untilWords(x.until, now), x.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ")}</span>
              </button>
              {!readOnly && <span class="row-acts">{x.mine
                ? <IconButton icon="edit" size={13} label={`Edit the note on ${name}`} title="Edit note" onClick={() => editSiteNote(x)} />
                : <IconButton icon="x" size={13} label={`Remove the note on ${name} for everyone`} title="Remove for everyone…" onClick={() => setDropping(x)} />}</span>}
            </li>
          );
        })}
      </ul>
      {dropping && <DropNote row={dropping} onClose={() => setDropping(null)} onDrop={() => void drop(dropping)} />}
    </section>
  );
}

function DropNote({ row, onClose, onDrop }: { row: TeamSiteRow; onClose(): void; onDrop(): void }) {
  useOcclusion(true, "team-site-drop");
  return (
    <Dialog alert title="Remove this note for everyone?" width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button kind="danger" onClick={onDrop}>Remove</Button></>}>
      <p data-tells>{`${row.by.name || "A teammate"} wrote it about ${siteName(row.site)}. Teammates who open the site won’t see it any more.`}</p>
    </Dialog>
  );
}
