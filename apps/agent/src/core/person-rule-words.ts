// Reads a rule in plain words into a check that code can hold (person-rules.ts), and says a check back in words.
//
// It is meant to be sure rather than clever. Every word has to be accounted for: one it does not know ("Never delete photos")
// leaves the rule to the agent to read, because a check of "never delete" would hold far more than was asked. What it read is
// shown to the person before the rule is saved, and they can set the parts themselves (ui/Rules.tsx), which is also how a rule
// in another language gets a check. Pure.
import { inEnglish, looksRead, RULE_LANGUAGES } from "./person-rule-languages";
import { moneyWords } from "./money-words";
import type { RuleCheck, RuleKind, RuleWhen } from "./person-rules";
import { amountOf, canonNumber } from "./stain-amount";

export interface AppName { id: string; name: string }
export type Reading =
  | { is: "check"; check: RuleCheck }
  /** Nothing here that code can hold: the agent reads it. `unread`: not even its language is one Mini reads. */
  | { is: "words"; unread?: true }
  /** It asks for fewer questions. A rule can only add care. */
  | { is: "looser" };

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const DAY_WORD = "(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?s?";
const dayOf = (w: string): number => DAYS.findIndex((d) => d.slice(0, 3) === w.slice(0, 3));

const VERBS: readonly { kind: RuleKind; re: RegExp; /** Says nothing alone ("never use"): it needs an app or a site. */ needsPlace?: true }[] = [
  { kind: "send", re: /\b(?:send|sends|sending|e-?mail|e-?mails|emailing|message|messages|messaging|text|texts|texting|reply|replies|replying|post|posts|posting|publish|publishing|share|sharing|forward|forwarding|dm|dms|write to|contact|contacting)\b/ },
  { kind: "book", re: /\b(?:book|booking|bookings|schedule|scheduling|plan|planning|arrange|arranging|reserve|reserving|set up|meeting|meetings|appointment|appointments|event|events|calls|invite|invites|inviting|accept (?:a )?(?:meeting|invite|invitation)s?)\b/ },
  { kind: "pay", re: /\b(?:buy|buying|pay|paying|purchase|purchases|purchasing|order|ordering|spend|spending|subscribe|subscribing)\b/ },
  { kind: "delete", re: /\b(?:delete|deleting|remove|removing|erase|erasing|throw away|trash)\b/ },
  { kind: "install", re: /\b(?:install|installing)\b/ },
  { kind: "change", re: /\b(?:change|changing|add|adding|create|creating|edit|editing|modify|modifying|write in|write to|update|updating|overwrite|overwriting)\b/, needsPlace: true },
  { kind: "open", re: /\b(?:open|opening|read|reading|look at|look in|look into|use|using|visit|visiting|go to|access|touch|stay out of|keep out of|stay off)\b/, needsPlace: true },
];

/** Words that say nothing a check would have to hold, once the parts it does hold are taken out. */
const FILLER = new Set(("a an the my our me i us you your please mini agent ever any anything anyone anybody everything everyone nothing something it its that these those of on in at to for with from by and or be is are do does "
  + "should must can only again all then up out").split(" "));
/** What was taken out of the sentence, by sort, so that what joins two of them can still be seen. */
const MARK = { app: "\uE001", site: "\uE002", person: "\uE003", time: "\uE004", day: "\uE005", cost: "\uE006" } as const;
/** "Sam or Priya" is one part, not two. */
const joined = (s: string) => Object.values(MARK).reduce((t, k) => t.replace(new RegExp(`${k}(?:(?:\\s|,|\\b(?:or|and|to|on|with|in)\\b)*${k})+`, "g"), k), s);
/** The things a kind of step is usually about, which add nothing to it. */
const THINGS: Record<RuleKind, readonly string[]> = {
  book: "add create make put new book booking bookings meeting meetings appointment appointments event events call calls calendar schedule invite invites invitation invitations time slot slots start starts starting begin begins beginning".split(" "),
  send: "send message messages email emails mail mails e-mail e-mails text texts reply replies post posts invite invites".split(" "),
  pay: "make pay buy order orders purchase purchases payment payments money spend spending things thing cost costs costing".split(" "),
  delete: "delete remove thing things".split(" "),
  install: "new app install software package packages program programs apps thing things".split(" "),
  change: "change write edit thing things".split(" "),
  open: "open read use look go stay keep data".split(" "),
};

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const safe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const CLOCK = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|o'?clock)?|(noon|midday|midnight)";
interface Clock { /** "am" or "pm" stood there. */ said?: true; minute: number; /** am or pm was said, or it is on the 24-hour clock. */ sure: boolean }
function clockOf(h: string | undefined, m: string | undefined, half: string | undefined, word: string | undefined): Clock | undefined {
  if (word) return { minute: word === "midnight" ? 0 : 720, sure: true };
  let hour = Number(h);
  const min = Number(m ?? 0), ap = half?.replace(/\./g, "");
  if (min > 59 || hour > 24 || (hour === 24 && min)) return undefined;
  if (ap === "am" || ap === "pm") {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (ap === "pm" ? 12 : 0);
    return { said: true, minute: hour * 60 + min, sure: true };
  }
  return { minute: (hour % 24) * 60 + min, sure: hour > 12 || hour === 0 || /^0/.test(h ?? "") };
}
/** One time as a person types it in a box ("10", "9:30 pm", "18:00"), in minutes after midnight. */
export function typedClock(text: string): number | undefined {
  const m = new RegExp(`^(?:${CLOCK})$`).exec(text.trim().toLowerCase());
  return m ? clockOf(m[1], m[2], m[3], m[4])?.minute : undefined;
}
const pm = (c: Clock): number => (c.sure || c.minute >= 720 ? c.minute : c.minute + 720);
/** "before 10" is ten in the morning, "before 3" is three in the afternoon. */
const morning = (c: Clock): number => (!c.sure && c.minute < 5 * 60 ? c.minute + 720 : c.minute);

interface Taken { rest: string; when?: RuleWhen; bad?: true }
function takeWhen(text: string): Taken {
  let rest = text, from: number | undefined, to: number | undefined, bad = false, found = 0;
  const only = /\bonly\b/.test(text);
  // "Before Friday" is a date to come, not every Friday.
  if (new RegExp(`\\b(?:before|after|by|since|past|(from))\\s+(?:the\\s+)?(?:weekends?|${DAY_WORD})\\b(?!\\s*(?:to|until|till|through|-|–)\\s*${DAY_WORD}\\b)`).test(text)) return { rest, bad: true };
  const take = (re: RegExp, use: (g: (string | undefined)[]) => boolean, mark: string = MARK.time) => {
    rest = rest.replace(re, (_all: string, ...g: unknown[]) => {
      found++;
      if (!use(g.map((x) => (typeof x === "string" ? x : undefined)))) bad = true;
      return ` ${mark} `;
    });
  };
  // A number of things or minutes is not a time ("before 10 minutes"): its word stays behind and leaves the rule to the agent.
  take(new RegExp(`\\b(?:between|from)\\s+(?:${CLOCK})\\s*(?:and|to|until|till|-|–)\\s*(?:${CLOCK})(?![\\w:.]*\\d|\\s*[$€£₹¥₩%])`, "g"), (g) => {
    const a = clockOf(g[0], g[1], g[2], g[3]), b = clockOf(g[4], g[5], g[6], g[7]);
    // A second stretch of the day needs a rule of its own.
    if (!a || !b || from !== undefined) return false;
    // "9 to 5" is a working day, "10 to 6" too; "10pm to 7" runs past midnight.
    let start = a.minute, end = b.minute;
    // "Between 1 and 3" may be the night or the afternoon.
    if (!a.sure && !b.sure) { if (start < 6 * 60 && end > start) return false; if (end <= start) end = pm(b); }
    else if (!a.sure && b.said && b.minute > 720 && a.minute + 720 < b.minute) start = a.minute + 720;
    from = start; to = end;
    return start !== end;
  });
  take(new RegExp(`\\b(?:(?:start(?:s|ing)?|begin(?:s|ning)?)\\s+)?(?:before|earlier than|prior to)\\s+(?:${CLOCK})(?![\\w:.]*\\d|\\s*[$€£₹¥₩%])`, "g"), (g) => {
    const c = clockOf(g[0], g[1], g[2], g[3]);
    if (!c || !c.minute || to !== undefined) return false;
    to = morning(c);
    return true;
  });
  take(new RegExp(`\\b(?:after|later than|past|from)\\s+(?:${CLOCK})(?![\\w:.]*\\d|\\s*[$€£₹¥₩%])(?:\\s+(?:on|onwards?))?`, "g"), (g) => {
    const c = clockOf(g[0], g[1], g[2], g[3]);
    // After midnight is until when?
    if (!c || !c.minute) return false;
    if (from !== undefined && to === undefined) return false;
    from = only ? morning(c) : pm(c); // "only after 10" is the morning, "never after 10" the evening
    return true;
  });
  if (from === undefined && to === undefined) {
    take(/(?:\b(?:in the|on|at) |(?<=day ))(mornings?|afternoons?|evenings?|nights?)\b|\bovernight\b/g, (g) => {
      if (from !== undefined) return false;
      const w = (g[0] ?? "night").replace(/s$/, "");
      [from, to] = w === "morning" ? [300, 720] : w === "afternoon" ? [720, 1080] : w === "evening" ? [1080, 1440] : [1320, 420];
      return true;
    });
  }
  let days: number[] | undefined;
  const addDays = (d: number[]) => { days = [...new Set([...(days ?? []), ...d])].sort(); return true; };
  take(new RegExp(`\\b(?:from\\s+)?(${DAY_WORD})\\s*(?:to|until|till|through|-|–)\\s*(${DAY_WORD})\\b`, "g"), (g) => {
    const a = dayOf(g[0] ?? ""), b = dayOf(g[1] ?? "");
    const run: number[] = [];
    for (let d = a; ; d = (d + 1) % 7) { run.push(d); if (d === b) break; }
    return addDays(run);
  }, MARK.day);
  take(/\b(?:on |at |over )?(?:the )?weekends?\b/g, () => addDays([0, 6]), MARK.day);
  take(/\b(?:on )?(?:weekdays?|week days?|work(?:ing)? ?days?)\b/g, () => addDays([1, 2, 3, 4, 5]), MARK.day);
  take(new RegExp(`\\b(?:on )?${DAY_WORD}(?:(?:\\s*,\\s*(?:and |or )?|\\s+(?:and|or)\\s+)(?:on )?${DAY_WORD})*\\b`, "g"), () => true, MARK.day);
  rest = joined(rest);
  if (rest !== text) for (const m of text.matchAll(new RegExp(`\\b(${DAY_WORD})\\b(?!\\s*(?:to|until|till|through|-|–)\\s*${DAY_WORD}\\b)`, "g"))) if (!days?.includes(dayOf(m[1]))) addDays([dayOf(m[1])]);
  if (!found) return { rest: text };
  // One edge alone runs to the start or the end of the day.
  if (from !== undefined && to === undefined) to = 1440;
  if (to !== undefined && from === undefined) from = 0;
  // "never before 9 or after 6" is the time between, turned round.
  let onlyThen = only;
  if (!only && from !== undefined && to !== undefined && from > to && /\bbefore\b/.test(text) && /\b(?:after|later than|past)\b/.test(text)) { [from, to] = [to, from]; onlyThen = true; }
  if (onlyThen && !only && days) bad = true;
  // "before 10 or on Fridays" is two rules. One check cannot hold both, so the person writes them apart.
  if (days && from !== undefined && /\b(?:or|and)\b/.test(rest)) bad = true;
  const clock = from !== undefined && to !== undefined;
  if (clock && (from === to || from! >= 1440)) bad = true;
  // "On Mondays only after 10" says nothing of the other days; "only on Mondays after 10" does.
  if (only && days && clock && new RegExp(`(?:${DAY_WORD}|weekdays?|weekends?)\\b.*\\bonly\\s+(?:before|after|between|from|in the|at)\\b`).test(text)) bad = true;
  if (bad) return { rest, bad: true };
  return { rest, when: { ...(days ? { days } : {}), ...(clock ? { from, to } : {}), ...(onlyThen ? { only: true as const } : {}) } };
}

const NOT_PEOPLE = new Set(["i", "mini", "agent", "am", "pm", "me"]);
/** "PDFs", "SMS": a short form is a thing. */
const SHORT_FORM = /^[A-Z]{2,}s?$/;
const isDay = (w: string) => new RegExp(`^${DAY_WORD}$`, "i").test(w);
/** "In English", "about Paris": what stands there is not whom something goes to. */
const NOT_BEFORE = /\b(?:in|on|at|about|of|via|using|through|for|as)\s+(?:the\s+|my\s+)?$/i;
/** "Slack messages": a name in front of a thing is the thing's. */
const THING_NEXT = /^\s+(?:messages?|e-?mails?|mails?|texts?|posts?|meetings?|calls?|events?|channels?|groups?|chats?)\b/i;
const PERSON = "(?:[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+|@[\\w-]+(?:\\.[\\w-]+)+|\\p{Lu}[\\p{L}'’-]+(?: \\p{Lu}[\\p{L}'’.-]*)*)";
/** Names and addresses in the rule as it was typed: a capital letter or an address says it is one. */
function takePeople(text: string): { rest: string; people: string[] } {
  const people: string[] = [];
  const rest = text.replace(new RegExp(PERSON, "gu"), (m, at: number) => {
    // The first word of a sentence has a capital whatever it is.
    if (!m.includes("@") && !/^Person[a-z]$/.test(m) && (at === 0 || NOT_PEOPLE.has(m.toLowerCase()) || SHORT_FORM.test(m) || isDay(m) || NOT_BEFORE.test(text.slice(0, at)) || THING_NEXT.test(text.slice(at + m.length)))) return m;
    people.push(m);
    return ` ${MARK.person} `;
  });
  return { rest, people };
}

/** "Dr. Lee", "Frau Müller": how somebody is spoken to is no part of their name, and its full stop ends no sentence. */
const HONORIFIC = /(?<!\p{L})(?:Dr|Dra|Mr|Mrs|Ms|Mx|Prof|Sr|Sra|Srta|Mme|Mlle|Sig|Hr|Fr|Herrn?|Frau|Monsieur|Madame|[Ss]eñor(?:a|ita)?|[Ss]enhora?|[Ss]ignora?|[Dd]octora?|[Pp]rofess(?:or|eur))\.? +(?=\p{Lu}\p{Ll})/gu;
/** "Without asking Sam": Sam's yes, which nobody can hold but the agent. */
const WITHOUT_SAM = /\b[Ww]ithout\s+(?:first\s+)?(?:asking|checking with|telling|confirming with)\s+(?!Mini\b)\p{Lu}/u;

const LOOSER = /\b(?:don'?t|do not|never|stop|no need to|you needn'?t)\b[^,.;]{0,24}\b(?:ask(?:ing)?|check(?:ing)? with|confirm(?:ing)?|bother(?:ing)?|warn(?:ing)?)\b(?:[^,.;]*\b(?:me|us|permission|approval|before|first|again|every time|any ?more)\b|\s*$)|^(?:(?:always|just|automatically)\s+)?(?:allow|approve|say yes|accept)\b.{0,30}\b(?:requests?|questions?|permissions?|everything|anything)\b|\b(?:skip|turn off|switch off|disable|ignore|bypass)\b.{0,40}\b(?:questions?|permissions?|approvals?|safety|warnings?|checks?|rules?)\b/i;
/** "Never ask Sam for money" is about Sam, not about Mini's questions. */
const ASKS_SOMEBODY = /\bask(?:ing)?\s+(?!I\b)\p{Lu}/u;
const WITHOUT_ME = /\bwithout\s+(?:first\s+)?(?:asking|checking with|telling|confirming with|my (?:ok|okay|yes|permission|approval|say-?so)|a yes(?: from me)?)(?:\s+(?:me|us))?(?:\s+first)?/i;
const ASK = /\b(?:always\s+)?(?:ask|check with|confirm with)(?:\s+(?:me|us))?(?:\s+(?:first|for (?:my )?(?:ok|okay|permission|approval)))?\s+(?:before|if|when|whenever)(?:\s+(?:you|mini))?(?:\s+(?:want to|need to|are about to))?\b/i;
const ASK_LATE = /[,;:]?\s*\b(?:unless i (?:say|said) (?:yes|so|ok|okay)|(?:ask|check with|confirm with) (?:me|us)(?: first)?|only (?:with|after) my (?:ok|okay|yes|permission|approval)|needs? my (?:ok|okay|yes|permission|approval)(?: first)?)\s*$/i;
const NEVER = /\b(?:never|do not|don'?t|no longer|avoid|stay out of|keep out of|stay off|you (?:may|can|must|should) ?not|you (?:can'?t|mustn'?t|shouldn'?t))(?:\s+ever)?\b|^no\b/i;

/** "After 3 messages", "more than 5 things": a number of something, which is neither an hour nor money. */
const COUNTED = /\b(?:before|after|past|until|till|from|over|above|more than)\s+\d+\s+(?!(?:on|or|and|in|at|to|for|with|from|every|any|the|my|without|unless|except|each|only|o'?clock|noon|a|p|am|pm|k|usd|eur|gbp|inr|jpy|cny|chf|cad|aud|sgd|brl|(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*|weekdays?|weekends?|dollars?|euros?|pounds?|rupees?|yen|francs?|bucks?)\b)[a-z]+/;
const ENGLISH = /\b(?:the|a|an|my|me|i|you|your|to|of|for|with|without|and|or|but|is|are|be|do|don't|not|never|always|only|ask|before|after|when|if|keep|use|write|make|in|on|at|from|any|all|please|no|more|than|over|under|today|tomorrow|send|book|buy|pay|spend|delete|afternoon|evening|tonight)\b/i;

/** What Mini can hold of a rule by itself, in any language it reads (person-rule-languages.ts). `apps` are the ones whose names it may use. */
export function readRule(rule: string, apps: readonly AppName[] = []): Reading {
  const typed = rule.normalize("NFC").replace(HONORIFIC, "").replace(/(?<!\p{L})St\. (?=\p{Lu})/gu, "St ");
  const plain: Reading = COUNTED.test(typed) ? { is: "words" } : readEnglish(typed, apps);
  if (plain.is !== "words" || !typed.trim()) return plain;
  const tries = inEnglish(typed, apps.map((a) => a.name));
  const found = new Map<string, Reading>();
  for (const t of tries) {
    const r = readEnglish(t.text, apps, ["hi", "ta", "ja", "zh"].includes(t.code));
    if (r.is === "words") continue;
    const read: Reading = r.is === "check" && r.check.people ? { is: "check", check: { ...r.check, people: r.check.people.map((p) => t.person(p)) } } : r;
    found.set(JSON.stringify(read), read);
  }
  // Spanish and Portuguese share many words: where two languages would read it differently, neither counts.
  if (found.size === 1) return [...found.values()][0];
  return ENGLISH.test(typed) || looksRead(typed) || typed.trim().split(/\s+/).length < 2 ? { is: "words" } : { is: "words", unread: true };
}
/** An amount as it is typed in a box: "50", "€1.200", "50 CHF". */
export function moneyOf(text: string): { over: number; cur?: string } | undefined {
  const t = text.trim().replace(/^rs\.?\s*/i, "₹"), code = /^\$\s*([\d.,]+)\s*([A-Za-z]{3})$/.exec(t);
  const a = amountOf(code ? `${code[1]} ${code[2].toUpperCase()}` : t, true);
  return a ? { over: Number(a.num), ...(a.cur ? { cur: a.cur } : {}) } : undefined;
}
/** "English, German … and Chinese". */
export const languagesRead = (): string => list(RULE_LANGUAGES.map((l) => l.name), "and");

/** `last`: put into English from a language that says "never" at the end, so that "only … never" is one wish. */
function readEnglish(typed: string, apps: readonly AppName[], last = false): Reading {
  let text = squash(typed.normalize("NFC").replace(/[’‘]/g, "'").replace(/[“”"]/g, "")).replace(/[.!\s]+$/, "")
    .replace(/^(?:(?:please|mini|rule|remember(?: to| that)?|from now on|in future|going forward|you should|you must|make sure (?:you|to))\s*[,:]?\s+)+/i, "");
  if (!text) return { is: "words" };
  if (WITHOUT_SAM.test(text)) return { is: "words" };
  const without = WITHOUT_ME.test(text) && NEVER.test(text);
  if (!without && !ASKS_SOMEBODY.test(text) && LOOSER.test(text)) return { is: "looser" };
  let then: RuleCheck["then"] | undefined;
  const never = NEVER.test(text), whole = text.charAt(0).toLowerCase() + text.slice(1);
  if (without) { then = "ask"; text = text.replace(WITHOUT_ME, " ").replace(NEVER, " "); }
  else if (ASK.test(text)) { then = "ask"; text = text.replace(ASK, " "); }
  else if (ASK_LATE.test(text)) { then = "ask"; text = text.replace(ASK_LATE, " ").replace(NEVER, " "); }
  else if (/^(?:stay out of|keep out of|stay off)\b/i.test(text)) then = "stop";
  else if (NEVER.test(text)) { then = "stop"; text = text.replace(NEVER, " "); }
  else if (/\bonly\b/i.test(text)) then = "stop";
  if (!then) return { is: "words" };
  // More than one sentence, or a second wish beside the first: one check cannot hold both.
  if (/[;!?%]|(?:\p{L}{3,}|\d)\.\s+\S|:\s|\b(?:always|percent)\b/iu.test(text)) return { is: "words" };
  const only = /\bonly\b/i.test(text);
  // "Never to Sam, only to Priya" and "only to Sam, never to Priya" are two rules, and "don't send only to Sam" is another one again.
  if (never && only && !last && (/(?:\bnever\b|\bnot\b|n't\b).*?(?:\p{Lu}|\d).*?\bonly\b|\bonly\b.*?(?:\p{Lu}|\d).*?(?:\bnever\b|\bnot\b|n't\b)/u.test(whole) || (/(?:\bnever\b|\bnot\b|n't\b).*\bonly\b/i.test(whole) && !/\bany(?:one|body|thing)\b.*\bonly\b/i.test(whole)))) return { is: "words" };
  if (/,\s*(?:do|but|just|instead|rather)\b/i.test(text)) return { is: "words" };
  text = squash(text);
  // Everybody but some: "to anyone but Priya".
  const but = /\b(?:to |with |from )?(?:anyone|anybody|people|everyone|everybody)\s+(?:else\s+)?(?:but|except(?: for)?|other than|apart from|besides|outside(?: of)?)\s+/i;
  let othersOnly = but.test(text);
  if (othersOnly) text = text.replace(but, " to ");
  // An exception or a condition is the person's to judge: code asks them about an exception, and leaves a condition to the agent.
  const unless = /[,;]?\s*\b(?:unless|except(?: for| when| if)?|but not|other than|apart from)\b.*$/i;
  if (unless.test(text)) { if (only) return { is: "words" }; then = "ask"; text = text.replace(unless, " "); }
  if (/\b(?:if|when|whenever|while|until|during|because|so that|instead|than)\b/i.test(text.replace(/\b(?:more|less|later|earlier) than\b/gi, " "))) return { is: "words" };

  // Apps and sites come out first, so that "Notes" is an app and not a person.
  const used: AppName[] = [];
  for (const a of [...apps].sort((x, y) => y.name.length - x.name.length)) {
    const re = new RegExp(`(^|[^\\p{L}\\d])(?:(?:in|on|with|from|to|via|through|using)\\s+)?(?:(?:my|the)\\s+)?${safe(a.name)}(?:\\s+app)?(?=$|[^\\p{L}\\d])`, "u");
    if (a.name.length > 1 && re.test(text)) { used.push({ id: a.id, name: a.name }); text = text.replace(re, `$1 ${MARK.app} `); }
  }
  const sites: string[] = [];
  text = text.replace(/(^|[\s(])(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:\/\S*)?(?=$|[\s),;])/gi, (m, lead: string, host: string) => {
    if (/\d$/.test(host) || /^[ap]\.m$/i.test(host)) return m;
    sites.push(host.toLowerCase().replace(/^www\./, ""));
    return `${lead} ${MARK.site} `;
  });
  const who = takePeople(text);
  let low = joined(squash(who.rest).toLowerCase());

  let over: number | undefined, cur = "", overs = 0;
  low = low.replace(/\b(?:over|above|more than|costs? more than|costing more than)\s+((?:us|ca|au|nz|hk|mx|[cars])?\$|[€£₹¥₩]|usd|eur|gbp|inr|jpy|cny|chf|brl|rs\.?)?\s*(\d[\d.,]*\d|\d)\s*(k)?\s*(\$|[€£₹]|dollars?|euros?|pounds?|rupees?|yen|usd|eur|gbp|inr|jpy|cny|chf|cad|aud|sgd|brl|bucks)?(?![\w])/g, (m, pre: string | undefined, n: string, k: string | undefined, post: string | undefined) => {
    const num = canonNumber(n), two = pre && post && pre !== post;
    // "$50 CAD" is Canadian; "€50 dollars" is nothing.
    const mark = (two ? post : pre ?? post ?? "").replace(/^rs\.?$/, "inr").replace("bucks", "dollars");
    overs++;
    if (num === undefined || (two && !(pre === "$" && /^(?:[a-z]{3}|dollars?)$/.test(post)))) return m;
    over = Number(num) * (k ? 1000 : 1);
    cur = mark ? (amountOf(/^[a-z]{3,}$/.test(mark) ? `1 ${mark}` : `${mark.toUpperCase()}1`)?.cur ?? "") : "";
    return ` ${MARK.cost} `;
  });
  if (overs > 1 || (over !== undefined && !cur && /\b(?:order|buy|purchas)\w*\s+more than\s+\d/i.test(text))) return { is: "words" };
  const timed = takeWhen(low);
  if (timed.bad) return { is: "words" };
  low = squash(timed.rest);

  const place = used.length > 0 || sites.length > 0;
  // The verb said first is the one meant: "never email Sam about meetings".
  const verb = VERBS.flatMap((v) => { const at = low.search(v.re); return at < 0 || (v.needsPlace && !place) ? [] : [{ ...v, at }]; }).sort((a, b) => a.at - b.at)[0];
  if (!verb) return { is: "words" };
  const kind = verb.kind;
  const things = new Set(THINGS[kind]);
  const left = low.replace(verb.re, " ").replace(/[^\p{L}\p{N}\s@'-]/gu, " ").replace(/[\uE001-\uE006]/g, " ").split(/\s+/).filter((w) => w && w !== "-" && !FILLER.has(w.replace(/'/g, "")) && !things.has(w));
  if (left.some((w) => !(place && /^(?:apps?|sites?|websites?|web|pages?)$/.test(w)))) return { is: "words" };
  // "Never email Sam, email Priya": what follows the comma is another wish.
  if (new RegExp(`${MARK.person}.*,.*(?:${verb.re.source}).*${MARK.person}`).test(low)) return { is: "words" };
  // A reply or a forward is less than sending: with nobody named the check would hold far more than was said.
  if (kind === "send" && then === "stop" && !who.people.length && /^(?:repl|forward)/.test(low.slice(verb.at))) return { is: "words" };
  // "Messages from Sam" are not to Sam, and "everyone" is not "anyone".
  if (kind === "send" && (new RegExp(`\\bfrom ${MARK.person}`).test(low) || (!othersOnly && /\b(?:everyone|everybody)\b/.test(low)))) return { is: "words" };
  // A place where many read is no person: "never post to Twitter".
  if (kind === "send" && who.people.some((p) => !p.includes("@")) && /^(?:post|publish)/.test(low.slice(verb.at))) return { is: "words" };
  // "Never email me" and "never reply all" are about whom, which "me" and "all" do not say to code.
  if (kind === "send" && /\b(?:me|us|all)\b/.test(low)) return { is: "words" };
  // "Email Sam or post to Slack" is two rules: "or" may join two verbs or two of one sort, never a person and an app.
  const said = low.replace(/,/g, " ").split(/\s+/).filter((w) => w && !(FILLER.has(w) && w !== "or" && w !== "and"));
  if (new Set(low.match(/[\uE001-\uE006]/g)).size > 1 && said.some((w, i) => (w === "or" || w === "and") && !(things.has(said[i - 1] ?? "") && things.has(said[i + 1] ?? "")))) return { is: "words" };
  if (over !== undefined && kind !== "pay") return { is: "words" };
  if (who.people.length && kind !== "send" && kind !== "book") return { is: "words" };
  if (sites.length && kind !== "open" && kind !== "send" && kind !== "pay" && kind !== "change") return { is: "words" };
  // "Only" has to say when, or whom to; "only in Notes" is a list of apps, which a setup holds.
  if (only) {
    if (who.people.length && !timed.when) othersOnly = true;
    else if (!timed.when || who.people.length) return { is: "words" };
    if (place) return { is: "words" };
  }
  if (othersOnly && !who.people.length) return { is: "words" };
  const when = timed.when && !only && timed.when.only ? timed.when : timed.when && (only ? { ...timed.when, only: true as const } : timed.when);
  return {
    is: "check",
    check: {
      kind, then,
      ...(used.length ? { apps: used } : {}), ...(sites.length ? { sites } : {}),
      ...(who.people.length ? { people: who.people, ...(othersOnly ? { othersOnly: true as const } : {}) } : {}),
      ...(over !== undefined ? { over, ...(cur ? { cur } : {}) } : {}), ...(when ? { when } : {}),
    },
  };
}

// ---------------------------------------------------------------- back into words

const list = (w: readonly string[], join = "or") => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} ${join} ${w[w.length - 1]}`);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function daysWords(days: readonly number[]): string {
  const k = [...days].sort().join("");
  return k === "06" ? "at the weekend" : k === "12345" ? "on weekdays" : `on ${list(days.map((d) => DAY_NAMES[d]))}`;
}
const plainClock = (m: number) => (m >= 1440 ? "midnight" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
/** How each kind reads after "stops the agent from" and after "asks you before the agent". */
const DOES: Record<RuleKind, readonly [string, string]> = {
  book: ["booking anything", "books anything"], send: ["sending or posting anything", "sends or posts anything"], pay: ["paying for anything", "pays for anything"],
  delete: ["deleting anything", "deletes anything"], install: ["installing anything", "installs anything"], change: ["changing anything", "changes anything"],
  open: ["opening or changing anything", "opens or changes anything"],
};

export function whenWords(w: RuleWhen, clock: (minute: number) => string = plainClock, kind: RuleKind = "send"): string {
  const from = w.from ?? 0, to = w.to ?? 1440, timed = w.from !== undefined;
  const before = (m: number) => (kind === "book" ? `that starts before ${clock(m)}` : `before ${clock(m)}`);
  const after = (m: number) => (kind === "book" ? `that runs past ${clock(m)}` : `after ${clock(m)}`);
  const between = from === 0 ? before(to) : to === 1440 ? after(from) : `between ${clock(from)} and ${clock(to)}`;
  if (!w.only) return [w.days ? daysWords(w.days) : "", timed ? between : ""].filter(Boolean).join(" ");
  // "Only after 10" is said the way Mini holds it: nothing before 10.
  if (w.days && timed) return `other than ${daysWords(w.days)} between ${clock(from)} and ${clock(to)}`;
  if (w.days) return daysWords([0, 1, 2, 3, 4, 5, 6].filter((d) => !w.days!.includes(d)));
  return from === 0 ? after(to) : to === 1440 ? before(from) : from < to ? `${before(from)} or ${after(to).replace("that ", "")}` : `between ${clock(to)} and ${clock(from)}`;
}

/** What Mini does about a check, in one sentence. */
export function checkWords(c: RuleCheck, clock?: (minute: number) => string): string {
  const to = c.kind === "book" ? "with" : "to";
  const parts = [
    c.apps?.length ? `in ${list(c.apps.map((a) => a.name))}` : "", c.sites?.length ? `on ${list(c.sites)}` : "",
    c.people?.length ? (c.othersOnly ? `${to} anyone but ${list(c.people, "and")}` : `${to} ${list(c.people)}`) : "",
    c.over !== undefined ? `that costs more than ${moneyWords(c.over, c.cur)}` : "", c.when ? whenWords(c.when, clock, c.kind) : "",
  ].filter(Boolean).map((p) => ` ${p}`).join("");
  return c.then === "ask" ? `Mini asks you before the agent ${DOES[c.kind][1]}${parts}.` : `Mini stops the agent from ${DOES[c.kind][0]}${parts}.`;
}
