// What a model or a coding agent that writes a Mini app is told about the platform's capabilities: what each one does and
// exactly how to declare and call it (the shared table in sdk/types/capabilityGuide.ts), then the rules for asking for little
// and for making the app's work reachable by agents. Pure text; the exported README carries it, and any prompt that asks a
// model for worker code should too. The html app engine's prompt (core/app/prompt.ts) does not: an html app can only use
// storage.kv and notify, through localStorage and Notification.
import { CAPABILITY_IDS, PLATFORM_GUIDE_ACTION, capabilityGuideForBuilder } from "@mini/types";

/** The rules that go with the guide, one per line. */
export const CAPABILITY_RULES: readonly string[] = [
  "Declare the least that works: one folder, one host, one command, each with a plain `reason` the person reads at install.",
  "Do not ask for `vault`, `host.desktop` or `device.microphone` unless the person asked for exactly that.",
  "Only the worker reaches outside, through `ctx.cap(id, op, input)`; a call to a capability the manifest does not declare is refused.",
  "Offer each useful operation as an action in the manifest, with an honest `sideEffect` (none, local, external or destructive) and a description that says when to use it. Mini's agent and connected agents call the app's actions as tools.",
];

/** Where an agent that is connected to Mini reads the same guide. */
export const GUIDE_POINTER = `An agent connected to Mini reads this guide with the Platform tools action \`${PLATFORM_GUIDE_ACTION}\` (the tool \`mini_capabilities\` over MCP).`;

/**
 * The brief as lines: the guide for `ids` (every capability when left out; unknown ids are skipped), then the rules.
 * Compact on purpose: one line per capability.
 */
export function capabilityBrief(ids: readonly string[] = CAPABILITY_IDS): string[] {
  const guide = capabilityGuideForBuilder(ids);
  return [
    ...(guide.length ? ["Capabilities (what it does; the manifest entry; the call):", ...guide, ""] : []),
    "Rules:",
    ...CAPABILITY_RULES.map((r) => `- ${r}`),
  ];
}

/** The brief as one block for a prompt. */
export const capabilityBriefText = (ids?: readonly string[]): string => capabilityBrief(ids).join("\n");
