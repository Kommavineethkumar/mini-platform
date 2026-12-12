// The bot simulator's walk (BLD-08): a test message, or a sample event, goes through the flow's blocks and the pack's handoff rules,
// and comes back as a trace (each step and why) and a dry-run list of the actions the bot would have taken. Nothing runs: no model is
// asked, nothing is posted, nobody is handed anything. Pure, so every answer is a plain function of the draft and the input.
import { handoffCheck, type BotDef } from "./bot";
import type { VisualProject } from "./visual";

/** A sample event to send to the bot: what it is, the trigger kind that would wake for it and the words it carries. */
export interface SampleEvent { id: string; label: string; kind: string; text: string; detail: string }

/** One simulated turn: the trace, who it hands to (if anyone), what the bot would say and the actions it would have taken. */
export interface Simulated { steps: string[]; target?: string; reply: string; actions: string[] }

/** The note on every action that would reach someone: nothing leaves the simulator. */
export const DRY_RUN = "dry run, nothing sent";

/**
 * The hub's three sample events (a mention, a weekday schedule, a task assigned), worded from the pack where it says more: the
 * schedule takes the pack's own schedule hint and the mention the bot's first starter.
 */
export function sampleEvents(bot: BotDef | undefined): SampleEvent[] {
  const title = bot?.title.trim() || "the bot";
  const schedule = bot?.triggers.find((t) => t.kind === "schedule");
  const when = schedule?.scheduleHint?.trim() || "weekday 09:30";
  const ask = bot?.identity?.starters?.[0] ?? "what's on today?";
  return [
    { id: "mention", label: "mention", kind: "mention", text: `@${title} ${ask}`, detail: "Someone mentions the bot in a conversation" },
    { id: "schedule", label: when, kind: "schedule", text: `Schedule fires: ${when}`, detail: "The bot's schedule comes round" },
    { id: "task", label: "task assigned", kind: "event", text: `A task was assigned to ${title}`, detail: "An app tells the bot a task is now its own" },
  ];
}

/** Walk the flow for one input. `event` is the sample event it came from, when it came from one. */
export function simulate(bot: BotDef | undefined, visual: VisualProject, input: string, event?: SampleEvent): Simulated {
  const steps: string[] = [];
  const actions: string[] = [];
  let target: string | undefined;
  let stopped = false;
  if (event) {
    const trigger = bot?.triggers.find((t) => t.kind === event.kind);
    if (!trigger) {
      steps.push(`The pack has no ${event.kind} trigger, so a real bot would not wake for ${event.label}.`);
      actions.push(`Would not wake for ${event.label}: no ${event.kind} trigger in the pack`);
    } else {
      steps.push(`${trigger.label}: wakes on ${event.label}${trigger.enabled ? "" : " (the trigger is off in the pack, so only a test wakes it)"}.`);
      actions.push(`Woke on ${event.label} (${trigger.label})`);
    }
  }
  for (const block of visual.blocks) {
    if (block.kind === "Condition") {
      const passes = input.toLowerCase().includes(block.text.toLowerCase());
      steps.push(`${block.text}: ${passes ? "matched" : "not matched"}`);
      if (!passes) { actions.push(`Stopped: "${block.text}" did not match`); stopped = true; break; }
    } else if (block.kind === "Handoff") {
      const rules = (bot?.handoffs ?? []).map((rule) => ({ rule, ...handoffCheck(rule, input) }));
      for (const { why } of rules) steps.push(why);
      if (!rules.length) steps.push("The pack has no handoff rules.");
      target = rules.find((r) => r.fires)?.rule.target;
      if (target) steps.push(`Hand off: ${block.text}`);
    } else steps.push(`${block.kind}: ${block.text}`);
  }
  const reply = target
    ? `I would hand this to ${target}.`
    : `I would follow this persona: ${bot?.instructions ?? visual.persona}\nAvailable skills: ${bot?.skills.join(", ") || visual.tools || "none connected"}\nInput received: ${input}`;
  if (!stopped) {
    if (visual.blocks.some((b) => b.kind === "AI Step")) actions.push("Wrote an answer (no model was asked)");
    actions.push(target ? `Handed the conversation to ${target} (${DRY_RUN})` : `Replied in the conversation (${DRY_RUN})`);
  }
  return { steps, ...(target ? { target } : {}), reply, actions };
}
