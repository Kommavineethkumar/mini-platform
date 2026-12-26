// The start page (Labs): what is in the workspace, by kind of file. One bar whose parts are as wide as the room each kind takes, and
// under it every kind by name with its size, so nothing is told by colour alone. A press on a kind shows those files.
import { useState } from "preact/hooks";
import { IconButton, KindTile, LinkButton, Spinner } from "@mini/kit";
import { formatBytes, relativeTime } from "../core";
import type { Clock } from "../finder/dates";
import type { Kind } from "../finder/model";
import type { CountState } from "./count";
import { kindInfo, KIND_TONE, plural, shareWords, widths } from "./model";
import { Part } from "./StartPage";

export function Space({ state, clock, onKind, onAgain, onOverTime }: { state: CountState; clock: Clock; onKind: (kind: Kind) => void; onAgain: () => void; onOverTime?: () => void }) {
  const [hot, setHot] = useState<Kind>(), { counted, counting, seen } = state;
  const sums = counted?.kinds ?? [], wide = widths(sums), whole = counted?.size ?? 0;
  const said = counting ? seen ? `Counting, ${plural(seen, "file")} so far` : "Counting…" : state.failed ? "Could not count" : counted ? `Counted ${relativeTime(counted.at, clock.now)}` : "";
  return <Part id="space" title="What is in here" wide note={<span class="start-when">{counting && <Spinner size={11} label="" />}{said}</span>}
    action={<>{onOverTime && <LinkButton onClick={onOverTime}>Over time</LinkButton>}{!counting && counted && <IconButton icon="refresh" size={14} label="Count again" onClick={onAgain} />}</>}>
    <div class="start-card start-space">
      {sums.length ? <>
        <div class="start-bar" aria-hidden="true">{sums.map((s, i) => <button key={s.kind} type="button" tabIndex={-1} class={`mini-tone${hot && hot !== s.kind ? " dim" : ""}`} data-tone={KIND_TONE[s.kind]} style={{ width: `${wide[i]}%` }}
          title={`${kindInfo(s.kind).label}: ${formatBytes(s.size)}`} onClick={() => onKind(s.kind)} onPointerEnter={() => setHot(s.kind)} onPointerLeave={() => setHot(undefined)} />)}</div>
        <ul class="start-kinds">{sums.map((s) => <li key={s.kind}><button type="button" onClick={() => onKind(s.kind)} onPointerEnter={() => setHot(s.kind)} onPointerLeave={() => setHot(undefined)}>
          <KindTile icon={kindInfo(s.kind).icon} tone={KIND_TONE[s.kind]} />
          <span class="start-kind-words"><strong>{kindInfo(s.kind).label}</strong><span>{plural(s.files, "file")}</span></span>
          <span class="start-kind-size"><strong>{formatBytes(s.size)}</strong><span>{shareWords(s.size, whole)}</span></span>
        </button></li>)}</ul>
        {counted?.partly && <p class="start-note">Not everything could be counted, so these are at least what is there.</p>}
      </> : <p class="start-note" role="status">{state.failed ? "Files could not look through this workspace. Try to count again." : counted ? "There are no files to count." : "Counting your files. This goes on while you work."}</p>}
    </div>
  </Part>;
}
