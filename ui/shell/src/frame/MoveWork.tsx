// "Move or copy to another workspace" (docs/design/move-work.md), the window. The two trays are those of "Copy to another workspace"
// (PlaceCopyPanel.tsx): this workspace's with the paper in it, and the other one's. Under them stands what the person decides on: who
// will have it there, what goes along, and what stays. Mounted once, in FrameOverlays; moveWorkFrames.ts does what its buttons say.
import { useState } from "preact/hooks";
import { AppIcon, Button, Dialog, RadioGroup, Segmented } from "@mini/kit";
import { api } from "../api/client";
import { audienceWords, closedWords, forPlace, heldWords, type MovePlace, moveNotes } from "../state/moveWork";
import { otherApps } from "../state/otherWorkspace";
import { appById } from "../state/store";
import { closeWork, goWork, type WorkCard, workCard } from "./moveWorkFrames";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";
import "./placeCopy.css";
import "./moveWork.css";

/** Workspaces listed before "Show all". */
const SHOWN = 6;
const kindWords = (p: MovePlace) => (p.team ? (p.org ? `Team, ${p.org}` : "Team") : "Personal");
/** "The words, 1 picture, earlier versions". */
const listWords = (list: readonly string[]) => list.map((x, i) => (i ? x.charAt(0).toLowerCase() + x.slice(1) : x)).join(", ");

export function MoveWorkMount() {
  const card = workCard.value;
  return card ? <Panel key={`${card.app}|${card.key}`} card={card} /> : null;
}

function Panel({ card }: { card: WorkCard }) {
  const { from, to, held } = card.places, app = appById.value.get(card.app), busy = !!card.busy;
  const missing = (p: MovePlace) => { const there = otherApps(p.context); return there.state === "ready" && !there.apps.some((a) => a.id === card.app); };
  const [picked, pick] = useState<MovePlace | undefined>(to.length === 1 ? to[0] : undefined);
  const chosen = picked && !missing(picked) ? picked : undefined;
  const parcel = card.parcel && forPlace(card.parcel, chosen);
  const [team, setTeam] = useState(false), [all, showAll] = useState(false);
  const everyone = !!chosen?.team && chosen.write && (team || !!parcel?.onlyTeam) && !parcel?.notTeam, closed = closedWords(parcel, chosen);
  const goes = [...(parcel?.goes ?? []), ...(everyone ? [] : parcel?.mine ?? [])], stays = [...(everyone ? parcel?.mine ?? [] : []), ...(parcel?.stays ?? [])];
  const go = (move: boolean) => { if (chosen && parcel) void goWork(chosen, everyone, move).then((done) => { if (done) closeWork(); }); };
  const words = audienceWords(chosen ?? from), notes = closed ? [closed] : parcel ? moveNotes(parcel, from, chosen, everyone) : [];
  const ready = !!chosen && !!parcel && !busy && !closed;
  if (card.no) return (
    <Dialog title="Move or copy to another workspace" sub={card.title} width={440} onClose={closeWork} footer={<Button kind="primary" onClick={closeWork}>Close</Button>}>
      <p class="mvw-no">{card.no}</p>
    </Dialog>
  );
  return (
    <Dialog title="Move or copy to another workspace" sub={card.title} width={440} first={to.length === 1 ? undefined : '[role="radio"]:not(:disabled)'} onClose={closeWork}
      footer={<>
        <Button kind="ghost" disabled={busy} onClick={closeWork}>Cancel</Button>
        <Button kind={parcel?.copyOnly ? "primary" : undefined} disabled={!ready} onClick={() => go(false)}>{card.busy === "copy" ? "Copying…" : "Copy"}</Button>
        {!parcel?.copyOnly && <Button kind="primary" disabled={!ready} onClick={() => go(true)}>{card.busy === "move" ? "Moving…" : "Move"}</Button>}
      </>}>
      <div class="plc-trays mvw-trays" data-to={busy ? "there" : chosen ? "leaning" : undefined}>
        <span class="plc-paper" aria-hidden="true"><AppIcon src={api.iconUrl(card.app)} size={14} fallback="file" /><span>{card.title}</span></span>
        <Tray place={from} words="From" /><Tray place={chosen} words="To" />
      </div>
      {to.length > 1 && <RadioGroup label="Workspace" class="plc-list">
        {(all ? to : to.slice(0, SHOWN)).map((p) => (
          // biome-ignore lint/a11y/useSemanticElements: a row of the kit's RadioGroup, which keeps the arrow keys
          <button key={p.context.workspace} type="button" role="radio" class="plc-row" aria-checked={chosen === p} disabled={busy || missing(p)} onClick={() => { pick(p); setTeam(false); }}>
            <WorkspaceMosaic seed={p.context.workspace} /><span class="plc-name">{p.name}</span>
            <span class="plc-kind">{missing(p) ? `Doesn’t have ${app?.manifest.name ?? "this app"}` : kindWords(p)}</span>
          </button>
        ))}
      </RadioGroup>}
      {!all && to.length > SHOWN && <Button size="sm" kind="ghost" onClick={() => showAll(true)}>{`Show all ${to.length}`}</Button>}
      {to.length === 1 && !chosen && <p class="plc-note">{`${to[0]?.name} doesn’t have ${app?.manifest.name ?? "this app"}, so it can’t go there.`}</p>}
      {chosen?.team && chosen.write && !closed && <div class="mvw-who">
        <span class="mvw-label">Who can see it there</span>
        {parcel?.onlyTeam ? <small>{`${words.team}. ${parcel.onlyTeam}`}</small> : parcel?.notTeam ? <small>{`${words.me}. ${parcel.notTeam}`}</small> : <Segmented kind="choice" label="Who can see it there" value={everyone ? "team" : "me"} onChange={(v) => { if (!busy) setTeam(v === "team"); }} items={[{ value: "me", label: words.me }, { value: "team", label: words.team }]} />}
      </div>}
      {goes.length + stays.length > 0 && <dl class="plc-words">
        {goes.length > 0 && <><dt>Goes along</dt><dd>{listWords(goes)}</dd></>}
        {stays.length > 0 && <><dt>Stays here</dt><dd>{listWords(stays)}</dd></>}
      </dl>}
      {!parcel && <p class="plc-note" role="status">Looking at what goes along…</p>}
      {(notes.length > 0 || held > 0) && <div class="mvw-notes">
        {notes.map((n) => <p class="plc-note" key={n}>{n}</p>)}
        {held > 0 && <p class="plc-note">{heldWords(from)}</p>}
      </div>}
      {card.error && <p class="mvw-error" role="alert">{card.error}</p>}
    </Dialog>
  );
}

function Tray({ place, words }: { place: MovePlace | undefined; words: string }) {
  return (
    <div class={place ? "plc-tray" : "plc-tray empty"}>
      <div class="plc-front">
        <span class="sr-only">{words}: </span>
        <strong title={place?.name}>{place?.name ?? "Choose a workspace"}</strong>
        {place && <small>{place.team ? "Team" : "Personal"}</small>}
      </div>
    </div>
  );
}
