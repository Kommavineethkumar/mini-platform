// "Coming up" and "Work on these" on a project's home page, the store's side (the rules are in homeComing.ts and homeWork.ts, the
// drawing in frame/HomeComing.tsx and frame/HomeWork.tsx).
//
// It asks Schedule and the Board through their own read-only actions, as the person, in the workspace in front, and only while the
// project's page is drawn: when the page comes up, when the project's things change, and when the window is back in front after a
// minute. Both sections are asked for in one go, so they come in together. What was said is kept in memory for one project and never
// written down. A thing with no answer adds nothing.
import { useEffect, useState } from "preact/hooks";
import { askApp, canAsk } from "./askApp";
import { scopeFor } from "./collabScope";
import { TEAMBOARD_APP } from "./crossSearch";
import { SCHEDULE_APP } from "./dayGlance";
import { ORIGIN_EVENTS, comingAsk, comingOf, readMade, type ComingRow, type MadeEvent } from "./homeComing";
import { WORK_TASKS, askThings, readLinked, workAsk, workOf, type Linked, type Work } from "./homeWork";
import type { Project } from "./projects";
import { entries, now } from "./sidebar";
import { activeContext, appById, contexts } from "./store";

export const AGAIN_MS = 60_000;
/** What has answered by now is shown, though others have not. */
export const SHOW_BY_MS = 1200;
const AT_ONCE = 4;

/** By the thing's key: the tasks it is on, and the events made from it. */
interface Answers { work: ReadonlyMap<string, Linked>; made: ReadonlyMap<string, MadeEvent[]> }
interface Said extends Answers { place: string }
const NOTHING: Said = { place: "", work: new Map(), made: new Map() };
let kept = NOTHING;

export interface Ahead { coming: ComingRow[] | null; work: Work | null }

/**
 * What is ahead in the project. `still`: the page may move now, told whether there is something coming up; when it may not, what came in
 * waits for the next answer or visit.
 */
export function useProjectAhead(p: Project, still: (coming: boolean) => boolean): Ahead {
  const context = activeContext.value, rows = entries.value, apps = appById.value, shared = scopeFor(contexts.value)?.key;
  const board = canAsk(apps.values(), TEAMBOARD_APP, WORK_TASKS), schedule = canAsk(apps.values(), SCHEDULE_APP, ORIGIN_EVENTS);
  const things = askThings(p, rows, (appId, id, title) => {
    const work = board ? workAsk(appId, id, title, shared) : null, made = schedule ? comingAsk(appId, id) : null;
    return work || made ? { work, made } : null;
  });
  const place = JSON.stringify([context?.account, context?.workspace, context?.project, p.id]);
  const asked = context ? things.map((t) => `${t.key} ${!!t.ask.work} ${!!t.ask.made}`).join("\n") : "";
  const [shown, setShown] = useState(kept);
  useEffect(() => {
    if (!asked || !context) return;
    let run = 0, last = 0, stop = () => {};
    const read = async () => {
      if (document.visibilityState === "hidden" || Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      const mine = ++run, was = kept.place === place ? kept : NOTHING, work = new Map<string, Linked>(), made = new Map<string, MadeEvent[]>();
      const left = things.flatMap(({ key, ask }) => [
        ...(ask.made ? [async () => { const r = await askApp(context, ORIGIN_EVENTS, { ...ask.made }, readMade); if (typeof r === "object") made.set(key, r); }] : []),
        ...(ask.work ? [async () => { const r = await askApp(context, WORK_TASKS, { ...ask.work }, readLinked); if (typeof r === "object") work.set(key, r); }] : []),
      ]);
      const show = (next: Answers) => { kept = { place, ...next }; if (still([...next.made.values()].some((l) => l.length > 0))) setShown(kept); };
      const early = setTimeout(() => show({ work: new Map([...was.work, ...work]), made: new Map([...was.made, ...made]) }), SHOW_BY_MS);
      stop = () => clearTimeout(early);
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let ask = left.shift(); ask && mine === run; ask = left.shift()) await ask();
      }));
      clearTimeout(early);
      if (mine === run) show({ work, made });
    };
    const back = () => void read();
    back();
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => { run++; stop(); window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [asked, place]);
  if (!asked || shown.place !== place) return { coming: null, work: null };
  return { coming: schedule ? comingOf(things, shown.made, now.value) : null, work: board ? workOf(p, rows, things, shown.work) : null };
}

/** Tests: forget what the apps said. */
export function resetHomeWorkForTests(): void { kept = NOTHING; }
