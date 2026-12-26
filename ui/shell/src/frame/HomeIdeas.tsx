// Under the question on Home, for a person who is new to the Agent: three things worth asking, "More ideas" for all of them, and a ×
// that puts the row away for good (state/homeIdeas.ts). A press asks, or opens the Agent with the words to finish.
import { IconButton } from "@mini/kit";
import * as MINI from "@mini/types/appIds";
import { ideaWaits, type AgentIdea } from "@mini/types";
import { homeIdeas, homeIdeasOff, putIdeasAway } from "../state/homeIdeas";
import { entries } from "../state/sidebar";
import { agentApp, launchable } from "../state/store";
import { openIdeas } from "./goalCommands";

export function HomeIdeas({ ask }: { ask: (text: string) => void }) {
  if (agentApp.value?.id !== MINI.agent) return null;
  const ideas = homeIdeas(launchable.value.map((a) => a.id), entries.value, homeIdeasOff.value);
  if (!ideas.length) return null;
  const press = (i: AgentIdea) => { if (ideaWaits(i)) openIdeas(i.id); else ask(i.prompt); };
  return (
    <div class="home-ideas" role="group" aria-label="Ideas for the Agent">
      {ideas.map((i) => <button key={i.id} type="button" class="home-idea" title={i.sub} onClick={() => press(i)}>{i.title}</button>)}
      <button type="button" class="home-idea home-idea-more" onClick={() => openIdeas()}>More ideas</button>
      <IconButton icon="x" size={12} label="Don't show ideas here" onClick={() => {
        putIdeasAway();
        document.querySelector<HTMLElement>(".home-ask-input")?.focus();
      }} />
    </div>
  );
}
