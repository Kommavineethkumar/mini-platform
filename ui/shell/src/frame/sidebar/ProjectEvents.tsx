// A project's events in the sidebar (Labs: Events in projects; docs/design/projects.md, "Events"). They are a shelf like any other app's, drawn
// by Projects.tsx; this gives its rows their order and their words: soonest first, each with when it is next, the past ones last. For a team's
// project it also draws "Coming up", the next events of that project's own schedule.
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { byWhen, COMING_SHOWN, eventsOf, whenShort } from "../../state/projectEvents";
import { comingOf, EVENTS_EVERY_MS, knownOf, openComing, refreshComing, refreshEvents } from "../../state/projectEventsStore";
import { byId, type Held, itemKey, type Project, SCHEDULE_APP } from "../../state/projects";
import { labProjectEvents } from "../../state/labSignals";
import { onlyYou, projects } from "../../state/projectsStore";
import { now } from "../../state/sidebar";
import { EntryIcon, SectionHead, useOpen } from "./rows";

/** A thing that is not open, and for an event when it is next. */
export interface KeptHeld extends Held { when?: string }

/** Asks about a project now, each minute and when Mini comes back into view, for as long as `sig` names something to ask about. */
function useAsked(p: Project, sig: string, about: (p: Project | undefined) => Promise<void>) {
  useEffect(() => {
    if (!sig) return;
    const ask = () => { void about(byId(projects.peek(), p.id)); };
    ask();
    const timer = setInterval(ask, EVENTS_EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("focus", ask);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", ask); window.removeEventListener("focus", ask); };
  }, [sig, p.id, about]);
}

/** The rows of a shelf as they came, or, for Schedule's, by when they are. While someone else may be looking nothing is said of when. */
export function useKeptRows(p: Project, appId: string, kept: readonly Held[], open: boolean): readonly KeptHeld[] {
  const events = appId === SCHEDULE_APP && onlyYou.value;
  useAsked(p, events && open ? eventsOf(p).map(itemKey).join("\n") : "", refreshEvents);
  if (!events) return kept;
  const at = now.value;
  return byWhen(kept, (h) => knownOf(h.item), at).map((h): KeptHeld => {
    const k = knownOf(h.item);
    return k ? { ...h, when: k === "gone" ? "Gone" : whenShort(k, at) } : h;
  });
}

/** The next events of the team's project, read only: they are the team's, not things the person put in. Nothing when there are none. */
export function ComingUp({ p }: { p: Project }): ComponentChildren {
  const id = `pj:${p.id}:coming`, isOpen = useOpen(id);
  useAsked(p, p.team && labProjectEvents.value && onlyYou.value ? p.team : "", refreshComing);
  const at = now.value, next = comingOf(p).filter((e) => e.end > at).slice(0, COMING_SHOWN);
  if (!next.length) return null;
  return (
    <section class="pj-team" aria-label="Coming up">
      <SectionHead id={id} title="Coming up" count={isOpen ? undefined : next.length} />
      {isOpen && next.map((e) => {
        const when = whenShort(e, at);
        return (
          <div key={e.id} class="sb-item">
            <button type="button" class="sb-r" aria-label={`${e.title}, ${when}, opens in the team's space`} title={`${e.title}\n${when}\nOpens in the team's space`} onClick={() => openComing(p, e)}>
              <EntryIcon e={{ appId: SCHEDULE_APP, id: e.id, kind: "item", title: e.title }} />
              <span class="t">{e.title}</span>
              <span class="sb-sub">{when}</span>
            </button>
          </div>
        );
      })}
    </section>
  );
}
