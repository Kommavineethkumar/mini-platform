// The pages the team watches together, on the Team side of Read later: what each one said last, who is told, and which computer looked
// when. The rules are in core/teamWatches.ts, the changes in ../teamWatches.ts.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, MenuItem, useListMotion } from "@mini/kit";
import { teamPageName } from "../core/teamPages";
import { changeWords, standingWords, toldWords, type TeamWatchRow } from "../core/teamWatches";
import { mini } from "../mini";
import { openTask } from "../pagecheck/task";
import { useOcclusion } from "../tabActions";
import { teamPlace } from "../teamPages";
import { checkTeamWatch, editTeamWatch, followTeamWatch, removeTeamWatch, teamWatches } from "../teamWatches";
import { Found, Popup, SiteTile, anchorBelow } from "./common";
import { focusFell } from "./focusFell";
import { ROW_MENU_WIDTH, copyAddress } from "./Pages";
import "./TeamPages.css";

/** `rows`: all of them, or those that have the `words` searched for. */
export function TeamWatches({ heading, onOpen, rows, words }: { heading: RefObject<HTMLSpanElement>; onOpen(url: string): void; rows: readonly TeamWatchRow[]; words: readonly string[] }) {
  const all = teamWatches.value, { readOnly } = teamPlace.value, now = Date.now();
  const me = mini.collab?.scope().self?.id;
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; opener: HTMLElement } | null>(null);
  const [dropping, setDropping] = useState<TeamWatchRow | null>(null);
  const [checking, setChecking] = useState("");
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState("");
  // "5 min ago" moves on while the list is open.
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(t); }, []);
  const list = useRef<HTMLUListElement>(null), gone = useRef(false);
  useListMotion(list, rows.map((x) => x.id), { ready: true, view: words.join(" ") });
  useLayoutEffect(() => {
    if (!gone.current) return;
    gone.current = false;
    if (focusFell()) (list.current?.querySelector<HTMLElement>(".lnk") ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);
  const closeMenu = () => { const opener = menu?.opener; setMenu(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  const act = async (run: () => Promise<string | null>) => { setProblem(""); setSaid(""); const sorry = await run(); if (sorry) { gone.current = false; setProblem(sorry); } };
  const drop = (row: TeamWatchRow) => { setDropping(null); gone.current = true; void act(() => removeTeamWatch(row.id)); };
  const check = async (row: TeamWatchRow) => { setProblem(""); setSaid(""); setChecking(row.id); const answer = await checkTeamWatch(row); setChecking(""); setSaid(`${teamPageName(row)}: ${answer}`); };
  const at = menu ? all.find((x) => x.id === menu.id) : undefined;
  if (!rows.length) return problem ? <p role="alert">{problem}</p> : null;
  return (
    <section aria-labelledby="team-watches-title">
      <h2 id="team-watches-title" class="sec-title tp-sec">Watched pages</h2>
      <div class="rl-said" role="status">{said}</div>
      {problem && <p role="alert">{problem}</p>}
      <ul ref={list} class="hist-rows">
        {rows.map((x) => {
          const name = teamPageName(x), last = x.state?.changes?.[0], task = x.task && last && x.task.n === last.n ? x.task : undefined;
          // What is wrong is said whole; the rest of the line may be cut in a narrow window.
          const standing = standingWords(x, me, now), wrong = !!x.state?.run?.problem;
          return (
            <li key={x.id} data-flip-key={x.id} class="hist-row rl-row tp-row">
              <SiteTile url={x.url} title={name} />
              <button type="button" class="lnk" title={x.url} onClick={() => onOpen(x.url)}>
                <span class="ti" dir="auto"><Found text={name} words={words} /></span>
                {last && <span class="tp-why" dir="auto">{changeWords(last, now)}{last.now && <>{": "}<Found text={last.now} words={words} /></>}</span>}
                {wrong && <span class="tp-why">{standing}</span>}
                <span class="ho">{[checking === x.id ? "Checking…" : wrong ? "" : standing, toldWords(x), x.ask ?? "", task?.state === "unsure" ? "Look on the Board: the task may not be there" : "", x.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ")}</span>
              </button>
              <span class="row-acts">
                <IconButton icon="more" label={`More for ${name}`} size={13} haspopup="menu" expanded={menu?.id === x.id}
                  onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu(menu?.id === x.id ? null : { id: x.id, ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} />
              </span>
              {!readOnly && !x.told && <span class="row-acts rl-done"><Button size="sm" kind="ghost" icon="bell" label={`Tell me too when ${name} changes`} title="Tell me too" onClick={() => void act(() => followTeamWatch(x.id, true))}><span class="rl-word">Tell me too</span></Button></span>}
            </li>
          );
        })}
      </ul>
      {menu && at && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Watched page actions" onClose={closeMenu}>
          {!readOnly && <MenuItem icon="refresh" disabled={!!checking} onClick={() => { closeMenu(); void check(at); }}>Check now</MenuItem>}
          {at.task?.task && <MenuItem icon="list" onClick={() => { const id = at.task?.task; closeMenu(); if (id) openTask(id); }}>Open the task</MenuItem>}
          <MenuItem icon="copy" onClick={() => { closeMenu(); void copyAddress(at.url); }}>Copy address</MenuItem>
          {!readOnly && <MenuItem icon="edit" onClick={() => { closeMenu(); editTeamWatch(at); }}>Edit…</MenuItem>}
          {!readOnly && at.told && <MenuItem icon="eyeoff" onClick={() => { closeMenu(); void act(() => followTeamWatch(at.id, false)); }}>Stop telling me</MenuItem>}
          {!readOnly && <MenuItem icon="trash" onClick={() => { closeMenu(); setDropping(at); }}>Remove for everyone…</MenuItem>}
        </Popup>
      )}
      {dropping && <DropWatch row={dropping} onClose={() => setDropping(null)} onDrop={() => drop(dropping)} />}
    </section>
  );
}

function DropWatch({ row, onClose, onDrop }: { row: TeamWatchRow; onClose(): void; onDrop(): void }) {
  useOcclusion(true, "team-watch-drop");
  const others = row.others.length;
  return (
    <Dialog alert title="Stop watching this page for everyone?" width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button kind="danger" onClick={onDrop}>Remove</Button></>}>
      <p data-tells>{`Nobody is told of changes on “${teamPageName(row)}” any more${others ? `, also not ${others === 1 ? row.others[0]?.name || "your teammate" : `the ${others} others who asked`}` : ""}. Tasks on the Board stay.`}</p>
    </Dialog>
  );
}
