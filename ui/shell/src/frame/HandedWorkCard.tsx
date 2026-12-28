// On Home: a teammate handed work over to this person here (state/handWork.ts). Their note, and each thing one press away. It is for
// the reader alone and stays until "Got it", as the work does not go away by itself.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button, Icon, ago, markWords } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { api } from "../api/client";
import { useMoreRows } from "../pages/common/hooks";
import { countWords, overCount, overTitle, rowsOf, type Over } from "../state/handWork";
import { gotOver, handed, handedCame, lookHanded, openHandedRow } from "../state/handWorkStore";
import { teamPlace } from "../state/homeTeamStore";
import { STARTER_APPS } from "../state/starterApps";
import { appById, connection } from "../state/store";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { focusFrontView } from "./focusReturn";
import { useHomeCards } from "./homeMoves";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import "./handWork.css";

/** `quiet`: titles are held back, because Mini is locked or the person is presenting. */
export function HandedWorkCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = handed.value;
  useHomeTaps(place, handedCame);
  useEffect(() => { void lookHanded(); }, [place, online]);
  useHomeCards("handed", quiet ? null : it?.overs.map((o) => o.id) ?? []);
  if (!it || quiet) return null;
  return <>{it.overs.map((o) => <Handed key={o.id} scope={it.scope} over={o} />)}</>;
}

const SHOWN = 3;
function Handed({ scope, over }: { scope: CollabScope; over: Over }) {
  const [all, setAll] = useState(false), [busy, setBusy] = useState(false);
  const rows = rowsOf(over, (id) => appById.value.get(id)?.manifest.name), shown = all ? rows : rows.slice(0, SHOWN), what = countWords(overCount(over)), title = `handed-${over.id}`;
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, SHOWN);
  return (
    <section class="handed" data-home-card="handed" data-flip-key={over.id} aria-labelledby={title}>
      <div class="handed-top">
        <Avatar name={over.by.name} size={28} />
        <div class="handed-head"><h2 id={title}>{overTitle(over)}</h2><p>{[what, ago(over.at)].filter(Boolean).join(", ")}</p></div>
      </div>
      {over.words && <p class="handed-words">{markWords(over.words, wordsIn(scope), openWord)}</p>}
      {!!rows.length && (
        <ul ref={list} class="home-list handed-things" aria-label={`What ${over.by.name} handed over`}>
          {shown.map((r) => (
            <li key={r.key}>
              <button type="button" class="home-row" onClick={() => { if (openHandedRow(scope, r) && r.kind !== "topic") focusFrontView(); }}>
                <span class="home-row-icon">{r.kind === "topic" ? <Icon name="users" size={18} /> : <AppIcon src={api.iconUrl(r.kind === "task" ? STARTER_APPS.task.id : r.kind === "record" ? r.app : r.talk.app)} size={18} fallback={r.kind === "task" ? "check" : r.kind === "record" ? "box" : "chat"} />}</span>
                <span class="home-row-text"><span class="home-row-title">{r.title}</span><span class="home-row-sub">{r.sub}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div class="handed-acts">
        {rows.length > SHOWN && <Button size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button>}
        <Button size="sm" kind="ghost" disabled={busy} label={`Got it: ${overTitle(over)}`} onClick={() => { setBusy(true); void gotOver(scope, over).then((ok) => { if (ok) keepHomeFocus(); else setBusy(false); }); }}>Got it</Button>
      </div>
    </section>
  );
}
