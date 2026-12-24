// What fits today, over the ideas on an empty screen, and the sheet with everything worth asking (controllerIdeas.ts,
// docs/design/agent-ideas.md). A row says what it is about and when; its × puts that suggestion away for good.
import { Checkbox, Disclosure, Empty, Icon, IconButton, Sheet, useListMotion } from "@mini/kit";
import { AGENT_IDEAS, AGENT_IDEA_GROUPS, firstIdeas, ideaNeeds, ideaTopics, mostWanted, type AgentIdea } from "@mini/types";
import { useEffect, useRef } from "preact/hooks";
import type { Controller, UiState } from "./controller";
import { NO_IDEAS } from "./controllerIdeas";
import "./ideas.css";

export const IDEAS_TITLE = "What the Agent can do";
/** Apps come with Mini, so their names are known before they are added. */
const APP_NAMES: Record<string, string> = {
  "dev.mini.schedule": "Schedule", "dev.mini.trips": "Trips", "dev.mini.cookbook": "Cookbook", "dev.mini.keepintouch": "Keep in touch", "dev.mini.spending": "Spending", "dev.mini.bills": "Bills",
  "dev.mini.flashcards": "Flashcards", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser", "dev.mini.files": "Files", "dev.mini.recipes": "Recipes", "dev.mini.teamboard": "Board",
};
export const ideaAdds = (appId: string): string => APP_NAMES[appId] ?? "an app";

/** Looks when an empty screen comes in sight, when the apps are known, and when Mini starts or stops being shown to others. */
export function useIdeasNow(c: Controller, s: UiState, show: boolean): void {
  const known = s.actions.length > 0;
  useEffect(() => {
    if (!show || !c.ideas) return;
    void c.ideas.look();
    try { return c.mini.on("audience", () => { void c.ideas.look(); }); } catch { return undefined; }
  }, [c, show, known]);
}

export function IdeasNow({ c, s }: { c: Controller; s: UiState }) {
  const now = (s.ideas ?? NO_IDEAS).now, list = useRef<HTMLUListElement>(null);
  useListMotion(list, now.map((i) => i.key));
  if (!now.length) return null;
  return (
    <ul ref={list} class="ag-now" aria-label="What fits today">
      {now.map((i) => (
        <li key={i.key} data-flip-key={i.key} class="ag-now-row">
          <button type="button" class="ag-now-go" title={i.prompt} onClick={() => c.ideas.startNow(i)}>
            <Icon name={i.icon} size={16} />
            <span class="ag-now-title">{i.title}</span>
            <span class="ag-now-when">{i.when}</span>
          </button>
          <IconButton icon="x" size={12} label={`Don't suggest this again: ${i.title}`} title="Don't suggest this again" onClick={() => c.ideas.hide(i.key)} />
        </li>
      ))}
    </ul>
  );
}

/** The side panel with nothing in it: the same as the empty screen of a chat, in a narrow column. */
export function PanelIdeas({ c, s }: { c: Controller; s: UiState }) {
  useIdeasNow(c, s, true);
  const on = c.ideas?.on === true, ideas = on ? firstIdeas(c.ideas.apps(), 3, { used: s.ideas?.kept.used }) : [];
  return (
    <div class="ag-panel-ideas">
      <Empty icon="agent" title={<h2 style={{ font: "inherit", margin: 0 }}>What should Mini do?</h2>} sub={ideas.length ? "Say it below, or start with one of these." : "Say it below. Its steps, and what it may touch, show here."} />
      {on && <IdeasNow c={c} s={s} />}
      {on && <div class="hero-chips">
        {ideas.map((i) => <button type="button" key={i.id} class="hero-chip" data-slug={i.id} title={i.sub} onClick={() => void c.ideas.start(i)}>{i.title}</button>)}
        <button type="button" class="hero-more" aria-haspopup="dialog" onClick={() => c.ideas.openSheet()}><Icon name="more" size={14} />More ideas</button>
      </div>}
    </div>
  );
}

function IdeaRow({ c, idea, adds }: { c: Controller; idea: AgentIdea; adds?: string }) {
  return (
    <li>
      <button type="button" class="ag-idea" data-idea={idea.id} onClick={() => void c.ideas.start(idea)}>
        <Icon name={idea.icon} size={16} />
        <span class="ag-idea-text"><span>{idea.title}</span><span class="muted">{adds ? `Adds ${ideaAdds(adds)} first. ${idea.sub}` : idea.sub}</span></span>
      </button>
    </li>
  );
}

export function IdeasSheet({ c }: { c: Controller }) {
  const have = c.ideas.apps(), needs = (i: AgentIdea) => ideaNeeds(i, have);
  const later = mostWanted(AGENT_IDEAS.filter(needs));
  // One group's heading alone would say nothing, and with few apps most groups have a row or two: headings from ten rows up.
  const ready = AGENT_IDEAS.filter((i) => !needs(i)), headed = ready.length > 10;
  const list = (rows: readonly AgentIdea[], label?: string) => <ul class="ag-ideas" aria-label={label}>{rows.map((i) => { const adds = needs(i); return <IdeaRow key={i.id} c={c} idea={i} {...(adds ? { adds } : {})} />; })}</ul>;
  return (
    <Sheet title={IDEAS_TITLE} sub="Press one to start, or say it in your own words." onClose={() => c.ideas.closeSheet()}
      footer={<Checkbox checked={c.ideas.on} onChange={(on) => void c.ideas.turn(on)} label="Suggest things in a new chat" />}>
      {headed
        ? AGENT_IDEA_GROUPS.map((g) => { const rows = ready.filter((i) => i.group === g.id); return rows.length > 0 && <section key={g.id} class="ag-idea-group"><h3>{g.title}</h3>{list(rows, g.title)}</section>; })
        : list(ready, IDEAS_TITLE)}
      {later.length > 0 && <Disclosure title={ideaTopics(later) || "More ideas"}>{list(later, "Ideas that add an app first")}</Disclosure>}
    </Sheet>
  );
}
