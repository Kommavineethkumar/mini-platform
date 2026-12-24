// The kind a new session is most likely to be, from the words of its title: "Retro, week 52" is a review, "Weekly sync" a meeting.
// It only moves the choice under the title, which stays in sight and can be changed; a kind the person chose is never moved.
// English words, as the kinds' own names are. A title that says nothing known keeps the kind it had.
import type { Kind } from "./model";

/** Whole words, or the start of one with a `*`. Several words count together, and the one that comes first wins. */
const WORDS: Record<Kind, readonly string[]> = {
  review: ["retro*", "review*", "feedback", "critique*", "crit", "demo", "post-mortem", "postmortem", "look back", "lessons", "what went well"],
  brainstorm: ["brainstorm*", "idea*", "decide", "deciding", "decision*", "choose", "choosing", "pick", "vote", "name for", "names for", "explore", "options", "which"],
  build: ["build*", "hack*", "sprint", "ship", "release", "bug bash", "bugs", "fix", "fixing", "prototype*", "launch checklist"],
  meeting: ["meeting*", "sync", "stand-up*", "standup*", "stand up", "1:1", "one on one", "one-on-one", "agenda", "weekly", "daily", "check-in", "check in", "kick-off", "kickoff", "kick off", "all hands", "all-hands", "catch-up", "catch up", "interview*", "call", "planning"],
};
const quote = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FIND = (Object.entries(WORDS) as [Kind, readonly string[]][]).map(([kind, words]) => ({
  kind, find: new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map((w) => (w.endsWith("*") ? `${quote(w.slice(0, -1))}\\p{L}*` : quote(w))).join("|")})(?![\\p{L}\\p{N}])`, "iu"),
}));

/** The kind the title names, or null when none of its words says one. "Weekly review" is a review: a meeting's words are the most general. */
export function kindFromWords(title: string): Kind | null {
  const text = title.replace(/\s+/g, " ").trim();
  let best: { kind: Kind; at: number } | null = null;
  for (const { kind, find } of FIND) {
    const at = find.exec(text)?.index;
    if (at === undefined || (best && (kind === "meeting" || at >= best.at))) continue;
    best = { kind, at };
  }
  return best?.kind ?? null;
}
