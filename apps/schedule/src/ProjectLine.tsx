// The line under the header while Mini's sidebar is a project that has events here (Labs, core switch `labs.projectEvents`; projectEvents.ts): one
// chip with the project's colour, its name and how many of its events are in the days shown. Pressed, only those are drawn, and an event made
// then goes in the project. It is gone when the person leaves the project.
import { useCallback, useEffect, useState } from "preact/hooks";
import { Chip, putInProjectHere, useProjectHere } from "@mini/kit";
import { inProject, projectKey } from "./projectEvents";

export interface ProjectHereNow {
  /** Null while the sidebar is no project with events on this schedule. */
  name: string | null;
  color: string;
  /** Only the project's events are drawn. */
  only: boolean;
  setOnly(on: boolean): void;
  has(e: { eventId: string; private: boolean }): boolean;
  /** An event was made while only the project's are drawn: Mini puts it in, and says so with an Undo. */
  made(e: { id: string; private: boolean; title: string }): void;
}

export function useProjectOnly(): ProjectHereNow {
  const project = useProjectHere(), name = project?.name ?? null;
  // Chosen for this project alone: it ends when the person leaves it, or goes to another.
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setChosen(null), [name]);
  const only = name !== null && chosen === name;
  const has = useCallback((e: { eventId: string; private: boolean }) => !!project && inProject(project.ids, e.eventId, e.private), [project]);
  return {
    name, color: project?.color || "var(--accent)", only,
    setOnly: (on) => setChosen(on ? name : null),
    has,
    made: (e) => { if (only) putInProjectHere({ id: projectKey(e), title: e.title }); },
  };
}

export function ProjectLine({ project, count, onToggle }: { project: ProjectHereNow; count: number; onToggle: () => void }) {
  const { name, color, only } = project;
  if (name === null) return null;
  return (
    <section class="places-line" aria-label="The project in the sidebar">
      <Chip class="place-chip" pressed={only} lead={<span class="place-dot" style={{ "--place": color }} aria-hidden="true" />} count={count}
        label={`Only ${name}, ${count === 1 ? "1 event" : `${count} events`} in these days`} title={only ? "Show every event again" : `Show only the events in ${name}`} onClick={onToggle}>{name}</Chip>
      {only && <span class="places-note">{count ? "Only these are shown." : "None of its events are in these days."}</span>}
    </section>
  );
}
