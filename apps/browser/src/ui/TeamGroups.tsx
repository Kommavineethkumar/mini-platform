// The tab groups the team shares, above the pages on the Team side of Read later: who shared each, how many pages it has, the pages
// themselves when the row is opened up, and one press that opens the set as a tab group here. The rules are in core/teamGroups.ts, the
// changes in ../teamGroups.ts. A page can be picked with its star, and a picked page can be marked as the one the team goes with
// (../teamPicks.ts).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Button, Dialog, Icon, IconButton, useListMotion } from "@mini/kit";
import { sitesWords, type TeamGroupRow } from "../core/teamGroups";
import { teamPageName } from "../core/teamPages";
import { groupPickWords, pickCount, pickedWords } from "../core/teamPicks";
import { useOcclusion } from "../tabActions";
import { askTeamGroup, followed, lookIntoGroups, openTeamGroup, openTeamGroupPage, removeTeamGroupPage, seeTeamGroups, shareGroupRows, stopTeamGroup, teamGroupAdded } from "../teamGroups";
import { teamGroups, teamPicks, teamPlace } from "../teamPages";
import { choosePage, pickPage } from "../teamPicks";
import { Found, SiteTile, placeOf } from "./common";
import { focusFell } from "./focusFell";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

const count = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

/** `rows`: all of them, or those that have the `words` searched for; `only`: the pages found in a group that was not found by its own name. */
export function TeamGroups({ viewerId, heading, rows, only, words }: { viewerId?: string; heading: RefObject<HTMLSpanElement>; rows: readonly TeamGroupRow[]; only?: ReadonlyMap<string, ReadonlySet<string>>; words: readonly string[] }) {
  const all = teamGroups.value, picks = teamPicks.value, { readOnly } = teamPlace.value;
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [stopping, setStopping] = useState<TeamGroupRow | null>(null);
  const [problem, setProblem] = useState("");
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, rows.map((x) => x.id), { ready: true, view: words.join(" ") });
  // Seeing the list is what the line on the new tab page is for. It is kept here, and nobody is told.
  useEffect(() => seeTeamGroups(), [rows]);
  // A row or a page that goes takes the button that was pressed with it.
  const gone = useRef(false);
  useLayoutEffect(() => {
    if (!gone.current) return;
    gone.current = false;
    if (focusFell()) (list.current?.querySelector<HTMLElement>(".lnk") ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);
  const change = async (run: () => Promise<string | null>) => {
    setProblem("");
    gone.current = true;
    const sorry = await run();
    if (sorry) { gone.current = false; setProblem(sorry); }
  };
  // A group found by its pages stands open at those, until it is folded or something else is searched for.
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const asked = words.join(" ");
  useEffect(() => setFolded(new Set()), [asked]);
  // What was added since the person last looked into a group. Looking into it settles that, and the pages keep their mark until it is folded.
  const added = teamGroupAdded.value, marked = useRef(new Map<string, Set<string>>());
  const news = (id: string): ReadonlySet<string> => new Set([...(marked.current.get(id) ?? []), ...(added.find((a) => a.row.id === id)?.pages.map((p) => p.id) ?? [])]);
  useEffect(() => {
    const into = added.filter((a) => open.has(a.row.id) && !only?.has(a.row.id));
    for (const { row } of into) marked.current.set(row.id, new Set(news(row.id)));
    if (into.length) lookIntoGroups(into.map((a) => a.row));
  }, [added, open, only]);
  const fold = (id: string) => (only?.has(id) ? setFolded : setOpen)((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); else if (!only?.has(id)) marked.current.delete(id); return next; });
  const rowKey = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const links = [...(list.current?.querySelectorAll<HTMLElement>(".lnk") ?? [])], at = links.indexOf(e.currentTarget as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    links[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  };
  if (!rows.length) return problem ? <p role="alert">{problem}</p> : null;
  const now = Date.now();
  return (
    <section aria-labelledby="team-groups-title">
      <h2 id="team-groups-title" class="sec-title tp-sec">Tab groups</h2>
      {problem && <p role="alert">{problem}</p>}
      <ul ref={list} class="hist-rows">
        {rows.map((x) => {
          const hits = only?.get(x.id), shown = hits ? !folded.has(x.id) : open.has(x.id), pages = hits ? x.pages.filter((p) => hits.has(p.id)) : x.pages, here = !!followed(x.id), more = shareGroupRows.value.get(x.id), picked = picks[x.id], chosen = picked?.chosen, fresh = news(x.id), left = x.pages.filter((p) => fresh.has(p.id)).length;
          const about = [addedWords(x, now), hits ? `${hits.size} of ${count(x.pages.length)}` : count(x.pages.length), groupPickWords(x, picked), x.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ");
          return (
            <li key={x.id} data-flip-key={x.id} class="tg-item">
              <div class="hist-row rl-row tp-row">
                <span class={`tg-fold${shown ? " open" : ""}`} aria-hidden="true" onClick={() => fold(x.id)}><Icon name="right" size={12} /></span>
                <button type="button" class="lnk" aria-expanded={shown} onKeyDown={rowKey} onClick={() => fold(x.id)} title={sitesWords(x.pages)}>
                  <span class="ti" dir="auto"><Found text={x.name} words={words} /></span>
                  <span class="ho">{left > 0 && <><span class="tg-new">{`${left} new`}</span>{" · "}</>}{about}</span>
                </button>
                <span class="row-acts rl-done"><Button size="sm" label={here ? `Go to the tabs of ${x.name}` : `Open ${x.name} as a tab group`} title={here ? "This group is among your tabs" : "Open as a tab group"} disabled={!x.pages.length} onClick={() => void openTeamGroup(x, viewerId)}>{here ? "Go to tabs" : "Open"}</Button></span>
              </div>
              {shown && (
                <div class="tg-pages">
                  <ul>
                    {pages.map((p) => {
                      const name = teamPageName(p), at = picked?.pages[p.id], n = pickCount(at), isChosen = chosen?.page === p.id;
                      const chosenBy = isChosen ? `Chosen by ${chosen.mine ? "you" : chosen.by.name || "someone"}` : "";
                      return (
                        <li key={p.id} class={isChosen ? "tg-chosen" : undefined}>
                          <button type="button" class="lnk tg-lnk" onKeyDown={rowKey} title={[p.url, p.quote && `“${p.quote}”`, `Shared by ${p.mine ? "you" : p.by.name || "a teammate"}`, chosenBy, pickedWords(at)].filter(Boolean).join("\n")} onClick={() => void openTeamGroupPage(x, p)}>
                            <SiteTile url={p.url} title={name} />
                            <span class="ti" dir="auto"><Found text={name} words={words} />{p.quote && <span class="tg-quote">{`“${p.quote}”`}</span>}</span>
                            {fresh.has(p.id) && <span class="tg-new">New</span>}
                            {isChosen && <span class="tg-mark"><Icon name="check" size={12} />{chosenBy}</span>}
                            <span class="ho">{[pickedWords(at) || (p.mine ? "You" : p.by.name || "A teammate"), placeOf(p.url, name)].filter(Boolean).join(" · ")}</span>
                          </button>
                          {!readOnly && (n > 0 || isChosen) && (
                            <Button size="sm" kind="ghost" label={isChosen ? `Undo choosing ${name}` : `Choose ${name} for the team`} title={isChosen ? undefined : "Mark as the one the team goes with"}
                              onClick={(e) => { if (isChosen && !n) (e.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>(".tg-star")?.focus(); void change(() => choosePage(x.id, isChosen ? null : p.id)); }}>{isChosen ? "Undo" : "Choose"}</Button>
                          )}
                          {!readOnly && <Button size="sm" kind="ghost" class="tg-star" icon="star" pressed={!!at?.mine} label={`Pick ${name}`} title={at?.mine ? "Take back your pick" : "Pick it for the team to see"} onClick={() => void change(() => pickPage(x.id, p.id, !at?.mine))}>{n || ""}</Button>}
                          {p.mine && !readOnly && <IconButton icon="x" size={12} label={`Remove ${name} for everyone`} title="Remove for everyone" onClick={() => void change(() => removeTeamGroupPage(x.id, p.id))} />}
                          {!p.mine && !readOnly && x.pages.some((q) => q.mine) && <span class="tg-gap" aria-hidden="true" />}
                        </li>
                      );
                    })}
                  </ul>
                  <p class="muted">{here ? "Pages teammates add come to your group as sleeping tabs. Pages you open in it stay yours until you share them. A star shows the team your pick." : x.pages.length ? "Opening the group adds these as sleeping tabs, and nobody is told. A star shows the team your pick." : "Nobody has a page in this group now."}</p>
                  {!readOnly && (more || x.mine) && (
                    <div class="tg-acts">
                      {more && <Button size="sm" kind="ghost" icon="plus" onClick={() => askTeamGroup(x.id)}>{more}</Button>}
                      {x.mine && <Button size="sm" kind="ghost" onClick={() => setStopping(x)}>Stop sharing…</Button>}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {stopping && <StopDialog row={stopping} onClose={() => setStopping(null)} onStop={() => { const { id } = stopping; setStopping(null); void change(() => stopTeamGroup(id)); }} />}
    </section>
  );
}

function StopDialog({ row, onClose, onStop }: { row: TeamGroupRow; onClose(): void; onStop(): void }) {
  useOcclusion(true, "team-group-stop");
  return (
    <Dialog alert title={`Stop sharing “${row.name}”?`} width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep sharing</Button><Button kind="danger" onClick={onStop}>Stop sharing</Button></>}>
      <p data-tells>{`${row.pages.length ? `The group and its ${count(row.pages.length)} leave the team’s list.` : "The group leaves the team’s list."} Everyone keeps the tabs they have open.`}</p>
    </Dialog>
  );
}
