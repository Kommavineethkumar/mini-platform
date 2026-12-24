// Making something from inside a project (labs.projects; docs/design/projects.md, "Adding"): what the plus beside an app does there, and the
// row of what can be made, shown in the panel that adds things and in a project with nothing in it. What is made goes in the project.
import * as MINI from "@mini/types/appIds";
import { useState } from "preact/hooks";
import { AppIcon } from "@mini/kit";
import { sidebarCreateLabel } from "@mini/types";
import { api, type ShellApp } from "../../api/client";
import { BUILDER_APP, builderInstalled, startInBuilder } from "../../state/builderHook";
import { AGENT_APP } from "../../state/labs";
import { categoryIcon, launcherApps } from "../../state/launcher";
import { appsOf, projectColor, type Project } from "../../state/projects";
import { expectMade, onlyYou, ownProject } from "../../state/projectsStore";
import { MORE_LABEL } from "../menuFold";
import { sidebarCreate } from "./commands";
import { canAskAboutProject, startChat } from "./projectAsk";
import { canStartTerminal, startTerminal } from "./projectSetup";

const BROWSER = MINI.browser, TERMINAL = MINI.terminal;
/** The Browser and the Agent have no words for a plus of their own (their manifest's `create`): the palette makes these, and so does this. */
const BY_PALETTE: Readonly<Record<string, { label: string; make: "tab" | "chat" }>> = { [BROWSER]: { label: "New tab", make: "tab" }, [AGENT_APP]: { label: "New chat", make: "chat" } };
/** The order after the apps the project has already. */
const USUAL = [MINI.notes, BUILDER_APP, AGENT_APP, MINI.canvas, BROWSER, TERMINAL];
const SHOWN = 6;
const SHOWN_EMPTY = 4;

/** Make something of `appId` in the project: a chat or a terminal starts with its environment, and an app in Builder knows what it is for. */
export function makeHere(project: Project, appId: string): void {
  // A team's project the person has put nothing in is not kept yet, and what is made needs somewhere to go.
  const id = ownProject(project.id);
  if (!id) return;
  const p = { ...project, id };
  if (appId === AGENT_APP && (p.env || p.about) && canAskAboutProject()) { startChat(p); return; }
  if (appId === TERMINAL && p.env && canStartTerminal(p.env)) { void startTerminal(p, p.env); return; }
  // Builder says itself which app was made for the project (frame/projectKeepFrames.ts). While someone may be looking it is told nothing.
  if (appId === BUILDER_APP && onlyYou.peek()) { startInBuilder({ id, name: p.name, color: projectColor(p), ...(p.about ? { about: p.about } : {}) }); return; }
  expectMade(id, appId);
  const by = BY_PALETTE[appId];
  if (by) void import("../palette/makeRun").then((m) => m.runMake({ make: by.make }));
  else void sidebarCreate(appId);
}
/** Whether an app can be started for a project now: Builder is here and on. */
export const canMakeApp = builderInstalled;

export interface Make { app: ShellApp; label: string }
/** What can be made here, the project's own apps first. */
export function makesFor(p: Project): Make[] {
  const inside = appsOf(p);
  const place = (id: string) => { const a = inside.indexOf(id), b = USUAL.indexOf(id); return a >= 0 ? a : inside.length + (b >= 0 ? b : USUAL.length); };
  return launcherApps.value.flatMap((app) => {
    const label = app.enabled ? sidebarCreateLabel(app.manifest) ?? BY_PALETTE[app.id]?.label : undefined;
    return label ? [{ app, label }] : [];
  }).sort((a, b) => place(a.app.id) - place(b.app.id));
}

/** One small button for each thing that can be made. `empty` is the short row of a project with nothing in it; elsewhere More shows the rest in place. */
export function MakeNew({ p, makes, empty, onMake }: { p: Project; makes: readonly Make[]; empty?: boolean; onMake?: () => void }) {
  const [more, setMore] = useState(false);
  if (!makes.length) return null;
  const shown = more ? makes : makes.slice(0, empty ? SHOWN_EMPTY : SHOWN);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a form; a fieldset brings a form's box and disabled semantics
    <div class="pj-make" role="group" aria-label={`Make new in ${p.name}`}>
      {shown.map(({ app, label }) => (
        <button key={app.id} type="button" title={`${label} in ${app.manifest.name}`} onClick={() => { onMake?.(); makeHere(p, app.id); }}>
          <AppIcon src={api.iconUrl(app.id)} size={14} fallback={categoryIcon(app)} />{label}
        </button>
      ))}
      {!empty && shown.length < makes.length && <button type="button" onClick={(ev) => {
        // The keyboard goes on to the first one that More brings.
        const row = ev.currentTarget.parentElement, at = shown.length;
        setMore(true);
        requestAnimationFrame(() => row?.querySelectorAll("button")[at]?.focus());
      }}>{MORE_LABEL}</button>}
    </div>
  );
}
