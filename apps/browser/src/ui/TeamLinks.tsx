// The team's short names for pages, on the Team side of Read later: the name to type, the page it opens and who said so. The rules are
// in core/teamLinks.ts, the changes in ../teamLinks.ts.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, useListMotion } from "@mini/kit";
import { linkWords, type TeamLinkRow } from "../core/teamLinks";
import { oldMark } from "../core/teamOld";
import { teamPageName } from "../core/teamPages";
import { hostOf, unicodeHost } from "../core/url";
import { useOcclusion } from "../tabActions";
import { copyText } from "../clipboard";
import { mini } from "../mini";
import { editTeamLink, removeTeamLink } from "../teamLinks";
import { teamLinks, teamOld, teamPlace } from "../teamPages";
import { Found, SiteTile } from "./common";
import { focusFell } from "./focusFell";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

const copy = async (name: string) => { if (await copyText(name)) mini.ui.toast(`${name} copied`); else mini.ui.toastError("Could not copy the link"); };

/** `rows`: all of them, or those that have the `words` searched for. */
export function TeamLinks({ heading, onOpen, rows, words }: { heading: RefObject<HTMLSpanElement>; onOpen(url: string): void; rows: readonly TeamLinkRow[]; words: readonly string[] }) {
  const now = Date.now(), all = teamLinks.value, { readOnly } = teamPlace.value;
  const [dropping, setDropping] = useState<TeamLinkRow | null>(null);
  const [problem, setProblem] = useState("");
  const list = useRef<HTMLUListElement>(null), gone = useRef(false);
  useListMotion(list, rows.map((x) => x.id), { ready: true, view: words.join(" ") });
  // A row that goes takes the button that was pressed with it.
  useLayoutEffect(() => {
    if (!gone.current) return;
    gone.current = false;
    if (focusFell()) (list.current?.querySelector<HTMLElement>(".lnk") ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);
  const drop = async (row: TeamLinkRow) => {
    setDropping(null);
    setProblem("");
    gone.current = true;
    const sorry = await removeTeamLink(row.id);
    if (sorry) { gone.current = false; setProblem(sorry); }
  };
  if (!rows.length) return problem ? <p role="alert">{problem}</p> : null;
  return (
    <section aria-labelledby="team-links-title">
      <h2 id="team-links-title" class="sec-title tp-sec">Short links</h2>
      {problem && <p role="alert">{problem}</p>}
      <ul ref={list} class="hist-rows">
        {rows.map((x) => {
          const name = linkWords(x.name), page = teamPageName(x);
          return (
            <li key={x.id} data-flip-key={x.id} class="hist-row rl-row tp-row">
              <SiteTile url={x.url} title={page} />
              <button type="button" class="lnk" title={x.url} onClick={() => onOpen(x.url)}>
                <span class="ti" dir="auto"><Found text={name} words={words} /></span>
                <span class="tp-why" dir="auto"><Found text={page} words={words} /></span>
                <span class="ho">{oldMark(teamOld.value, x.url) && <><span class="tp-old">Out of date</span>{" · "}</>}{[addedWords(x, now), unicodeHost(hostOf(x.url)), x.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ")}</span>
              </button>
              <span class="row-acts">
                <IconButton icon="copy" size={13} label={`Copy ${name}`} title="Copy short link" onClick={() => void copy(name)} />
                {!readOnly && (x.mine
                  ? <IconButton icon="edit" size={13} label={`Edit ${name}`} title="Edit short link…" onClick={() => editTeamLink(x)} />
                  : <IconButton icon="x" size={13} label={`Remove ${name} for everyone`} title="Remove for everyone…" onClick={() => setDropping(x)} />)}
              </span>
            </li>
          );
        })}
      </ul>
      {dropping && <DropLink row={dropping} onClose={() => setDropping(null)} onDrop={() => void drop(dropping)} />}
    </section>
  );
}

function DropLink({ row, onClose, onDrop }: { row: TeamLinkRow; onClose(): void; onDrop(): void }) {
  useOcclusion(true, "team-link-drop");
  return (
    <Dialog alert title={`Remove ${linkWords(row.name)} for everyone?`} width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button kind="danger" onClick={onDrop}>Remove</Button></>}>
      <p>{`${row.by.name || "A teammate"} added it for “${teamPageName(row)}”. Typing it won’t open the page any more. The page itself stays.`}</p>
    </Dialog>
  );
}
