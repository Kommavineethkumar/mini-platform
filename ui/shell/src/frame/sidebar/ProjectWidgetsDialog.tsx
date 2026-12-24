// "Widgets for this project…", from a project's own menu: the widgets that go with it, each with what it will show, kept as the
// project's set by one press (state/projectWidgets.ts chooses, state/mySetsStore.ts keeps). It names a person's notes and events, so it
// is not there while Mini is locked or Presenting.
import { useEffect, useState } from "preact/hooks";
import { AppIcon, Button, Dialog, ErrorNote } from "@mini/kit";
import type { WidgetChoice } from "@mini/types";
import { api } from "../../api/client";
import { projectSet } from "../../state/mySets";
import { FULL_WORDS, keepForProject, setAsk, setsFull } from "../../state/mySetsStore";
import { placeKey } from "../../state/projects";
import { projects } from "../../state/projectsStore";
import { asSidebar, askKey, projectWidgets, toAsk } from "../../state/projectWidgets";
import { canMakeProjectWidgets, offeredNow } from "../../state/projectWidgetsStore";
import { askChoices } from "../../state/widgetOptions";
import { mySets } from "../../state/widgets";
import "./widgetSetDialogs.css";

const close = () => { setAsk.value = null; };

export function ProjectWidgetsDialog({ project }: { project: string }) {
  const p = projects.value.find((x) => placeKey(x) === project), ok = !!p && canMakeProjectWidgets();
  const [answers, setAnswers] = useState<Record<string, WidgetChoice[]> | null>(null);
  useEffect(() => { if (!ok) close(); }, [ok]);
  useEffect(() => {
    if (!p) return;
    let live = true;
    // An app that does not answer is no reason to stop: its widget then shows what it shows by itself, and the list says so.
    void Promise.all(toAsk(p, offeredNow()).map(async (x) => [askKey(x), await askChoices(x.app, x.option, undefined).then((a) => a.list, () => [])] as const))
      .then((all) => { if (live) setAnswers(Object.fromEntries(all)); });
    return () => { live = false; };
  }, []);
  if (!p || !ok) return null;
  const list = answers && projectWidgets(p, offeredNow(), answers);
  const full = setsFull(mySets.value), had = projectSet(mySets.value, project);
  const keep = () => { if (!list) return; close(); keepForProject(project, p.name, asSidebar(list)); };
  return (
    <Dialog title={`Widgets for ${p.name}`} sub="They show in the sidebar while you are in this project. When you leave, the widgets from before come back." width={440} onClose={close}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!list || full} onClick={keep}>Keep these</Button></>}>
      <div class="mset-when">
        {!list ? <p class="mset-said" role="status">Loading</p> : (
          <ul class="mset-list" data-testid="project-widgets">
            {list.map((w) => (
              <li key={askKey(w)} data-own={w.own ? "" : undefined}>
                <AppIcon src={api.iconUrl(w.app)} size={20} fallback="box" />
                <span><b>{w.title}</b><small>{w.shows ? `${w.appName}: ${w.shows}` : w.appName}</small></span>
              </li>
            ))}
          </ul>
        )}
        {had && !full && <p class="mset-said">{had.name} shows in {p.name} now. This one takes its place there; it stays in your sets.</p>}
        <ErrorNote error={full ? FULL_WORDS : ""} />
      </div>
    </Dialog>
  );
}
