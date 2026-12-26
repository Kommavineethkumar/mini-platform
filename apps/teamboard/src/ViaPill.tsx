// What wrote a task or a comment for its person. One of Mini's own apps is named the way people know it ("from Canvas"), never
// by its id, and does not look like an agent: the person pressed the button there. An app from
// someone else says that too, since its id may end like one of Mini's ("com.acme.notes"). Anything else is an agent, and says so.
import { LinkButton, Pill } from "@mini/kit";
import { viaName } from "@mini/types/appNames";
import { RULE_VIA } from "@mini/types/teamRules";
import { mini } from "@mini/sdk";

/** The team's rules, or what they did, in Mini's own dialog over the Board. */
export const openTeamRules = (did = false): void => { mini.ui.openView({ app: "core", view: "settings", params: { section: "team-rules", ...(did ? { did } : {}) } }); };

/** `null`: Board itself wrote it, which goes without saying. */
export function viaWords(via: string): { text: string; agent: boolean } | null {
  if (via === "dev.mini.teamboard") return null;
  if (via === "dev.mini.agent") return { text: "via Agent", agent: true };
  // What a rule of the team did for somebody (docs/design/team-rules.md): no agent had a hand in it.
  if (via === RULE_VIA) return { text: "via a team rule", agent: false };
  const name = viaName(via);
  return name === via ? { text: `via ${via}`, agent: true } : { text: `from ${name}`, agent: false };
}
export function ViaPill({ via }: { via: string | null | undefined }) {
  const words = via ? viaWords(via) : null;
  if (!words) return null;
  // What the rule was, and who set it off, is a press away.
  if (via === RULE_VIA) return <LinkButton title="See what team rules did" onClick={() => openTeamRules(true)}>{words.text}</LinkButton>;
  return words.agent ? <Pill kind="agent" icon="agent">{words.text}</Pill> : <span class="muted" title={via ?? undefined}>{words.text}</span>;
}
