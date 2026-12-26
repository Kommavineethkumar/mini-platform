// The pages somebody on the team looks for, first on the Team side of Read later: what they asked, and under it the pages teammates gave
// for it. The rules are in core/teamWants.ts, the changes in ../teamWants.ts.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, IconButton, useListMotion } from "@mini/kit";
import { teamPageName } from "../core/teamPages";
import type { TeamFindRow, TeamWantRow } from "../core/teamWants";
import { hostOf, unicodeHost } from "../core/url";
import { useOcclusion } from "../tabActions";
import { askTeamPage, teamPlace, teamRowOfUrl, teamWants } from "../teamPages";
import { removeFind, removeWant, seeTeamWants, teamFindAsk, teamWantAsk } from "../teamWants";
import { Found, SiteTile } from "./common";
import { focusFell } from "./focusFell";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

/** `rows`: all of them, or those that have the `words` searched for. */
export function TeamWants({ heading, onOpen, rows, words }: { heading: RefObject<HTMLSpanElement>; onOpen(url: string): void; rows: readonly TeamWantRow[]; words: readonly string[] }) {
  const now = Date.now(), all = teamWants.value, { readOnly } = teamPlace.value;
  const [dropping, setDropping] = useState<TeamWantRow | null>(null);
  const [problem, setProblem] = useState("");
  /** What was just taken off with its one page, which may be worth a place on the list. */
  const [kept, setKept] = useState<TeamFindRow | null>(null);
  const list = useRef<HTMLUListElement>(null), gone = useRef(false);
  useListMotion(list, rows.map((x) => x.id), { ready: true, view: words.join(" ") });
  // Seeing the list is what the line on the new tab page is for. It is kept here, and nobody is told.
  useEffect(() => seeTeamWants(), [all]);
  // A row that goes takes the button that was pressed with it.
  useLayoutEffect(() => {
    if (!gone.current) return;
    gone.current = false;
    if (focusFell()) (list.current?.querySelector<HTMLElement>("button") ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);
  const change = async (run: () => Promise<string | null>) => {
    setProblem("");
    setKept(null);
    gone.current = true;
    const sorry = await run();
    if (sorry) { gone.current = false; setProblem(sorry); }
    return !sorry;
  };
  const done = async (x: TeamWantRow) => {
    const [only, ...more] = x.finds;
    if (await change(() => removeWant(x)) && only && !more.length && !teamRowOfUrl(only.url)) setKept(only);
  };
  const after = <>
    <div class="rl-said" role="status">{kept && <>{`Taken off. Keep “${teamPageName(kept)}” for the team?`}<Button size="sm" kind="ghost" onClick={() => { askTeamPage(kept); setKept(null); }}>Add to the reading list…</Button></>}</div>
    {problem && <p role="alert">{problem}</p>}
  </>;
  if (!rows.length) return after;
  return (
    <section aria-labelledby="team-wants-title">
      <h2 id="team-wants-title" class="sec-title tp-sec">Looking for a page</h2>
      {after}
      <ul ref={list} class="hist-rows">
        {rows.map((x) => (
          <li key={x.id} data-flip-key={x.id} class="tg-item">
            <div class="hist-row rl-row tp-row tn-row">
              <span class="tn-icon"><Icon name="search" size={14} /></span>
              <div class="lnk">
                <span class="ti" dir="auto"><Found text={x.want} words={words} /></span>
                <span class="ho">{[addedWords(x, now), x.pending ? "Waiting to send" : x.mine && !x.finds.length ? "No answer yet" : ""].filter(Boolean).join(" · ")}</span>
              </div>
              {!readOnly && <span class="row-acts">{x.mine
                ? <IconButton icon="edit" size={13} label={`Edit “${x.want}”`} title="Edit…" onClick={() => { teamWantAsk.value = { words: "", row: x }; }} />
                : <IconButton icon="x" size={13} label={`Take “${x.want}” off for everyone`} title="Take off for everyone…" onClick={() => setDropping(x)} />}</span>}
              {!readOnly && (x.mine
                ? x.finds.length > 0 && <Button size="sm" icon="check" label={`Got it: ${x.want}`} title="Take it off the list" onClick={() => void done(x)}>Got it</Button>
                : <Button size="sm" label={`Share a page for: ${x.want}`} onClick={() => { teamFindAsk.value = { want: x }; }}>I have it…</Button>)}
            </div>
            {x.finds.length > 0 && (
              <ul class="tn-finds" aria-label={`Pages for ${x.want}`}>
                {x.finds.map((f) => (
                  <li key={f.id}>
                    <button type="button" class="tg-lnk" title={f.url} onClick={() => onOpen(f.url)}>
                      <SiteTile url={f.url} title={teamPageName(f)} />
                      <span class="ti" dir="auto"><Found text={teamPageName(f)} words={words} /></span>
                      <span class="ho">{[`From ${f.mine ? "you" : f.by.name || "a teammate"}`, f.title ? unicodeHost(hostOf(f.url)) : "", f.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ")}</span>
                    </button>
                    {f.mine && !readOnly && <IconButton icon="x" size={12} label={`Take back ${teamPageName(f)}`} title="Take back" onClick={() => void change(() => removeFind(f.id))} />}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {dropping && <DropWant row={dropping} onClose={() => setDropping(null)} onDrop={() => { const x = dropping; setDropping(null); void change(() => removeWant(x)); }} />}
    </section>
  );
}

function DropWant({ row, onClose, onDrop }: { row: TeamWantRow; onClose(): void; onDrop(): void }) {
  useOcclusion(true, "team-want-drop");
  return (
    <Dialog alert title="Take this off for everyone?" width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button kind="danger" onClick={onDrop}>Take off</Button></>}>
      <p>{`${row.by.name || "A teammate"} asked for “${row.want}”.${row.finds.length ? " The pages given for it go with it." : ""}`}</p>
    </Dialog>
  );
}
