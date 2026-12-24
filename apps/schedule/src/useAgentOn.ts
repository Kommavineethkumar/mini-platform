// "Prepare with the Agent" and "Find next steps with the Agent" on an event: a press asks Mini's Agent in the side panel, with the event
// as a chip beside the words. Nothing is asked without that press, and the Agent answers in the person's own chat: nobody on the event
// hears of it. What it finds to do comes back as a list to look over (MeetingStepsDialog.tsx). Not drawn until the host says the Agent is here.
//
// An event only the person can see is closed to the Agent unless they let Chat read those (agentEvents.ts). Then its title stays here
// too, and the press says what to turn on.
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { chatReadsPrivate } from "./agentEvents";

export const AGENT_APP = "dev.mini.agent";
const ASK = "agent.ask.v1";
export const WHY_NOT_AGENT = "The Agent can’t read an event only you can see. To let it, turn on “Let Chat read my Only me events” in Schedule’s settings.";

export interface AgentEventAsk { id: string; title: string; when: string; over: boolean }
/** What opens the Agent. The words are what the person would say; which event is meant goes beside them, never as an id in the sentence. */
export function agentAsk(e: AgentEventAsk, now: number) {
  const title = e.title.trim().slice(0, 120) || "this event";
  return {
    app: AGENT_APP, view: "panel", slot: "sidebar-panel" as const,
    params: {
      prompt: e.over ? `Turn the notes of “${title}” into next steps for me to look over.` : `Prepare me for “${title}” with a short brief.`,
      attachments: [{ kind: "text", label: title.slice(0, 60), text: `The event is on my schedule: ${e.when}. Its id for schedule.meeting.brief.v1${e.over ? " and schedule.meeting.steps.v1" : ""} is ${e.id}` }],
      send: true, source: "schedule", at: now,
    },
  };
}
const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; /* not hosted */ } };

/** `isPrivate`: only the person sees it, which every event of a personal workspace is. */
export function useAgentOn(event: (Omit<AgentEventAsk, "over"> & { isPrivate: boolean; end: number }) | null): { here: boolean; over: boolean; /** Said after a press that sent nothing. */ refused: boolean; press: () => void } {
  const [here, setHere] = useState(false), [refused, setRefused] = useState(false), wanted = event !== null;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void Promise.resolve().then(() => actionsHere<{ actions?: { id?: string }[] }>(mini))
      .then((r) => { if (live) setHere(!!r?.actions?.some((a) => a.id === ASK)); }).catch(() => {});
    return () => { live = false; };
  }, [wanted]);
  const over = !!event && event.end <= Date.now();
  const press = () => {
    if (!event) return;
    if (event.isPrivate && !chatReadsPrivate(settingsNow())) { setRefused(true); return; }
    setRefused(false);
    mini.ui.openView(agentAsk({ ...event, over }, Date.now()));
  };
  return { here: here && wanted, over, refused, press };
}
