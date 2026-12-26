// Spoken commands: which actions stop at a question that only a press answers. This is the one place that decides it, so no wording,
// no chain of steps and no "do it" can get round it (sayItGate.test.ts).
//
// An action asks when any of these says so, and none of them can take a question away:
// - what it declares: anything but `none` or `local`, a card that sends, deletes, pays, shares, installs or connects, `asks`, sealed data;
// - what it reads like: its id, title, preview or description says it sends, deletes, shares, invites, publishes, pays or approves,
//   whatever side effect it declares. A line that says it does NOT do so ("nothing is sent") is not such a word;
// - Mini's own commands by the same words, and the ones that end a session or close everything.
import { NEVER, wordsOf } from "./recdo";
import { actionRisky, commandRisky } from "./sayIt";

export type SayRiskKind = "delete" | "send" | "share" | "pay" | "allow" | "other";
export interface SayRisk {
  kind: SayRiskKind;
  /** One plain sentence: what is at stake. */
  why: string;
  /** The button that goes ahead. */
  yes: string;
}

const WORDS: readonly (readonly [SayRiskKind, RegExp])[] = [
  ["pay", /\b(pay|pays|paid|payments?|buy|bought|purchase|checkout|order|spend|transfer|donate|charge|refund|subscribe|tip)\b/i],
  ["delete", /\b(delet\w*|remov\w*|eras\w*|trash|discard\w*|destroy\w*|wip(e|es|ed|ing)|purg\w*|clear(s|ed|ing)?|empt(y|ies|ied|ying)|drop|overwrit\w*|replac\w*|reset\w*|forget\w*|uninstall\w*|archiv\w*|kill\w*|terminat\w*|revok\w*|unlink|rm|shred|prune|expunge|undelete)\b/i],
  ["share", /\b(shar(e|es|ed|ing)|invit\w*|publish\w*|unpublish|post(s|ed|ing)?|public|broadcast\w*|tweet\w*|deploy\w*|release|upload\w*|sync\s+to|expose|announce\w*|present\s+to)\b/i],
  ["send", /\b(send\w*|sent|e-?mail(s|ed|ing)?|mail(s|ed|ing)?|messag(e|es|ed|ing)|dm|sms|reply|replies|forward(s|ed|ing)?|submit\w*|notif(y|ies|ied)|nudg\w*|remind\s+(them|everyone|the\s+team)|call(s|ing)?\s+(a|the|someone|this)|dial|phone\s+call|comment)\b/i],
  ["allow", /\b(approv\w*|allow\w*|grant\w*|authori[sz]\w*|consent|sign(s|ed)?|accept\w*|agree|install\w*|connect\w*|log\s*out|sign\s*out|unlock\w*|password|credentials?)\b/i],
];
/** A word for a thing, not for doing it, in the name of an action that only reads: "Messages", "shared", "deleted", "payments". */
const READS = /^(see|show|list|read|find|search|look|get|check|count|open|view|what|which|when|who|how|is|are|has|describe|explain|compare|preview)\b/i;
const NAMES_ONLY = /\b(messages?|e?mails?|comments?|posts?|payments?|orders?|passwords?|shared|deleted|removed|archived|sent|paid|trash|releases?|connections?|connected|installed|approvals?|invites?|invitations?|notifications?|public|published|subscriptions?|uploads?|signed)\b/gi;

function wordKind(text: string): SayRiskKind | null {
  for (const [kind, re] of WORDS) if (re.test(text)) return kind;
  return NEVER.test(text) ? "other" : null;
}
/** The parts of a description that say what it does: clauses that say what it does not do, and when to use it, are left out. */
function claims(description: string): string {
  return description.split(/(?<=[.;:!?])\s+|,\s+(?=(?:and|but|or|it|nothing|never|no)\b)/i)
    .filter((c) => !/\b(not|never|nothing|no|none|without|neither|nor|cannot|can't|won't|don't|doesn't|isn't|aren't|instead)\b/i.test(c))
    .join(" ");
}
/** The first words of a description that name a doing ("Sends the note to…", "Permanently deletes…"). */
const DOING = /(?:^|[.;:!?]\s+|\b(?:and|then|also|will|it|to|this)\s+)(?:\w+ly\s+)?(sends?|e?mails|messages|shares?|invites?|publish(?:es)?|posts?|uploads?|submits?|forwards?|replies|deletes?|removes?|erases?|wipes?|purges?|discards?|empties|overwrites?|destroys?|pays?|buys?|purchases?|charges?|transfers?|orders|approves?|grants?|installs?|broadcasts?|deploys?)\b/i;

export interface RiskSource {
  id: string;
  title: string;
  description?: string;
  sideEffect?: string;
  asks?: string;
  reads?: string;
  preview?: { template?: string } | unknown;
  card?: { kind?: string; cost?: { money?: unknown; dataOut?: boolean } };
}

/** Why this action asks first, or null when it may run on a plain yes. */
export function riskOf(a: RiskSource): SayRisk | null {
  const readOnly = a.sideEffect === "none";
  const name = `${wordsOf(a.title)} . ${wordsOf(a.id)}`;
  // Only for an action that declares it changes nothing AND is named like a look at something are nouns let past.
  const looked = readOnly && READS.test(a.title.trim()) ? name.replace(NAMES_ONLY, " ") : name;
  const template = a.preview && typeof a.preview === "object" && typeof (a.preview as { template?: unknown }).template === "string" ? (a.preview as { template: string }).template : "";
  const named = wordKind(looked) ?? (template && !readOnly ? wordKind(template.replace(/\{[^}]*\}/g, " ")) : null);
  const told = DOING.exec(claims(a.description ?? ""))?.[1];
  const said = named ?? (told ? wordKind(told) : null);
  const card = a.card?.kind;
  const declared: SayRiskKind | null = card === "pay" || a.card?.cost?.money ? "pay"
    : card === "delete" || a.sideEffect === "destructive" ? "delete"
      : card === "share" || card === "guest" ? "share"
        : card === "send" || a.card?.cost?.dataOut || a.sideEffect === "external" ? "send"
          : card === "install" || card === "credential" || card === "connect" ? "allow" : null;
  const unknown = a.sideEffect !== "none" && a.sideEffect !== "local";
  const asks = !!declared || !!said || unknown || a.asks === "every-time" || a.reads === "sealed" || actionRisky(a);
  if (!asks) return null;
  // An external action is named for what it says it does (share, pay) before the general "send".
  const kind = declared === "send" && said && said !== "other" ? said : declared ?? said ?? "other";
  const doing = /^(delete|remove|send|share|invite|publish|pay)\b/i.exec(a.title.trim())?.[1]?.toLowerCase();
  return { kind, why: WHY[kind].why, yes: doing ? `Yes, ${doing}` : WHY[kind].yes };
}

const WHY: Record<SayRiskKind, { why: string; yes: string }> = {
  delete: { why: "This deletes or replaces something, and it may not come back.", yes: "Yes, go ahead" },
  send: { why: "This sends something out of Mini, or changes something other people see.", yes: "Yes, go ahead" },
  share: { why: "This lets other people see something.", yes: "Yes, share it" },
  pay: { why: "This is about money.", yes: "Yes, go ahead" },
  allow: { why: "This gives something access, or changes who has it.", yes: "Yes, allow it" },
  other: { why: "Mini cannot be sure this stays on this device or can be taken back.", yes: "Yes, go ahead" },
};

/** Commands that end a session or put a lot away at once: not deleting, but not for a voice across the room either. */
const ENDS = /\b(quit|restart|relaunch|sign\s*out|log\s*out|shut\s*down|lock|close\s+(all|every\w*|others?|the\s+other\w*|windows?)|update\s+(mini|now)|install|uninstall|restore|turn\s+off\s+mini)\b/i;
/** Why one of Mini's own commands asks first, or null. */
export function commandRisk(c: { name: string; title: string; icon?: string; keywords: readonly string[] }): SayRisk | null {
  if (commandRisky(c)) return { kind: "delete", ...WHY.delete };
  const title = wordsOf(c.title);
  // A title that ends in "…" only opens a form or a chooser, which has its own button; the words still count when it does not.
  const said = /…\s*$/.test(c.title) ? null : wordKind(title);
  if (said) return { kind: said, ...WHY[said] };
  if (ENDS.test(title)) return { kind: "other", why: "This ends or closes what you have open.", yes: "Yes, go ahead" };
  return null;
}
