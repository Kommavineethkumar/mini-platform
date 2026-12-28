// The next few meetings to bring a blocker to, for whoever wrote it or helps with it. Schedule is asked once this is on the page,
// so only after somebody pressed for it. See meet.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, LinkButton } from "@mini/kit";
import { useFocusNext } from "./keepFocus";
import { LIST_EVENTS, quotedShort, SCHEDULE, whenWords, whereWords, withWords, type Choice, type Meeting } from "./meet";
import type { OpenBlocker } from "./openBlockers";
import type { Way } from "./useOpenBlockers";

/** Whether a Schedule that can be asked is installed and switched on. Only Mini is asked, never Schedule. */
export function useSchedule(on: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const look = () => {
      void Promise.resolve().then(() => mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}))
        .then(l => { if (live) setHere(Array.isArray(l?.actions) && l.actions.some(a => a?.id === LIST_EVENTS)); }, () => { /* cannot tell: as it was */ });
    };
    look();
    let off: (() => void) | undefined;
    try { off = mini.on("visibility", seen => { if (seen) look(); }); } catch { /* not hosted: asked once */ }
    return () => { live = false; off?.(); };
  }, [on]);
  return here;
}

export function MeetPick({ b, way, onPick, onClose }: { b: OpenBlocker; way: Way; onPick(m: Meeting): void; onClose(): void }) {
  const [found, setFound] = useState<Choice[] | null>(), [attempt, setAttempt] = useState(0), now = Date.now();
  const root = useRef<HTMLDivElement>(null), { focusOn } = useFocusNext(root);
  useEffect(() => {
    let live = true;
    setFound(undefined);
    void way.meetings(b).catch(() => null).then(f => {
      if (!live) return;
      // Into the list, unless the person has gone on to something else while Schedule was asked.
      const on = document.activeElement;
      focusOn(".meet-one", !on || on === document.body || !!root.current?.closest(".way-row")?.contains(on));
      setFound(f);
    });
    return () => { live = false; };
  }, [b.key, attempt]);
  const list = found?.filter(m => m.end > now) ?? [];
  return <div class="meet-pick" ref={root}>
    {found === undefined && <p class="muted lab-small ask-note" role="status">Looking for the next meetings…</p>}
    {found === null && <p class="lab-small ask-note" role="status">Schedule did not answer, or you did not let Check-ins read it.</p>}
    {found && !list.length && <p class="lab-small ask-note" role="status">No shared meeting in the next four weeks has {b.mine ? "you" : "you or "}{!b.mine && <bdi>{b.name}</bdi>} on it with somebody else.</p>}
    {list.length > 0 && <ul class="way-told meet-list" aria-label={`Meetings to talk about ${quotedShort(b)} in`}>{list.map(m => <li key={m.event} class="way-said">
      <LinkButton class="meet-one" label={`Talk about ${quotedShort(b)} in ${whereWords(m, now)}`} onClick={() => onPick(m)}>{m.title}</LinkButton>
      <span class="muted lab-small">{whenWords(m, now)}, <bdi>{withWords(m, way.me, way.nameOf)}</bdi></span>
    </li>)}</ul>}
    {found !== undefined && <p class="muted lab-small">{list.length ? `Everyone in ${way.place} sees which meeting you pick, and it goes on what to talk about there. Only meetings they can all see in Schedule are listed.` : `Only meetings that everyone in ${way.place} can see in Schedule are listed.`}</p>}
    <span class="way-acts">
      {found === null && <Button size="sm" class="meet-one" onClick={() => setAttempt(n => n + 1)}>Try again</Button>}
      {found && !list.length && <Button size="sm" class="meet-one" onClick={() => mini.ui.openView({ app: SCHEDULE, view: "main" })}>Open Schedule</Button>}
      <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
    </span>
  </div>;
}
