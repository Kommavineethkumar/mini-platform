// Next steps the Agent found in a meeting's notes (`schedule.meeting.steps.v1`): Schedule checks them and only reads. The chat shows
// them as a card (ui/MeetingOffer.tsx) whose button opens Schedule's own list, where the person ticks what is right and presses Add.
// So whatever a run may do without asking, a meeting's next steps wait for that press. Pure.
import type { Run } from "./types";

export const SCHEDULE_APP = "dev.mini.schedule";
export const MEETING_STEPS = "schedule.meeting.steps.v1";
/** Steps named on the card; the list has them all. */
export const STEPS_NAMED = 4;

export interface MeetingOffer { event: string; title: string; when?: string; count: number; steps: { text: string; for: string }[]; params: Record<string, unknown> }

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const said = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function offerOf(output: unknown): MeetingOffer | undefined {
  if (!isRec(output) || !isRec(output.open) || !isRec(output.open.params) || !isRec(output.open.params.meetingSteps)) return undefined;
  const list = output.open.params.meetingSteps, event = said(list.event, 300), title = said(output.title, 120);
  const steps = (Array.isArray(output.steps) ? output.steps : []).flatMap((s) => (isRec(s) && said(s.text, 200) ? [{ text: said(s.text, 200), for: said(s.for, 120) }] : []));
  if (!event || !title || !steps.length) return undefined;
  const when = said(output.when, 120);
  // Only what opens the list: nothing else in the answer reaches the view.
  return { event, title, ...(when ? { when } : {}), count: steps.length, steps, params: { meetingSteps: list } };
}

/** The lists a run offered, one for each meeting. One suggested again is shown as it was last. */
export function meetingOffers(run: Pick<Run, "steps">): MeetingOffer[] {
  const out = new Map<string, MeetingOffer>();
  for (const s of run.steps) {
    const offer = s.action === MEETING_STEPS && s.status === "ok" ? offerOf(s.output) : undefined;
    if (offer) { out.delete(offer.event); out.set(offer.event, offer); }
  }
  return [...out.values()].slice(-2);
}
