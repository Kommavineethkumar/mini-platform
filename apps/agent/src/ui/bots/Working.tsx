// The strip under a bot's header: the work the bot has going somewhere other than this chat (a sub-task, a parallel
// child, a background helper, a run it handed to another bot). Each piece says what it is, who is doing it, its state
// in words and how long it has run, and opens its run. Pieces that ended fold into a count that opens.
import { Icon } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import { BotFaceOf } from "../BotFace";
import { openRun } from "../common";
import type { Controller, UiState } from "../controller";
import { LiveDur } from "../run/RunClock";
import { botName } from "./Thread";
import { type StartedPiece, startedGoing, startedLine, startedWork } from "./startedWork";

/** How often the work handed to other bots is read again while a piece is going (their runs belong to other chats). */
const POLL_MS = 5000;
/** How many ended pieces the opened list shows; the rest are counted. */
const ENDED_SHOWN = 8;

/** Who is doing a piece, as far as its record says. */
function doneBy(piece: StartedPiece): string {
  if (piece.kind === "hand-off") return `Handed to ${piece.who ?? "another bot"}`;
  if (piece.kind === "helper") return "Background helper";
  return piece.who ? `Sub-task · ${piece.who}` : "Sub-task";
}

const finished = (piece: StartedPiece) => piece.state === "done";

function Piece({ c, s, piece }: { c: Controller; s: UiState; piece: StartedPiece }) {
  const going = startedGoing(piece);
  const body = (
    <>
      <BotFaceOf s={s} id={piece.botId} otherwise={<Icon name={piece.kind === "helper" ? "cpu" : "users"} size={13} color="var(--agent)" />} />
      <span class="bot-working-title">{piece.title}</span>
      <span class="bot-working-who">{doneBy(piece)}</span>
      <span class="bot-working-state">{startedLine(piece)}</span>
      {(going || piece.endedAt !== undefined) && <span class="bot-working-time"><LiveDur from={piece.startedAt} to={piece.endedAt} live={going} /></span>}
    </>
  );
  const { runId } = piece;
  return (
    <li class="bot-working-item" data-state={piece.state}>
      {runId
        ? <button type="button" class="bot-working-open" onClick={() => openRun(c, runId)}>{body}</button>
        : <div class="bot-working-open">{body}</div>}
    </li>
  );
}

export function BotWorking({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const pieces = startedWork(s, conv, now);
  const going = pieces.filter(startedGoing);
  const ended = pieces.filter((p) => !startedGoing(p));
  const anyGoing = going.length > 0;
  // What this bot handed to others is read when its chat opens, and again on a slow beat while a piece is going.
  useEffect(() => { void c.loadBotStarted(); }, [c, conv.id]);
  useEffect(() => {
    if (!anyGoing) return;
    const t = setInterval(() => { setNow(Date.now()); void c.loadBotStarted(); }, POLL_MS);
    return () => clearInterval(t);
  }, [c, anyGoing]);
  if (!pieces.length) return null;
  const unfinished = ended.filter((p) => !finished(p)).length;
  const shown = ended.slice(0, ENDED_SHOWN);
  return (
    <section class="bot-working" aria-label={`Work ${botName(conv)} started elsewhere`}>
      {anyGoing && <div class="bot-working-head">Working on</div>}
      {anyGoing && <ul class="bot-working-list">{going.map((p) => <Piece key={p.id} c={c} s={s} piece={p} />)}</ul>}
      {ended.length > 0 && (
        <button type="button" class="lnk bot-working-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {ended.length} ended{unfinished ? ` · ${unfinished} did not finish` : ""}
        </button>
      )}
      {open && ended.length > 0 && (
        <ul class="bot-working-list">
          {shown.map((p) => <Piece key={p.id} c={c} s={s} piece={p} />)}
          {ended.length > shown.length && <li class="bot-working-earlier">and {ended.length - shown.length} earlier</li>}
        </ul>
      )}
    </section>
  );
}
